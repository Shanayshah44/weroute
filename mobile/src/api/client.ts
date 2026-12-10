import { tokenStore } from '../auth/tokenStore';
import { API_URL } from '../config';
import { HttpFailure, httpRequest, type HttpResponse } from './http';
import type { TokenPair } from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** No response at all (offline, DNS, timeout, server down). */
  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Send the access token (default true). */
  auth?: boolean;
  timeoutMs?: number;
}

type RefreshOutcome = 'ok' | 'expired' | 'network';

const sessionExpiredListeners = new Set<() => void>();

/** Called when the session can no longer be refreshed (revoked, expired, account deleted). */
export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}

/** Refresh tokens look like "<sessionId>.<secret>"; the session id stays the same across rotations. */
function sessionIdOf(refreshToken: string | null | undefined): string | null {
  const dot = refreshToken ? refreshToken.indexOf('.') : -1;
  return refreshToken && dot > 0 ? refreshToken.slice(0, dot) : null;
}

let notifiedSessionId: string | null = null;

/**
 * Ends `sessionId` locally. Storage is cleared only if it still holds that session (a late failure from a
 * previous account must not wipe a newer sign-in), and listeners hear about each session once per JS context –
 * also when another process (the background task) already cleared the storage.
 */
async function expireSession(sessionId: string | null): Promise<void> {
  const stored = sessionIdOf((await tokenStore.load(true)).refreshToken);
  if (stored !== null && stored !== sessionId) return;
  await tokenStore.clear();
  if (sessionId === null || notifiedSessionId === sessionId) return;
  notifiedSessionId = sessionId;
  for (const listener of sessionExpiredListeners) listener();
}

async function rawRequest<T>(path: string, opts: RequestOptions & { token?: string | null }): Promise<T> {
  let res: HttpResponse;
  try {
    res = await httpRequest({
      method: opts.method ?? 'GET',
      url: `${API_URL}${path}`,
      headers: {
        Accept: 'application/json',
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      timeoutMs: opts.timeoutMs ?? 15_000,
    });
  } catch (err) {
    const timedOut = err instanceof HttpFailure && err.kind === 'timeout';
    throw new ApiError(
      0,
      timedOut ? 'timeout' : 'network_error',
      timedOut ? 'The server is taking too long to respond. Try again.' : "Can't reach WeRoute. Check your internet connection.",
    );
  }

  if (res.status === 204) return undefined as T;
  if (res.status < 200 || res.status >= 300) {
    const error = (res.body as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    throw new ApiError(
      res.status,
      error?.code ?? `http_${res.status}`,
      error?.message ?? `Something went wrong (HTTP ${res.status}).`,
      error?.details,
    );
  }
  return res.body as T;
}

let refreshing: Promise<RefreshOutcome> | null = null;

async function refreshWith(refreshToken: string): Promise<void> {
  const { tokens } = await rawRequest<{ tokens: TokenPair }>('/v1/auth/refresh', {
    method: 'POST',
    body: { refreshToken },
  });
  await tokenStore.save(tokens);
}

async function doRefresh(): Promise<RefreshOutcome> {
  // The session this context believed in, before re-reading storage that another process may have changed.
  const known = sessionIdOf((await tokenStore.load()).refreshToken);
  const { refreshToken } = await tokenStore.load(true);
  if (!refreshToken) {
    await expireSession(known);
    return 'expired';
  }
  try {
    await refreshWith(refreshToken);
    return 'ok';
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 401) return 'network';
    // Another process (e.g. the background location task) may have rotated the token meanwhile.
    const latest = (await tokenStore.load(true)).refreshToken;
    if (latest && latest !== refreshToken) {
      try {
        await refreshWith(latest);
        return 'ok';
      } catch (retryErr) {
        if (!(retryErr instanceof ApiError) || retryErr.status !== 401) return 'network';
      }
    }
    await expireSession(sessionIdOf(refreshToken));
    return 'expired';
  }
}

/** Single-flight: concurrent callers share one refresh request (refresh tokens are single-use). */
export function refreshSession(): Promise<RefreshOutcome> {
  refreshing ??= doRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Returns a valid access token, refreshing it shortly before it expires. */
export async function getAccessToken(): Promise<string | null> {
  const tokens = await tokenStore.load();
  if (tokens.accessToken && tokens.accessTokenExpiresAt - Date.now() > 30_000) return tokens.accessToken;
  if (!tokens.refreshToken) return null;
  const outcome = await refreshSession();
  if (outcome === 'ok') return (await tokenStore.load()).accessToken;
  // Offline: hand out the old token; the request will fail and be retried later.
  return outcome === 'network' ? tokens.accessToken : null;
}

const signedOut = () => new ApiError(401, 'signed_out', 'Your session has ended. Please sign in again.');

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  if (opts.auth === false) return rawRequest<T>(path, opts);

  const sessionId = sessionIdOf((await tokenStore.load()).refreshToken);
  const token = await getAccessToken();
  if (!token) {
    await expireSession(sessionId);
    throw signedOut();
  }
  try {
    return await rawRequest<T>(path, { ...opts, token });
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 401) throw err;
    if (err.code === 'token_expired' || err.code === 'invalid_token') {
      const outcome = await refreshSession();
      if (outcome === 'ok') return rawRequest<T>(path, { ...opts, token: (await tokenStore.load()).accessToken });
      if (outcome === 'expired') throw signedOut();
      // Couldn't refresh right now (offline, server error): retryable – not a sign-out.
      throw new ApiError(0, 'refresh_failed', "Couldn't reach WeRoute to renew your session. Will retry.");
    }
    // session_revoked / unauthorized: the server ended this session.
    await expireSession(sessionId);
    throw signedOut();
  }
}

/** Raw call without auth handling, for endpoints that take the refresh token in the body. */
export function publicRequest<T>(path: string, opts: Omit<RequestOptions, 'auth'> = {}): Promise<T> {
  return rawRequest<T>(path, opts);
}
