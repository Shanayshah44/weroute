import { api, ApiError, onSessionExpired } from '../client';
import { HttpFailure, httpRequest, type HttpRequest } from '../http';
import type { TokenPair } from '../types';

type Stored = { accessToken: string | null; accessTokenExpiresAt: number; refreshToken: string | null };
const EMPTY: Stored = { accessToken: null, accessTokenExpiresAt: 0, refreshToken: null };

// Secure storage is shared by every JS context (app + background task); each context keeps its own cache.
const mockStorage: Stored = { ...EMPTY };
let mockCache: Stored | null = null;
jest.mock('../../auth/tokenStore', () => ({
  tokenStore: {
    load: jest.fn(async (fresh?: boolean) => {
      if (fresh || !mockCache) mockCache = { ...mockStorage };
      return { ...mockCache };
    }),
    save: jest.fn(async (t: TokenPair) => {
      const next = { accessToken: t.accessToken, accessTokenExpiresAt: new Date(t.accessTokenExpiresAt).getTime(), refreshToken: t.refreshToken };
      Object.assign(mockStorage, next);
      mockCache = { ...next };
    }),
    clear: jest.fn(async () => {
      Object.assign(mockStorage, EMPTY);
      mockCache = { ...EMPTY };
    }),
  },
}));

jest.mock('../http', () => ({ ...jest.requireActual('../http'), httpRequest: jest.fn() }));
const fetchMock = httpRequest as jest.MockedFunction<typeof httpRequest>;

function json(status: number, body: unknown) {
  return Promise.resolve({ status, body });
}

let sessionCounter = 0;
let session = '';
function tokens(n: number, sessionId = session): TokenPair {
  return {
    accessToken: `${sessionId}-access-${n}`,
    accessTokenExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    refreshToken: `${sessionId}.refresh-${n}`,
    refreshTokenExpiresAt: new Date(Date.now() + 60 * 86_400_000).toISOString(),
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  session = `sess-${++sessionCounter}`; // the client remembers which sessions it already reported
  Object.assign(mockStorage, { accessToken: `${session}-access-0`, accessTokenExpiresAt: Date.now() - 1000, refreshToken: `${session}.refresh-0` });
  mockCache = null;
});

describe('api client', () => {
  it('refreshes an expired token once for concurrent requests', async () => {
    fetchMock.mockImplementation((req: HttpRequest) => {
      if (req.url.endsWith('/v1/auth/refresh')) return json(200, { tokens: tokens(1) });
      expect(req.headers.Authorization).toBe(`Bearer ${session}-access-1`);
      return json(200, { ok: true });
    });

    await Promise.all([api('/v1/groups'), api('/v1/me'), api('/v1/groups/x')]);

    const refreshCalls = fetchMock.mock.calls.filter(([req]) => req.url.endsWith('/v1/auth/refresh'));
    expect(refreshCalls).toHaveLength(1);
    expect(mockStorage.refreshToken).toBe(`${session}.refresh-1`);
  });

  it('retries once with a new token when the server says the access token expired', async () => {
    mockStorage.accessTokenExpiresAt = Date.now() + 10 * 60_000;
    let groupCalls = 0;
    fetchMock.mockImplementation((req: HttpRequest) => {
      if (req.url.endsWith('/v1/auth/refresh')) return json(200, { tokens: tokens(2) });
      groupCalls++;
      return groupCalls === 1
        ? json(401, { error: { code: 'token_expired', message: 'expired' } })
        : json(200, { groups: [] });
    });

    await expect(api('/v1/groups')).resolves.toEqual({ groups: [] });
    expect(groupCalls).toBe(2);
  });

  it('signs out (once) when the session can no longer be refreshed', async () => {
    const expired = jest.fn();
    const off = onSessionExpired(expired);
    fetchMock.mockImplementation(() => json(401, { error: { code: 'invalid_refresh_token', message: 'gone' } }));

    await expect(api('/v1/groups')).rejects.toMatchObject({ status: 401, code: 'signed_out' });
    expect(expired).toHaveBeenCalledTimes(1);
    expect(mockStorage.refreshToken).toBeNull();
    off();
  });

  it('keeps the session when the refresh fails because the phone is offline', async () => {
    const expired = jest.fn();
    const off = onSessionExpired(expired);
    fetchMock.mockImplementation(() => Promise.reject(new HttpFailure('network')));

    const err = await api('/v1/groups').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).isNetworkError).toBe(true);
    expect(expired).not.toHaveBeenCalled();
    expect(mockStorage.refreshToken).toBe(`${session}.refresh-0`);
    off();
  });

  it('reports a temporary refresh failure as retryable instead of a sign-out', async () => {
    mockStorage.accessTokenExpiresAt = Date.now() + 10 * 60_000;
    const expired = jest.fn();
    const off = onSessionExpired(expired);
    fetchMock.mockImplementation((req: HttpRequest) =>
      req.url.endsWith('/v1/auth/refresh')
        ? json(503, { error: { code: 'unavailable', message: 'down' } })
        : json(401, { error: { code: 'token_expired', message: 'expired' } }),
    );

    await expect(api('/v1/locations', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 0, code: 'refresh_failed' });
    expect(expired).not.toHaveBeenCalled();
    expect(mockStorage.refreshToken).toBe(`${session}.refresh-0`);
    off();
  });

  it('does not wipe a newer sign-in when a request from the previous account fails late', async () => {
    mockStorage.accessTokenExpiresAt = Date.now() + 10 * 60_000;
    const expired = jest.fn();
    const off = onSessionExpired(expired);
    let release!: (res: { status: number; body: unknown }) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));

    const pending = api('/v1/groups').catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 10)); // request is now in flight
    const { tokenStore } = jest.requireMock('../../auth/tokenStore');
    await tokenStore.save(tokens(0, 'sess-new')); // user signed out and signed in as someone else
    release({ status: 401, body: { error: { code: 'session_revoked', message: 'ended' } } });

    expect(await pending).toMatchObject({ code: 'signed_out' });
    expect(mockStorage.refreshToken).toBe('sess-new.refresh-0');
    expect(expired).not.toHaveBeenCalled();
    off();
  });

  it('signs out when another process (the background task) already ended the session', async () => {
    mockStorage.accessTokenExpiresAt = Date.now() + 10 * 60_000;
    const expired = jest.fn();
    const off = onSessionExpired(expired);
    const { tokenStore } = jest.requireMock('../../auth/tokenStore');
    await tokenStore.load(); // this context still believes it is signed in
    Object.assign(mockStorage, EMPTY); // ...but the background task cleared the shared storage
    fetchMock.mockImplementation(() => json(401, { error: { code: 'session_revoked', message: 'ended' } }));

    await expect(api('/v1/me')).rejects.toMatchObject({ code: 'signed_out' });
    expect(expired).toHaveBeenCalledTimes(1);
    off();
  });

  it('turns a native timeout into a retryable error without ending the session', async () => {
    mockStorage.accessTokenExpiresAt = Date.now() + 10 * 60_000;
    const expired = jest.fn();
    const off = onSessionExpired(expired);
    fetchMock.mockImplementation(() => Promise.reject(new HttpFailure('timeout')));

    await expect(api('/v1/locations', { method: 'POST', body: {}, timeoutMs: 20_000 })).rejects.toMatchObject({ status: 0, code: 'timeout' });
    expect(fetchMock.mock.calls[0]?.[0].timeoutMs).toBe(20_000);
    expect(expired).not.toHaveBeenCalled();
    off();
  });

  it('surfaces server errors with their code and message', async () => {
    mockStorage.accessTokenExpiresAt = Date.now() + 10 * 60_000;
    fetchMock.mockImplementation(() => json(409, { error: { code: 'group_full', message: 'This group is full.' } }));
    await expect(api('/v1/groups/join', { method: 'POST', body: { code: 'X' } })).rejects.toMatchObject({
      status: 409,
      code: 'group_full',
      message: 'This group is full.',
    });
  });
});
