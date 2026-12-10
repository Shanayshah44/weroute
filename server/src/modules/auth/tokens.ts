import { randomUUID } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';
import type { AppContext } from '../../context.js';
import type { Queryable } from '../../db/index.js';
import { hmacSha256, randomToken, safeEqual, sha256 } from '../../lib/crypto.js';
import { unauthorized } from '../../lib/errors.js';

export interface TokenPair {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface AccessClaims {
  userId: string;
  sessionId: string;
}

export interface DeviceInfo {
  name?: string;
  platform?: string;
}

const AUDIENCE = 'weroute-api';
/** A rotated refresh token may be replayed for this long (lost responses, two app processes refreshing at once). */
export const REFRESH_REUSE_GRACE_MS = 60_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SessionRow {
  id: string;
  user_id: string;
  refresh_hash: string;
  prev_refresh_hash: string | null;
  rotated_at: Date | null;
  expires_at: Date;
  revoked_at: Date | null;
}

const sessionExpired = () => unauthorized('invalid_refresh_token', 'Your session has expired. Please sign in again.');

/**
 * Access tokens: short-lived HS256 JWTs (sub = user id, sid = session id).
 * Refresh tokens: opaque "<sessionId>.<secret>", stored hashed, rotated on every use, with reuse detection.
 */
export class TokenService {
  private readonly ctx: AppContext;
  private readonly key: Uint8Array;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.key = new TextEncoder().encode(ctx.config.JWT_SECRET);
  }

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.ctx.config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  }

  private async pair(userId: string, sessionId: string, secret: string, refreshExpiresAt: Date): Promise<TokenPair> {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + this.ctx.config.ACCESS_TOKEN_TTL_SECONDS;
    const accessToken = await new SignJWT({ sid: sessionId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(this.ctx.config.JWT_ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .sign(this.key);
    return {
      accessToken,
      accessTokenExpiresAt: new Date(exp * 1000).toISOString(),
      refreshToken: `${sessionId}.${secret}`,
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
    };
  }

  async createSession(q: Queryable, userId: string, device: DeviceInfo | undefined, ip: string | undefined): Promise<TokenPair> {
    const sessionId = randomUUID();
    const secret = randomToken(32);
    const expiresAt = this.refreshExpiry();
    await q.query(
      `INSERT INTO sessions (id, user_id, refresh_hash, device_name, platform, ip, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [sessionId, userId, sha256(secret), device?.name ?? null, device?.platform ?? null, ip ?? null, expiresAt],
    );
    return this.pair(userId, sessionId, secret, expiresAt);
  }

  async verifyAccessToken(token: string): Promise<AccessClaims> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: this.ctx.config.JWT_ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') throw new Error('missing claims');
      return { userId: payload.sub, sessionId: payload.sid };
    } catch (err) {
      if (err instanceof errors.JWTExpired) throw unauthorized('token_expired', 'Access token expired');
      throw unauthorized('invalid_token', 'Invalid access token');
    }
  }

  /** Returns null when the session was revoked/expired or the user was deleted. */
  async getActiveSession(sessionId: string, userId: string): Promise<{ verified: boolean } | null> {
    const { rows } = await this.ctx.db.query<{ verified: boolean }>(
      `SELECT (u.email_verified_at IS NOT NULL OR u.phone_verified_at IS NOT NULL OR u.google_sub IS NOT NULL) AS verified
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = $1 AND s.user_id = $2 AND s.revoked_at IS NULL AND s.expires_at > now()`,
      [sessionId, userId],
    );
    return rows[0] ?? null;
  }

  private parseRefreshToken(refreshToken: string): { sessionId: string; secret: string } | null {
    const dot = refreshToken.indexOf('.');
    if (dot <= 0) return null;
    const sessionId = refreshToken.slice(0, dot);
    const secret = refreshToken.slice(dot + 1);
    if (!UUID_RE.test(sessionId) || secret.length < 20 || secret.length > 200) return null;
    return { sessionId, secret };
  }

  /**
   * The next refresh secret is derived from the current one with a server-side key. Replaying the previous
   * token inside the grace window therefore returns the *same* replacement (idempotent), so two app processes
   * refreshing at once – or a retried request whose response was lost – end up holding identical tokens.
   */
  private nextSecret(sessionId: string, secret: string): string {
    return hmacSha256(this.ctx.config.JWT_SECRET, `refresh:${sessionId}:${secret}`);
  }

  async refresh(refreshToken: string, ip?: string): Promise<TokenPair> {
    const parsed = this.parseRefreshToken(refreshToken);
    if (!parsed) throw sessionExpired();
    const hash = sha256(parsed.secret);
    const next = this.nextSecret(parsed.sessionId, parsed.secret);

    const outcome = await this.ctx.db.transaction(async (tx) => {
      const { rows } = await tx.query<SessionRow>(
        `SELECT id, user_id, refresh_hash, prev_refresh_hash, rotated_at, expires_at, revoked_at
           FROM sessions WHERE id = $1 FOR UPDATE`,
        [parsed.sessionId],
      );
      const s = rows[0];
      if (!s || s.revoked_at || s.expires_at.getTime() <= Date.now()) return { kind: 'invalid' as const };

      const expiresAt = this.refreshExpiry();
      if (safeEqual(hash, s.refresh_hash)) {
        await tx.query(
          `UPDATE sessions SET prev_refresh_hash = refresh_hash, refresh_hash = $2, rotated_at = now(),
                  last_used_at = now(), ip = COALESCE($3, ip), expires_at = $4
            WHERE id = $1`,
          [s.id, sha256(next), ip ?? null, expiresAt],
        );
        return { kind: 'ok' as const, userId: s.user_id, expiresAt };
      }
      if (s.prev_refresh_hash && safeEqual(hash, s.prev_refresh_hash)) {
        const withinGrace = s.rotated_at && Date.now() - s.rotated_at.getTime() < REFRESH_REUSE_GRACE_MS;
        if (withinGrace && safeEqual(sha256(next), s.refresh_hash)) {
          await tx.query(`UPDATE sessions SET last_used_at = now() WHERE id = $1`, [s.id]);
          return { kind: 'ok' as const, userId: s.user_id, expiresAt: s.expires_at };
        }
        // An old refresh token was replayed: assume it was stolen and kill the whole session.
        await tx.query(
          `UPDATE sessions SET revoked_at = now(), revoked_reason = 'refresh_token_reuse' WHERE id = $1`,
          [s.id],
        );
        return { kind: 'reused' as const };
      }
      return { kind: 'invalid' as const };
    });

    if (outcome.kind === 'ok') return this.pair(outcome.userId, parsed.sessionId, next, outcome.expiresAt);
    if (outcome.kind === 'reused') {
      this.ctx.realtime.disconnectSession(parsed.sessionId);
      this.ctx.log.warn({ sessionId: parsed.sessionId }, 'Refresh token reuse detected; session revoked');
    }
    throw sessionExpired();
  }

  /** Revokes the session that owns this refresh token (used for sign-out; works with an expired access token). */
  async revokeByRefreshToken(refreshToken: string): Promise<void> {
    const parsed = this.parseRefreshToken(refreshToken);
    if (!parsed) return;
    const hash = sha256(parsed.secret);
    const { rows } = await this.ctx.db.query<Pick<SessionRow, 'refresh_hash' | 'prev_refresh_hash'>>(
      'SELECT refresh_hash, prev_refresh_hash FROM sessions WHERE id = $1 AND revoked_at IS NULL',
      [parsed.sessionId],
    );
    const s = rows[0];
    if (!s) return;
    if (safeEqual(hash, s.refresh_hash) || (s.prev_refresh_hash !== null && safeEqual(hash, s.prev_refresh_hash))) {
      await this.ctx.db.query(
        `UPDATE sessions SET revoked_at = now(), revoked_reason = 'sign_out' WHERE id = $1 AND revoked_at IS NULL`,
        [parsed.sessionId],
      );
      this.ctx.realtime.disconnectSession(parsed.sessionId);
    }
  }

  async revokeSession(userId: string, sessionId: string, reason: string): Promise<boolean> {
    const { rowCount } = await this.ctx.db.query(
      `UPDATE sessions SET revoked_at = now(), revoked_reason = $3
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [sessionId, userId, reason],
    );
    if (rowCount > 0) this.ctx.realtime.disconnectSession(sessionId);
    return rowCount > 0;
  }

  /** Revokes all of a user's sessions (optionally keeping one). Returns revoked ids; callers disconnect after commit. */
  async revokeAll(q: Queryable, userId: string, reason: string, exceptSessionId?: string): Promise<string[]> {
    const { rows } = await q.query<{ id: string }>(
      `UPDATE sessions SET revoked_at = now(), revoked_reason = $2
        WHERE user_id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id <> $3::uuid)
        RETURNING id`,
      [userId, reason, exceptSessionId ?? null],
    );
    return rows.map((r) => r.id);
  }

  disconnectSessions(sessionIds: string[]): void {
    for (const id of sessionIds) this.ctx.realtime.disconnectSession(id);
  }
}
