import type { AppContext } from '../../context.js';
import type { Queryable } from '../../db/index.js';
import { badRequest, conflict, forbidden, gone, notFound, tooManyRequests, uniqueViolation } from '../../lib/errors.js';
import { generateJoinCode, normalizeJoinCode } from '../../lib/joinCode.js';
import { ServerEvents } from '../../realtime/bus.js';
import { LOCATION_COLUMNS, toLocationDto, type LocationDto, type LocationRow } from '../locations/location.dto.js';
import { policy, type MemberStatus, type Role } from './policy.js';

interface GroupRow {
  id: string;
  name: string;
  join_code: string;
  require_approval: boolean;
  locked: boolean;
  max_members: number;
  expires_at: Date | null;
  created_at: Date;
  my_role: Role;
  my_status: MemberStatus;
  my_sharing: boolean;
  member_count: number;
  pending_count: number;
}

export interface GroupDto {
  id: string;
  name: string;
  /** Only visible to active members. */
  joinCode: string | null;
  requireApproval: boolean;
  locked: boolean;
  maxMembers: number;
  expiresAt: string | null;
  isExpired: boolean;
  memberCount: number;
  /** Only reported to admins. */
  pendingCount: number;
  myRole: Role;
  myStatus: MemberStatus;
  mySharingEnabled: boolean;
  createdAt: string;
}

export interface MemberDto {
  userId: string;
  displayName: string | null;
  role: Role;
  status: MemberStatus;
  sharingEnabled: boolean;
  joinedAt: string;
  location: LocationDto | null;
}

interface MemberRow extends LocationRow {
  user_id: string;
  display_name: string | null;
  role: Role;
  status: MemberStatus;
  sharing_enabled: boolean;
  joined_at: Date;
}

interface MembershipRow {
  role: Role;
  status: MemberStatus;
}

export interface Departure {
  deleted: boolean;
  newOwnerId: string | null;
  /** Remaining members to notify when the group was deleted. */
  notifyUserIds: string[];
}

export interface GroupSettingsPatch {
  name?: string;
  requireApproval?: boolean;
  locked?: boolean;
  maxMembers?: number;
  expiresInHours?: number | null;
}

const GROUP_SELECT = `
  SELECT g.id, g.name, g.join_code, g.require_approval, g.locked, g.max_members, g.expires_at, g.created_at,
         gm.role AS my_role, gm.status AS my_status, gm.sharing_enabled AS my_sharing,
         (SELECT count(*)::int FROM group_members m WHERE m.group_id = g.id AND m.status = 'active') AS member_count,
         (SELECT count(*)::int FROM group_members m WHERE m.group_id = g.id AND m.status = 'pending') AS pending_count
    FROM group_members gm
    JOIN groups g ON g.id = gm.group_id`;

const groupNotFound = () => notFound('group_not_found', 'Group not found, or you are no longer a member.');
const membershipPending = () =>
  forbidden('membership_pending', 'Your request to join is waiting for an admin to approve it.');
const adminRequired = () => forbidden('admin_required', 'Only group admins can do that.');
const ownerRequired = () => forbidden('owner_required', 'Only the group owner can do that.');
const memberNotFound = () => notFound('member_not_found', 'That person is not in this group.');

export class GroupService {
  private readonly ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  private isExpired(expiresAt: Date | null): boolean {
    return expiresAt !== null && expiresAt.getTime() <= Date.now();
  }

  private toGroupDto(row: GroupRow): GroupDto {
    const active = row.my_status === 'active';
    return {
      id: row.id,
      name: row.name,
      joinCode: active ? row.join_code : null,
      requireApproval: row.require_approval,
      locked: row.locked,
      maxMembers: row.max_members,
      expiresAt: row.expires_at?.toISOString() ?? null,
      isExpired: this.isExpired(row.expires_at),
      memberCount: row.member_count,
      pendingCount: active && policy.seePendingMembers(row.my_role) ? row.pending_count : 0,
      myRole: row.my_role,
      myStatus: row.my_status,
      mySharingEnabled: row.my_sharing,
      createdAt: row.created_at.toISOString(),
    };
  }

  // ---------------------------------------------------------------- queries

  async list(userId: string): Promise<GroupDto[]> {
    const { rows } = await this.ctx.db.query<GroupRow>(
      `${GROUP_SELECT} WHERE gm.user_id = $1 ORDER BY gm.status, lower(g.name)`,
      [userId],
    );
    return rows.map((r) => this.toGroupDto(r));
  }

  async getGroup(userId: string, groupId: string, q: Queryable = this.ctx.db): Promise<GroupDto> {
    const { rows } = await q.query<GroupRow>(`${GROUP_SELECT} WHERE gm.user_id = $1 AND g.id = $2`, [userId, groupId]);
    if (!rows[0]) throw groupNotFound();
    return this.toGroupDto(rows[0]);
  }

  async getDetail(userId: string, groupId: string): Promise<{ group: GroupDto; members: MemberDto[] }> {
    const group = await this.getGroup(userId, groupId);
    if (group.myStatus !== 'active') throw membershipPending();
    const members = await this.queryMembers(groupId, { includePending: policy.seePendingMembers(group.myRole) });
    return { group, members };
  }

  /**
   * Members of a group. A position is included only for active members who share with this group, while the
   * group has not ended – enforced here so detail responses and every realtime member event agree.
   */
  private async queryMembers(groupId: string, opts: { includePending: boolean; userId?: string }): Promise<MemberDto[]> {
    const cutoff = new Date(Date.now() - this.ctx.config.LOCATION_RETENTION_HOURS * 3_600_000);
    const { rows } = await this.ctx.db.query<MemberRow>(
      `SELECT gm.user_id, u.display_name, gm.role, gm.status, gm.sharing_enabled, gm.joined_at, ${LOCATION_COLUMNS}
         FROM group_members gm
         JOIN groups g ON g.id = gm.group_id
         JOIN users u ON u.id = gm.user_id
         LEFT JOIN user_locations l
                ON l.user_id = gm.user_id AND gm.status = 'active' AND gm.sharing_enabled AND l.received_at > $2
               AND (g.expires_at IS NULL OR g.expires_at > now())
        WHERE gm.group_id = $1
          AND (gm.status = 'active' OR $3::boolean)
          AND ($4::uuid IS NULL OR gm.user_id = $4::uuid)
        ORDER BY CASE gm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, gm.joined_at`,
      [groupId, cutoff, opts.includePending, opts.userId ?? null],
    );
    return rows.map((r) => ({
      userId: r.user_id,
      displayName: r.display_name,
      role: r.role,
      status: r.status,
      sharingEnabled: r.sharing_enabled,
      joinedAt: r.joined_at.toISOString(),
      location: toLocationDto(r),
    }));
  }

  async getMember(groupId: string, userId: string): Promise<MemberDto | null> {
    const [member] = await this.queryMembers(groupId, { includePending: true, userId });
    return member ?? null;
  }

  async isActiveMember(groupId: string, userId: string): Promise<boolean> {
    const { rowCount } = await this.ctx.db.query(
      `SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2 AND status = 'active'`,
      [groupId, userId],
    );
    return rowCount > 0;
  }

  private async requireActiveMembership(q: Queryable, groupId: string, userId: string): Promise<MembershipRow> {
    const { rows } = await q.query<MembershipRow>(
      'SELECT role, status FROM group_members WHERE group_id = $1 AND user_id = $2 FOR UPDATE',
      [groupId, userId],
    );
    const m = rows[0];
    if (!m) throw groupNotFound();
    if (m.status !== 'active') throw membershipPending();
    return m;
  }

  /**
   * Serialises membership changes per group (leave, remove, approve, role changes, transfer, delete...),
   * so e.g. an owner leaving can't pick a successor who is leaving at the same moment.
   */
  private async lockGroup(q: Queryable, groupId: string): Promise<boolean> {
    const { rowCount } = await q.query('SELECT 1 FROM groups WHERE id = $1 FOR UPDATE', [groupId]);
    return rowCount > 0;
  }

  private async requireLockedGroup(q: Queryable, groupId: string): Promise<void> {
    if (!(await this.lockGroup(q, groupId))) throw groupNotFound();
  }

  private async lockTarget(q: Queryable, groupId: string, userId: string): Promise<MembershipRow | null> {
    const { rows } = await q.query<MembershipRow>(
      'SELECT role, status FROM group_members WHERE group_id = $1 AND user_id = $2 FOR UPDATE',
      [groupId, userId],
    );
    return rows[0] ?? null;
  }

  private async userIds(q: Queryable, groupId: string, where = 'TRUE'): Promise<string[]> {
    const { rows } = await q.query<{ user_id: string }>(
      `SELECT user_id FROM group_members WHERE group_id = $1 AND ${where}`,
      [groupId],
    );
    return rows.map((r) => r.user_id);
  }

  private async assertCanJoinAnotherGroup(q: Queryable, userId: string): Promise<void> {
    const { rows } = await q.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM group_members WHERE user_id = $1',
      [userId],
    );
    const max = this.ctx.config.MAX_GROUPS_PER_USER;
    if ((rows[0]?.count ?? 0) >= max) {
      throw conflict('too_many_groups', `You can be in at most ${max} groups. Leave a group first.`);
    }
  }

  private async withUniqueCode<T>(fn: (code: string) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn(generateJoinCode());
      } catch (err) {
        if (uniqueViolation(err) === 'groups_join_code_key' && attempt < 5) continue;
        throw err;
      }
    }
  }

  private emitGroupUpdated(group: GroupDto): void {
    // Only shared fields – per-member fields (myRole, ...) differ for every recipient.
    const { id, name, joinCode, requireApproval, locked, maxMembers, expiresAt, isExpired, memberCount } = group;
    this.ctx.realtime.toGroup(id, ServerEvents.groupUpdated, {
      groupId: id,
      group: { name, joinCode, requireApproval, locked, maxMembers, expiresAt, isExpired, memberCount },
    });
  }

  private async emitMemberUpdated(groupId: string, userId: string): Promise<MemberDto | null> {
    const member = await this.getMember(groupId, userId);
    if (member) this.ctx.realtime.toGroup(groupId, ServerEvents.memberUpdated, { groupId, member });
    return member;
  }

  // ---------------------------------------------------------------- commands

  async create(
    userId: string,
    input: { name: string; requireApproval?: boolean; maxMembers?: number; expiresInHours?: number | null },
  ): Promise<{ group: GroupDto; members: MemberDto[] }> {
    const cap = this.ctx.config.MAX_MEMBERS_PER_GROUP;
    const maxMembers = Math.min(input.maxMembers ?? cap, cap);
    const expiresAt = input.expiresInHours ? new Date(Date.now() + input.expiresInHours * 3_600_000) : null;

    const groupId = await this.withUniqueCode((code) =>
      this.ctx.db.transaction(async (tx) => {
        await this.assertCanJoinAnotherGroup(tx, userId);
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO groups (name, join_code, require_approval, max_members, expires_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [input.name, code, input.requireApproval ?? false, maxMembers, expiresAt, userId],
        );
        const id = rows[0]!.id;
        await tx.query(
          `INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1, $2, 'owner', 'active')`,
          [id, userId],
        );
        return id;
      }),
    );
    return this.getDetail(userId, groupId);
  }

  async join(userId: string, rawCode: string): Promise<{ group: GroupDto; status: MemberStatus; alreadyMember: boolean }> {
    const code = normalizeJoinCode(rawCode);
    if (!code) throw badRequest('invalid_code_format', 'Join codes have 8 letters and numbers, like ABCD-2345.');
    const waitMs = this.ctx.limiters.join.consume(userId);
    if (waitMs > 0) throw tooManyRequests('Too many join attempts. Try again later.', Math.ceil(waitMs / 1000));

    const outcome = await this.ctx.db.transaction(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        locked: boolean;
        require_approval: boolean;
        max_members: number;
        expires_at: Date | null;
      }>('SELECT id, locked, require_approval, max_members, expires_at FROM groups WHERE join_code = $1 FOR UPDATE', [code]);
      const g = rows[0];
      if (!g) throw notFound('invalid_join_code', 'No group found with that code. Check it and try again.');
      if (this.isExpired(g.expires_at)) throw gone('group_expired', 'This group has ended.');

      const existing = await this.lockTarget(tx, g.id, userId);
      if (existing) return { groupId: g.id, status: existing.status, alreadyMember: true };

      const banned = await tx.query('SELECT 1 FROM group_bans WHERE group_id = $1 AND user_id = $2', [g.id, userId]);
      if (banned.rowCount > 0) throw forbidden('banned', 'You can no longer join this group.');
      if (g.locked) throw forbidden('group_locked', 'This group is locked. Ask an admin to unlock it.');
      await this.assertCanJoinAnotherGroup(tx, userId);
      const count = await tx.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM group_members WHERE group_id = $1',
        [g.id],
      );
      if ((count.rows[0]?.count ?? 0) >= g.max_members) throw conflict('group_full', 'This group is full.');

      const status: MemberStatus = g.require_approval ? 'pending' : 'active';
      await tx.query(
        `INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1, $2, 'member', $3)`,
        [g.id, userId, status],
      );
      return { groupId: g.id, status, alreadyMember: false };
    });

    if (!outcome.alreadyMember) {
      const member = await this.getMember(outcome.groupId, userId);
      if (member && outcome.status === 'active') {
        this.ctx.realtime.toGroup(outcome.groupId, ServerEvents.memberJoined, { groupId: outcome.groupId, member });
      } else if (member) {
        const admins = await this.userIds(this.ctx.db, outcome.groupId, `status = 'active' AND role IN ('owner', 'admin')`);
        for (const adminId of admins) {
          this.ctx.realtime.toUser(adminId, ServerEvents.memberPending, { groupId: outcome.groupId, member });
        }
      }
    }
    return {
      group: await this.getGroup(userId, outcome.groupId),
      status: outcome.status,
      alreadyMember: outcome.alreadyMember,
    };
  }

  async updateSettings(userId: string, groupId: string, patch: GroupSettingsPatch): Promise<GroupDto> {
    await this.ctx.db.transaction(async (tx) => {
      await this.requireLockedGroup(tx, groupId);
      const me = await this.requireActiveMembership(tx, groupId, userId);
      if (!policy.manageSettings(me.role)) throw adminRequired();

      if (patch.maxMembers !== undefined) {
        const cap = this.ctx.config.MAX_MEMBERS_PER_GROUP;
        if (patch.maxMembers > cap) throw badRequest('invalid_max_members', `Groups can have at most ${cap} members.`);
        const { rows } = await tx.query<{ count: number }>(
          'SELECT count(*)::int AS count FROM group_members WHERE group_id = $1',
          [groupId],
        );
        const count = rows[0]?.count ?? 0;
        if (patch.maxMembers < count) {
          throw badRequest('invalid_max_members', `The group already has ${count} members (including pending requests).`);
        }
      }

      const params: unknown[] = [groupId];
      const sets: string[] = [];
      const set = (column: string, value: unknown) => {
        params.push(value);
        sets.push(`${column} = $${params.length}`);
      };
      if (patch.name !== undefined) set('name', patch.name);
      if (patch.requireApproval !== undefined) set('require_approval', patch.requireApproval);
      if (patch.locked !== undefined) set('locked', patch.locked);
      if (patch.maxMembers !== undefined) set('max_members', patch.maxMembers);
      if (patch.expiresInHours !== undefined) {
        set('expires_at', patch.expiresInHours === null ? null : new Date(Date.now() + patch.expiresInHours * 3_600_000));
      }
      if (sets.length > 0) await tx.query(`UPDATE groups SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
    });
    const group = await this.getGroup(userId, groupId);
    this.emitGroupUpdated(group);
    return group;
  }

  async rotateCode(userId: string, groupId: string): Promise<GroupDto> {
    await this.withUniqueCode((code) =>
      this.ctx.db.transaction(async (tx) => {
        await this.requireLockedGroup(tx, groupId);
        const me = await this.requireActiveMembership(tx, groupId, userId);
        if (!policy.rotateCode(me.role)) throw adminRequired();
        await tx.query('UPDATE groups SET join_code = $2, updated_at = now() WHERE id = $1', [groupId, code]);
      }),
    );
    const group = await this.getGroup(userId, groupId);
    this.emitGroupUpdated(group);
    return group;
  }

  /**
   * Removes a member inside a transaction. When the owner leaves, ownership passes to the
   * longest-serving admin (else member); when nobody active is left, the group is deleted.
   * Returns null when the group or the membership no longer exists.
   */
  async departInTx(tx: Queryable, groupId: string, userId: string): Promise<Departure | null> {
    if (!(await this.lockGroup(tx, groupId))) return null;
    const membership = await this.lockTarget(tx, groupId, userId);
    if (!membership) return null;
    if (membership.role === 'owner') {
      const { rows } = await tx.query<{ user_id: string }>(
        `SELECT user_id FROM group_members
          WHERE group_id = $1 AND user_id <> $2 AND status = 'active'
          ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, joined_at
          LIMIT 1`,
        [groupId, userId],
      );
      const successor = rows[0]?.user_id;
      if (!successor) {
        const others = (await this.userIds(tx, groupId)).filter((id) => id !== userId);
        await tx.query('DELETE FROM groups WHERE id = $1', [groupId]);
        return { deleted: true, newOwnerId: null, notifyUserIds: others };
      }
      await tx.query('DELETE FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, userId]);
      const promoted = await tx.query(
        `UPDATE group_members SET role = 'owner', updated_at = now() WHERE group_id = $1 AND user_id = $2`,
        [groupId, successor],
      );
      // Never commit a group without an owner.
      if (promoted.rowCount !== 1) throw new Error(`Could not hand over ownership of group ${groupId}`);
      return { deleted: false, newOwnerId: successor, notifyUserIds: [] };
    }
    await tx.query('DELETE FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, userId]);
    return { deleted: false, newOwnerId: null, notifyUserIds: [] };
  }

  emitDeparture(groupId: string, userId: string, departure: Departure): void {
    this.ctx.realtime.removeUserFromGroup(userId, groupId);
    if (departure.deleted) {
      for (const id of departure.notifyUserIds) this.ctx.realtime.toUser(id, ServerEvents.groupDeleted, { groupId });
      this.ctx.realtime.closeGroup(groupId);
      return;
    }
    this.ctx.realtime.toGroup(groupId, ServerEvents.memberLeft, { groupId, userId, newOwnerId: departure.newOwnerId });
  }

  async leave(userId: string, groupId: string): Promise<{ sharingGroups: number }> {
    const departure = await this.ctx.db.transaction(async (tx) => {
      const result = await this.departInTx(tx, groupId, userId);
      if (!result) throw groupNotFound();
      return result;
    });
    this.emitDeparture(groupId, userId, departure);
    return { sharingGroups: await this.ctx.locations.countSharingGroups(userId) };
  }

  async removeMember(actorId: string, groupId: string, targetId: string, ban: boolean): Promise<void> {
    if (actorId === targetId) throw badRequest('cannot_remove_self', 'Use "Leave group" to remove yourself.');
    await this.ctx.db.transaction(async (tx) => {
      await this.requireLockedGroup(tx, groupId);
      const me = await this.requireActiveMembership(tx, groupId, actorId);
      if (!policy.manageSettings(me.role)) throw adminRequired();
      const target = await this.lockTarget(tx, groupId, targetId);
      if (!target) throw memberNotFound();
      if (!policy.removeMember(me.role, target.role)) {
        throw forbidden(
          'not_allowed',
          target.role === 'owner' ? 'The group owner cannot be removed.' : 'Only the owner can remove admins.',
        );
      }
      await tx.query('DELETE FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, targetId]);
      if (ban) {
        await tx.query(
          'INSERT INTO group_bans (group_id, user_id, banned_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
          [groupId, targetId, actorId],
        );
      }
    });
    this.ctx.realtime.removeUserFromGroup(targetId, groupId);
    this.ctx.realtime.toUser(targetId, ServerEvents.groupRemoved, { groupId, banned: ban });
    this.ctx.realtime.toGroup(groupId, ServerEvents.memberRemoved, { groupId, userId: targetId });
  }

  async approve(actorId: string, groupId: string, targetId: string): Promise<MemberDto> {
    const changed = await this.ctx.db.transaction(async (tx) => {
      await this.requireLockedGroup(tx, groupId);
      const me = await this.requireActiveMembership(tx, groupId, actorId);
      if (!policy.approveMembers(me.role)) throw adminRequired();
      const target = await this.lockTarget(tx, groupId, targetId);
      if (!target) throw memberNotFound();
      if (target.status === 'active') return false;
      await tx.query(
        `UPDATE group_members SET status = 'active', joined_at = now(), updated_at = now()
          WHERE group_id = $1 AND user_id = $2`,
        [groupId, targetId],
      );
      return true;
    });
    const member = await this.getMember(groupId, targetId);
    if (!member) throw memberNotFound();
    if (changed) {
      this.ctx.realtime.toGroup(groupId, ServerEvents.memberJoined, { groupId, member });
      this.ctx.realtime.toUser(targetId, ServerEvents.groupApproved, { groupId });
    }
    return member;
  }

  async setRole(actorId: string, groupId: string, targetId: string, role: 'admin' | 'member'): Promise<MemberDto> {
    if (actorId === targetId) {
      throw badRequest('cannot_change_own_role', 'You cannot change your own role. Transfer ownership instead.');
    }
    await this.ctx.db.transaction(async (tx) => {
      await this.requireLockedGroup(tx, groupId);
      const me = await this.requireActiveMembership(tx, groupId, actorId);
      if (!policy.changeRole(me.role)) throw ownerRequired();
      const target = await this.lockTarget(tx, groupId, targetId);
      if (!target) throw memberNotFound();
      if (target.status !== 'active') throw badRequest('member_pending', 'Approve this person before changing their role.');
      await tx.query('UPDATE group_members SET role = $3, updated_at = now() WHERE group_id = $1 AND user_id = $2', [
        groupId,
        targetId,
        role,
      ]);
    });
    const member = await this.emitMemberUpdated(groupId, targetId);
    if (!member) throw memberNotFound();
    return member;
  }

  async transferOwnership(actorId: string, groupId: string, targetId: string): Promise<GroupDto> {
    if (actorId === targetId) throw badRequest('already_owner', 'You already own this group.');
    await this.ctx.db.transaction(async (tx) => {
      await this.requireLockedGroup(tx, groupId);
      const me = await this.requireActiveMembership(tx, groupId, actorId);
      if (!policy.transferOwnership(me.role)) throw ownerRequired();
      const target = await this.lockTarget(tx, groupId, targetId);
      if (!target) throw memberNotFound();
      if (target.status !== 'active') throw badRequest('member_pending', 'Approve this person before transferring ownership.');
      // Demote first: a unique index allows only one owner per group.
      await tx.query(
        `UPDATE group_members SET role = 'admin', updated_at = now() WHERE group_id = $1 AND user_id = $2`,
        [groupId, actorId],
      );
      await tx.query(
        `UPDATE group_members SET role = 'owner', updated_at = now() WHERE group_id = $1 AND user_id = $2`,
        [groupId, targetId],
      );
    });
    await this.emitMemberUpdated(groupId, actorId);
    await this.emitMemberUpdated(groupId, targetId);
    return this.getGroup(actorId, groupId);
  }

  async deleteGroup(actorId: string, groupId: string): Promise<void> {
    const memberIds = await this.ctx.db.transaction(async (tx) => {
      await this.requireLockedGroup(tx, groupId);
      const me = await this.requireActiveMembership(tx, groupId, actorId);
      if (!policy.deleteGroup(me.role)) throw ownerRequired();
      const ids = await this.userIds(tx, groupId);
      await tx.query('DELETE FROM groups WHERE id = $1', [groupId]);
      return ids;
    });
    for (const id of memberIds) {
      if (id !== actorId) this.ctx.realtime.toUser(id, ServerEvents.groupDeleted, { groupId });
    }
    this.ctx.realtime.closeGroup(groupId);
  }

  async setMySharing(userId: string, groupId: string, enabled: boolean): Promise<{ member: MemberDto; sharingGroups: number }> {
    await this.ctx.db.transaction(async (tx) => {
      await this.requireActiveMembership(tx, groupId, userId);
      await tx.query(
        'UPDATE group_members SET sharing_enabled = $3, updated_at = now() WHERE group_id = $1 AND user_id = $2',
        [groupId, userId, enabled],
      );
    });
    const member = await this.emitMemberUpdated(groupId, userId);
    if (!member) throw groupNotFound();
    return { member, sharingGroups: await this.ctx.locations.countSharingGroups(userId) };
  }

  async listBans(actorId: string, groupId: string) {
    const me = await this.requireActiveMembership(this.ctx.db, groupId, actorId);
    if (!policy.viewBans(me.role)) throw adminRequired();
    const { rows } = await this.ctx.db.query<{ user_id: string; display_name: string | null; created_at: Date }>(
      `SELECT b.user_id, u.display_name, b.created_at
         FROM group_bans b JOIN users u ON u.id = b.user_id
        WHERE b.group_id = $1 ORDER BY b.created_at DESC`,
      [groupId],
    );
    return rows.map((r) => ({ userId: r.user_id, displayName: r.display_name, bannedAt: r.created_at.toISOString() }));
  }

  async unban(actorId: string, groupId: string, targetId: string): Promise<void> {
    const me = await this.requireActiveMembership(this.ctx.db, groupId, actorId);
    if (!policy.viewBans(me.role)) throw adminRequired();
    const { rowCount } = await this.ctx.db.query('DELETE FROM group_bans WHERE group_id = $1 AND user_id = $2', [
      groupId,
      targetId,
    ]);
    if (rowCount === 0) throw notFound('ban_not_found', 'That person is not banned from this group.');
  }

  /** Display-name changes etc. – refreshes the member card in every group the user is active in. */
  async broadcastMemberChange(userId: string): Promise<void> {
    const { rows } = await this.ctx.db.query<{ group_id: string }>(
      `SELECT group_id FROM group_members WHERE user_id = $1 AND status = 'active'`,
      [userId],
    );
    for (const { group_id } of rows) await this.emitMemberUpdated(group_id, userId);
  }
}
