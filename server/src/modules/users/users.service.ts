import { hash, verify } from '@node-rs/argon2';
import type { AppContext } from '../../context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import type { Departure } from '../groups/groups.service.js';
import { findUserById, getUserById, toUserDto, USER_COLUMNS, type UserDto, type UserRow } from './users.repo.js';

export interface SessionDto {
  id: string;
  deviceName: string | null;
  platform: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

export class UserService {
  private readonly ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  async me(userId: string): Promise<UserDto> {
    return toUserDto(await getUserById(this.ctx.db, userId));
  }

  async updateProfile(userId: string, patch: { displayName: string }): Promise<UserDto> {
    const { rows } = await this.ctx.db.query<UserRow>(
      `UPDATE users SET display_name = $2, updated_at = now() WHERE id = $1 RETURNING ${USER_COLUMNS}`,
      [userId, patch.displayName],
    );
    if (!rows[0]) throw notFound('user_not_found', 'Account not found');
    await this.ctx.groups.broadcastMemberChange(userId);
    return toUserDto(rows[0]);
  }

  /** Sets or changes the password and signs out every other device. */
  async changePassword(
    userId: string,
    currentSessionId: string,
    input: { currentPassword?: string; newPassword: string },
  ): Promise<void> {
    const user = await getUserById(this.ctx.db, userId);
    if (!user.email) throw badRequest('no_email', 'Passwords can only be used with an email address.');
    if (user.password_hash) {
      // 400 rather than 401 so clients don't mistake it for an expired session.
      if (!input.currentPassword) throw badRequest('current_password_required', 'Enter your current password.');
      if (!(await verify(user.password_hash, input.currentPassword))) {
        throw badRequest('invalid_password', 'Your current password is incorrect.');
      }
    }
    const passwordHash = await hash(input.newPassword);
    const revoked = await this.ctx.db.transaction(async (tx) => {
      await tx.query(
        'UPDATE users SET password_hash = $2, password_changed_at = now(), updated_at = now() WHERE id = $1',
        [userId, passwordHash],
      );
      return this.ctx.tokens.revokeAll(tx, userId, 'password_changed', currentSessionId);
    });
    this.ctx.tokens.disconnectSessions(revoked);
  }

  async listSessions(userId: string, currentSessionId: string): Promise<SessionDto[]> {
    const { rows } = await this.ctx.db.query<{
      id: string;
      device_name: string | null;
      platform: string | null;
      created_at: Date;
      last_used_at: Date;
    }>(
      `SELECT id, device_name, platform, created_at, last_used_at FROM sessions
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
        ORDER BY last_used_at DESC`,
      [userId],
    );
    return rows.map((r) => ({
      id: r.id,
      deviceName: r.device_name,
      platform: r.platform,
      createdAt: r.created_at.toISOString(),
      lastUsedAt: r.last_used_at.toISOString(),
      current: r.id === currentSessionId,
    }));
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const revoked = await this.ctx.tokens.revokeSession(userId, sessionId, 'revoked_by_user');
    if (!revoked) throw notFound('session_not_found', 'That session no longer exists.');
  }

  /**
   * Permanently deletes the account: hands over (or deletes) owned groups, then removes the user,
   * which cascades to sessions, memberships, bans and the stored location.
   */
  async deleteAccount(userId: string): Promise<void> {
    const departures = await this.ctx.db.transaction(async (tx) => {
      const user = await findUserById(tx, userId, true);
      if (!user) throw notFound('user_not_found', 'Account not found');
      // Sorted so concurrent transactions lock groups in the same order (group row, then membership).
      const { rows } = await tx.query<{ group_id: string }>(
        'SELECT group_id FROM group_members WHERE user_id = $1 ORDER BY group_id',
        [userId],
      );
      const result: Array<{ groupId: string; departure: Departure }> = [];
      for (const { group_id } of rows) {
        const departure = await this.ctx.groups.departInTx(tx, group_id, userId);
        if (departure) result.push({ groupId: group_id, departure });
      }
      await tx.query('DELETE FROM users WHERE id = $1', [userId]);
      return result;
    });
    for (const { groupId, departure } of departures) this.ctx.groups.emitDeparture(groupId, userId, departure);
    this.ctx.realtime.disconnectUser(userId);
  }
}
