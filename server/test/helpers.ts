import { randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { io as ioClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { loadConfig } from '../src/config.js';
import { createContext, type AppContext } from '../src/context.js';
import { createPgliteDatabase } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';
import { createLogger } from '../src/logger.js';
import { startServer, type RunningServer } from '../src/server.js';
import { GoogleVerifier } from '../src/services/google.js';

export const GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
export const PASSWORD = 'correct horse battery';

export interface TestApp {
  ctx: AppContext;
  server: RunningServer;
  api: () => ReturnType<typeof request>;
  signGoogleToken(claims: Record<string, unknown>, opts?: { audience?: string; issuer?: string }): Promise<string>;
  close(): Promise<void>;
}

export interface TestUser {
  id: string;
  email: string;
  accessToken: string;
  refreshToken: string;
  auth: { Authorization: string };
}

export async function createTestApp(env: Record<string, string> = {}): Promise<TestApp> {
  const config = loadConfig({
    NODE_ENV: 'test',
    JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256-signing',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_ENABLED: 'false',
    EMAIL_PROVIDER: 'console',
    SMS_PROVIDER: 'console',
    GOOGLE_CLIENT_IDS: GOOGLE_CLIENT_ID,
    ...env,
  });
  const log = createLogger({ level: 'silent', pretty: false });
  const db = await createPgliteDatabase();
  await migrate(db);

  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  const google = new GoogleVerifier(config.GOOGLE_CLIENT_IDS, createLocalJWKSet({ keys: [jwk] }));

  const ctx = createContext({ config, log, db, google });
  const server = await startServer(ctx, { port: 0, host: '127.0.0.1' });

  return {
    ctx,
    server,
    api: () => request(server.url),
    signGoogleToken: (claims, opts) =>
      new SignJWT({ email_verified: true, ...claims })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
        .setIssuer(opts?.issuer ?? 'https://accounts.google.com')
        .setAudience(opts?.audience ?? GOOGLE_CLIENT_ID)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey),
    close: async () => {
      await server.close();
      await ctx.db.close();
    },
  };
}

export function uniqueEmail(prefix = 'user'): string {
  return `${prefix}-${randomUUID().slice(0, 8)}@example.com`;
}

export function bearer(accessToken: string) {
  return { Authorization: `Bearer ${accessToken}` };
}

/** Signs up with email + password and verifies the email using the code from the console outbox. */
export async function createVerifiedUser(t: TestApp, name = 'Test User', email = uniqueEmail()): Promise<TestUser> {
  const res = await t.api().post('/v1/auth/email/sign-up').send({ email, password: PASSWORD, displayName: name }).expect(201);
  const code = t.ctx.outbox.lastCodeFor(email);
  await t.api().post('/v1/auth/email/verify').set(bearer(res.body.tokens.accessToken)).send({ code }).expect(200);
  return {
    id: res.body.user.id,
    email,
    accessToken: res.body.tokens.accessToken,
    refreshToken: res.body.tokens.refreshToken,
    auth: bearer(res.body.tokens.accessToken),
  };
}

export async function createGroup(t: TestApp, owner: TestUser, body: Record<string, unknown> = {}) {
  const res = await t.api().post('/v1/groups').set(owner.auth).send({ name: 'Road trip', ...body }).expect(201);
  return res.body.group as { id: string; joinCode: string };
}

export function joinGroup(t: TestApp, user: TestUser, code: string) {
  return t.api().post('/v1/groups/join').set(user.auth).send({ code });
}

export function point(lat: number, lng: number, recordedAt = Date.now()) {
  return { lat, lng, accuracy: 8, heading: 90, speed: 12.5, recordedAt };
}

export function connectSocket(t: TestApp, accessToken?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(t.server.url, {
      auth: accessToken ? { token: accessToken } : {},
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => {
      socket.close();
      reject(err);
    });
  });
}

export function nextEvent<T = unknown>(socket: Socket, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for "${event}"`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

/** Resolves true if the event does NOT arrive within the window. */
export function noEvent(socket: Socket, event: string, windowMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const handler = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve(true);
    }, windowMs);
    socket.once(event, handler);
  });
}
