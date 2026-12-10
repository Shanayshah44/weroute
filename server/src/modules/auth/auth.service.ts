import { hash, verify } from '@node-rs/argon2';
import type { AppContext } from '../../context.js';
import { AppError, badRequest, conflict, tooManyRequests, unauthorized, uniqueViolation } from '../../lib/errors.js';
import { normalizePhone } from '../../lib/phone.js';
import { codeEmail } from '../../services/mailer.js';
import {
  findUserByEmail,
  getUserById,
  toUserDto,
  USER_COLUMNS,
  type UserDto,
  type UserRow,
} from '../users/users.repo.js';
import type { DeviceInfo, TokenPair } from './tokens.js';

export interface AuthResult {
  user: UserDto;
  tokens: TokenPair;
  isNewUser: boolean;
}

const invalidCredentials = () => unauthorized('invalid_credentials', 'Incorrect email or password.');

export class AuthService {
  private readonly ctx: AppContext;
  /** Hash used to keep response times similar for unknown emails. */
  private dummyHash: Promise<string> | null = null;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= hash('weroute-timing-equalizer');
    return this.dummyHash;
  }

  // ---------------------------------------------------------------- email + password

  async signUpWithEmail(
    input: { email: string; password: string; displayName: string },
    device: DeviceInfo | undefined,
    ip: string | undefined,
  ): Promise<AuthResult> {
    const passwordHash = await hash(input.password);
    let user: UserRow;
    try {
      const { rows } = await this.ctx.db.query<UserRow>(
        `INSERT INTO users (email, password_hash, password_changed_at, display_name)
         VALUES ($1, $2, now(), $3) RETURNING ${USER_COLUMNS}`,
        [input.email, passwordHash, input.displayName],
      );
      user = rows[0]!;
    } catch (err) {
      if (uniqueViolation(err)) throw conflict('email_taken', 'An account with this email already exists. Sign in instead.');
      throw err;
    }
    try {
      await this.sendEmailVerification(user);
    } catch (err) {
      // The account exists either way; the user can request another code from the app.
      this.ctx.log.error({ err }, 'Failed to send verification email');
    }
    const tokens = await this.ctx.tokens.createSession(this.ctx.db, user.id, device, ip);
    return { user: toUserDto(user), tokens, isNewUser: true };
  }

  async sendEmailVerification(user: UserRow): Promise<void> {
    if (!user.email) throw badRequest('no_email', 'Your account has no email address.');
    if (user.email_verified_at) throw badRequest('already_verified', 'Your email is already verified.');
    const { code } = await this.ctx.codes.issue('email_verify', user.email, { userId: user.id, generate: true });
    await this.ctx.mailer.send({ to: user.email, ...codeEmail('verify', code!, user.display_name) });
  }

  async resendEmailVerification(userId: string): Promise<void> {
    await this.sendEmailVerification(await getUserById(this.ctx.db, userId));
  }

  async signInWithEmail(email: string, password: string, device: DeviceInfo | undefined, ip: string | undefined): Promise<AuthResult> {
    const waitMs = this.ctx.limiters.login.consume(email);
    if (waitMs > 0) {
      throw tooManyRequests('Too many sign-in attempts. Try again later or reset your password.', Math.ceil(waitMs / 1000));
    }
    const user = await findUserByEmail(this.ctx.db, email);
    if (!user || !user.password_hash) {
      await verify(await this.getDummyHash(), password).catch(() => false);
      throw invalidCredentials();
    }
    if (!(await verify(user.password_hash, password))) throw invalidCredentials();
    this.ctx.limiters.login.reset(email);
    const tokens = await this.ctx.tokens.createSession(this.ctx.db, user.id, device, ip);
    return { user: toUserDto(user), tokens, isNewUser: false };
  }

  async verifyEmail(userId: string, code: string): Promise<UserDto> {
    const user = await getUserById(this.ctx.db, userId);
    if (!user.email) throw badRequest('no_email', 'Your account has no email address.');
    if (user.email_verified_at) return toUserDto(user);
    await this.ctx.codes.verify('email_verify', user.email, code);
    const { rows } = await this.ctx.db.query<UserRow>(
      `UPDATE users SET email_verified_at = now(), updated_at = now() WHERE id = $1 RETURNING ${USER_COLUMNS}`,
      [userId],
    );
    return toUserDto(rows[0]!);
  }

  /** Always succeeds from the caller's point of view so it cannot be used to discover accounts. */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await findUserByEmail(this.ctx.db, email);
    if (!user) return;
    try {
      const { code } = await this.ctx.codes.issue('password_reset', email, { userId: user.id, generate: true });
      await this.ctx.mailer.send({ to: email, ...codeEmail('reset', code!, user.display_name) });
    } catch (err) {
      if (err instanceof AppError && err.status === 429) return;
      throw err;
    }
  }

  async resetPassword(
    input: { email: string; code: string; newPassword: string },
    device: DeviceInfo | undefined,
    ip: string | undefined,
  ): Promise<AuthResult> {
    const user = await findUserByEmail(this.ctx.db, input.email);
    if (!user) throw badRequest('invalid_code', 'That code is invalid or has expired. Request a new one.');
    await this.ctx.codes.verify('password_reset', input.email, input.code);
    const passwordHash = await hash(input.newPassword);
    const { updated, tokens, revoked } = await this.ctx.db.transaction(async (tx) => {
      const { rows } = await tx.query<UserRow>(
        `UPDATE users SET password_hash = $2, password_changed_at = now(),
                email_verified_at = COALESCE(email_verified_at, now()), updated_at = now()
          WHERE id = $1 RETURNING ${USER_COLUMNS}`,
        [user.id, passwordHash],
      );
      const revoked = await this.ctx.tokens.revokeAll(tx, user.id, 'password_reset');
      const tokens = await this.ctx.tokens.createSession(tx, user.id, device, ip);
      return { updated: rows[0]!, tokens, revoked };
    });
    this.ctx.tokens.disconnectSessions(revoked);
    this.ctx.limiters.login.reset(input.email);
    return { user: toUserDto(updated), tokens, isNewUser: false };
  }

  // ---------------------------------------------------------------- phone OTP

  private requireSms() {
    if (!this.ctx.sms) throw badRequest('phone_auth_disabled', 'Phone sign-in is not available on this server.');
    return this.ctx.sms;
  }

  async startPhoneSignIn(rawPhone: string, country?: string) {
    const sms = this.requireSms();
    const phone = normalizePhone(rawPhone, country ?? this.ctx.config.PHONE_DEFAULT_COUNTRY);
    const { id, code } = await this.ctx.codes.issue('phone_login', phone, { generate: !sms.managesCodes });
    try {
      await sms.send(phone, code);
    } catch (err) {
      await this.ctx.codes.discard(id);
      if (err instanceof AppError) throw err;
      this.ctx.log.error({ err }, 'SMS send failed');
      throw new AppError(502, 'sms_failed', 'We could not send the SMS code. Try again later.');
    }
    return { phone, resendAfterSeconds: 60, expiresInSeconds: 600 };
  }

  async verifyPhoneSignIn(
    input: { phone: string; code: string; displayName?: string; country?: string },
    device: DeviceInfo | undefined,
    ip: string | undefined,
  ): Promise<AuthResult> {
    const sms = this.requireSms();
    const phone = normalizePhone(input.phone, input.country ?? this.ctx.config.PHONE_DEFAULT_COUNTRY);
    await this.ctx.codes.verify('phone_login', phone, input.code, sms.managesCodes ? (c) => sms.check(phone, c) : undefined);

    return this.ctx.db.transaction(async (tx) => {
      const existing = await tx.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE phone = $1 FOR UPDATE`, [phone]);
      let user = existing.rows[0];
      let isNewUser = false;
      if (user) {
        if (!user.phone_verified_at) {
          const { rows } = await tx.query<UserRow>(
            `UPDATE users SET phone_verified_at = now(), updated_at = now() WHERE id = $1 RETURNING ${USER_COLUMNS}`,
            [user.id],
          );
          user = rows[0]!;
        }
      } else {
        const { rows } = await tx.query<UserRow>(
          `INSERT INTO users (phone, phone_verified_at, display_name) VALUES ($1, now(), $2) RETURNING ${USER_COLUMNS}`,
          [phone, input.displayName ?? null],
        );
        user = rows[0]!;
        isNewUser = true;
      }
      const tokens = await this.ctx.tokens.createSession(tx, user.id, device, ip);
      return { user: toUserDto(user), tokens, isNewUser };
    });
  }

  // ---------------------------------------------------------------- Google

  async signInWithGoogle(idToken: string, device: DeviceInfo | undefined, ip: string | undefined): Promise<AuthResult> {
    const identity = await this.ctx.google.verify(idToken);

    const result = await this.ctx.db.transaction(async (tx) => {
      let revoked: string[] = [];
      let isNewUser = false;

      const bySub = await tx.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE google_sub = $1 FOR UPDATE`, [identity.sub]);
      let user = bySub.rows[0];

      if (!user && identity.email && identity.emailVerified) {
        const byEmail = await findUserByEmail(tx, identity.email, true);
        if (byEmail) {
          if (byEmail.google_sub) throw conflict('email_in_use', 'This email is linked to a different Google account.');
          if (byEmail.email_verified_at) {
            const { rows } = await tx.query<UserRow>(
              `UPDATE users SET google_sub = $2, display_name = COALESCE(display_name, $3), updated_at = now()
                WHERE id = $1 RETURNING ${USER_COLUMNS}`,
              [byEmail.id, identity.sub, identity.name ?? null],
            );
            user = rows[0]!;
          } else {
            // Someone registered this email without verifying it (possible account pre-hijacking).
            // Google proved ownership, so drop the unverified password and sign out its sessions.
            const { rows } = await tx.query<UserRow>(
              `UPDATE users SET google_sub = $2, email_verified_at = now(), password_hash = NULL,
                      password_changed_at = NULL, display_name = COALESCE(display_name, $3), updated_at = now()
                WHERE id = $1 RETURNING ${USER_COLUMNS}`,
              [byEmail.id, identity.sub, identity.name ?? null],
            );
            user = rows[0]!;
            revoked = await this.ctx.tokens.revokeAll(tx, byEmail.id, 'account_claimed_via_google');
          }
        } else {
          const { rows } = await tx.query<UserRow>(
            `INSERT INTO users (email, email_verified_at, google_sub, display_name)
             VALUES ($1, now(), $2, $3) RETURNING ${USER_COLUMNS}`,
            [identity.email, identity.sub, identity.name ?? null],
          );
          user = rows[0]!;
          isNewUser = true;
        }
      }

      if (!user) {
        const { rows } = await tx.query<UserRow>(
          `INSERT INTO users (google_sub, display_name) VALUES ($1, $2) RETURNING ${USER_COLUMNS}`,
          [identity.sub, identity.name ?? null],
        );
        user = rows[0]!;
        isNewUser = true;
      }

      const tokens = await this.ctx.tokens.createSession(tx, user.id, device, ip);
      return { auth: { user: toUserDto(user), tokens, isNewUser }, revoked };
    });

    this.ctx.tokens.disconnectSessions(result.revoked);
    return result.auth;
  }

  // ---------------------------------------------------------------- sessions

  async signOutEverywhere(userId: string): Promise<void> {
    const revoked = await this.ctx.tokens.revokeAll(this.ctx.db, userId, 'sign_out_all');
    this.ctx.tokens.disconnectSessions(revoked);
  }
}
