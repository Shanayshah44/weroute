import type { AppContext } from '../../context.js';
import { hmacSha256, randomDigits, safeEqual } from '../../lib/crypto.js';
import { badRequest, tooManyRequests } from '../../lib/errors.js';

export type CodePurpose = 'email_verify' | 'password_reset' | 'phone_login';

export const CODE_TTL_MS = 10 * 60_000;
export const RESEND_COOLDOWN_MS = 60_000;
export const MAX_SENDS_PER_HOUR = 5;
export const MAX_ATTEMPTS = 5;

interface CodeRow {
  id: string;
  user_id: string | null;
  code_hash: string | null;
  attempts: number;
  expires_at: Date;
}

const invalidCode = () => badRequest('invalid_code', 'That code is invalid or has expired. Request a new one.');
const tooManyAttempts = () => tooManyRequests('Too many incorrect attempts. Request a new code.', undefined, 'too_many_attempts');

/**
 * One-time codes for email verification, password reset and phone sign-in.
 * Codes are stored as HMACs, expire after 10 minutes, allow 5 attempts and have resend limits.
 */
export class CodeService {
  private readonly ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  private hash(purpose: CodePurpose, target: string, code: string): string {
    return hmacSha256(this.ctx.config.JWT_SECRET, `${purpose}:${target}:${code}`);
  }

  /** Creates a code and invalidates older ones. `generate: false` only records the send (provider-managed codes). */
  async issue(
    purpose: CodePurpose,
    target: string,
    opts: { userId?: string | null; generate: boolean },
  ): Promise<{ id: string; code: string | null }> {
    const { rows } = await this.ctx.db.query<{ created_at: Date }>(
      `SELECT created_at FROM verification_codes
        WHERE purpose = $1 AND target = $2 AND created_at > now() - interval '1 hour'
        ORDER BY created_at DESC`,
      [purpose, target],
    );
    const last = rows[0];
    if (last) {
      const waitMs = RESEND_COOLDOWN_MS - (Date.now() - last.created_at.getTime());
      if (waitMs > 0) {
        const s = Math.ceil(waitMs / 1000);
        throw tooManyRequests(`Please wait ${s} seconds before requesting another code.`, s, 'code_cooldown');
      }
    }
    if (rows.length >= MAX_SENDS_PER_HOUR) {
      throw tooManyRequests('Too many codes requested. Try again in an hour.', 3600, 'too_many_codes');
    }

    const code = opts.generate ? randomDigits(6) : null;
    const id = await this.ctx.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE verification_codes SET consumed_at = now()
          WHERE purpose = $1 AND target = $2 AND consumed_at IS NULL`,
        [purpose, target],
      );
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO verification_codes (purpose, target, user_id, code_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [purpose, target, opts.userId ?? null, code ? this.hash(purpose, target, code) : null, new Date(Date.now() + CODE_TTL_MS)],
      );
      return inserted.rows[0]!.id;
    });
    return { id, code };
  }

  /** Removes a code whose delivery failed so the user is not blocked by the resend cooldown. */
  async discard(id: string): Promise<void> {
    await this.ctx.db.query('DELETE FROM verification_codes WHERE id = $1', [id]);
  }

  async verify(
    purpose: CodePurpose,
    target: string,
    code: string,
    externalCheck?: (code: string) => Promise<boolean>,
  ): Promise<{ userId: string | null }> {
    const { rows } = await this.ctx.db.query<CodeRow>(
      `SELECT id, user_id, code_hash, attempts, expires_at FROM verification_codes
        WHERE purpose = $1 AND target = $2 AND consumed_at IS NULL
        ORDER BY created_at DESC LIMIT 1`,
      [purpose, target],
    );
    const row = rows[0];
    if (!row) throw invalidCode();
    if (row.expires_at.getTime() <= Date.now()) throw badRequest('code_expired', 'That code has expired. Request a new one.');

    // Count the attempt before checking so parallel guesses cannot exceed the limit.
    const counted = await this.ctx.db.query<{ attempts: number }>(
      `UPDATE verification_codes SET attempts = attempts + 1
        WHERE id = $1 AND attempts < $2 AND consumed_at IS NULL
        RETURNING attempts`,
      [row.id, MAX_ATTEMPTS],
    );
    const attempts = counted.rows[0]?.attempts;
    if (attempts === undefined) throw tooManyAttempts();

    const ok = externalCheck
      ? await externalCheck(code)
      : row.code_hash !== null && safeEqual(row.code_hash, this.hash(purpose, target, code));
    if (!ok) {
      const remaining = MAX_ATTEMPTS - attempts;
      if (remaining <= 0) throw tooManyAttempts();
      throw badRequest('invalid_code', `Incorrect code. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`, {
        remainingAttempts: remaining,
      });
    }

    const consumed = await this.ctx.db.query(
      'UPDATE verification_codes SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL',
      [row.id],
    );
    if (consumed.rowCount === 0) throw invalidCode();
    return { userId: row.user_id };
  }
}
