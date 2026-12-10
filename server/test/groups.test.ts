import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeJoinCode } from '../src/lib/joinCode.js';
import { createGroup, createTestApp, createVerifiedUser, joinGroup, type TestApp, type TestUser } from './helpers.js';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp({ MAX_MEMBERS_PER_GROUP: '5', MAX_GROUPS_PER_USER: '4' });
});

afterAll(async () => {
  await t?.close();
});

async function groupWith(n: number) {
  const owner = await createVerifiedUser(t, 'Owner');
  const group = await createGroup(t, owner);
  const members: TestUser[] = [];
  for (let i = 0; i < n; i++) {
    const m = await createVerifiedUser(t, `Member ${i + 1}`);
    await joinGroup(t, m, group.joinCode).expect(200);
    members.push(m);
  }
  return { owner, group, members };
}

describe('join codes', () => {
  it('normalizes what people actually type', () => {
    expect(normalizeJoinCode('abcd-efgh')).toBe('ABCDEFGH');
    expect(normalizeJoinCode(' AB CD 2345 ')).toBe('ABCD2345');
    expect(normalizeJoinCode('O0IL-1234')).toBe('0011' + '1234');
    expect(normalizeJoinCode('ABCU2345')).toBeNull(); // U is not in the alphabet
    expect(normalizeJoinCode('ABC')).toBeNull();
  });

  it('creates a group and lets others join with a loosely formatted code', async () => {
    const owner = await createVerifiedUser(t, 'Owner');
    const group = await createGroup(t, owner, { name: '  Goa convoy  ' });
    expect(group).toMatchObject({ name: 'Goa convoy', myRole: 'owner', memberCount: 1 });
    expect(group.joinCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);

    const friend = await createVerifiedUser(t, 'Friend');
    const typed = `${group.joinCode.slice(0, 4).toLowerCase()} - ${group.joinCode.slice(4)}`;
    const joined = await joinGroup(t, friend, typed).expect(200);
    expect(joined.body).toMatchObject({ status: 'active', alreadyMember: false, group: { memberCount: 2, myRole: 'member' } });

    const again = await joinGroup(t, friend, group.joinCode).expect(200);
    expect(again.body.alreadyMember).toBe(true);

    const list = await t.api().get('/v1/groups').set(friend.auth).expect(200);
    expect(list.body.groups.map((g: { id: string }) => g.id)).toContain(group.id);
  });

  it('rejects malformed and unknown codes', async () => {
    const user = await createVerifiedUser(t);
    expect((await joinGroup(t, user, '12').expect(400)).body.error.code).toBe('invalid_code_format');
    expect((await joinGroup(t, user, 'ZZZZ-ZZZZ').expect(404)).body.error.code).toBe('invalid_join_code');
  });

  it('invalidates the old code when it is rotated', async () => {
    const { owner, group } = await groupWith(0);
    const rotated = await t.api().post(`/v1/groups/${group.id}/code`).set(owner.auth).expect(200);
    expect(rotated.body.group.joinCode).not.toBe(group.joinCode);
    const late = await createVerifiedUser(t);
    await joinGroup(t, late, group.joinCode).expect(404);
    await joinGroup(t, late, rotated.body.group.joinCode).expect(200);
  });
});

describe('authorization', () => {
  it('hides groups from non-members', async () => {
    const { group } = await groupWith(0);
    const stranger = await createVerifiedUser(t);
    await t.api().get(`/v1/groups/${group.id}`).set(stranger.auth).expect(404);
    await t.api().patch(`/v1/groups/${group.id}`).set(stranger.auth).send({ locked: true }).expect(404);
    await t.api().get('/v1/groups/not-a-uuid').set(stranger.auth).expect(400);
  });

  it('enforces the owner / admin / member permission matrix', async () => {
    const { owner, group, members } = await groupWith(3);
    const [admin, m1, m2] = members as [TestUser, TestUser, TestUser];
    const base = `/v1/groups/${group.id}`;

    // Members can't manage anything.
    await t.api().post(`${base}/code`).set(m1.auth).expect(403);
    await t.api().patch(base).set(m1.auth).send({ locked: true }).expect(403);
    await t.api().delete(`${base}/members/${m2.id}`).set(m1.auth).expect(403);
    await t.api().patch(`${base}/members/${m2.id}`).set(m1.auth).send({ role: 'admin' }).expect(403);

    // Only the owner can promote.
    await t.api().patch(`${base}/members/${admin.id}`).set(owner.auth).send({ role: 'admin' }).expect(200);
    await t.api().patch(`${base}/members/${m1.id}`).set(admin.auth).send({ role: 'admin' }).expect(403);

    // Admins manage settings and members, but not the owner or other admins.
    await t.api().post(`${base}/code`).set(admin.auth).expect(200);
    await t.api().patch(base).set(admin.auth).send({ name: 'Renamed' }).expect(200);
    const kickOwner = await t.api().delete(`${base}/members/${owner.id}`).set(admin.auth).expect(403);
    expect(kickOwner.body.error.message).toMatch(/owner cannot be removed/);
    await t.api().patch(`${base}/members/${m1.id}`).set(owner.auth).send({ role: 'admin' }).expect(200);
    await t.api().delete(`${base}/members/${m1.id}`).set(admin.auth).expect(403);
    await t.api().delete(`${base}/members/${m2.id}`).set(admin.auth).expect(204);
    await t.api().get(base).set(m2.auth).expect(404);

    // Owner-only actions.
    await t.api().delete(base).set(admin.auth).expect(403);
    await t.api().post(`${base}/transfer`).set(admin.auth).send({ userId: m1.id }).expect(403);
    await t.api().delete(`${base}/members/${owner.id}`).set(owner.auth).expect(400);
  });

  it('transfers ownership and hands it over automatically when the owner leaves', async () => {
    const { owner, group, members } = await groupWith(2);
    const [a, b] = members as [TestUser, TestUser];
    const base = `/v1/groups/${group.id}`;

    const transferred = await t.api().post(`${base}/transfer`).set(owner.auth).send({ userId: b.id }).expect(200);
    expect(transferred.body.group.myRole).toBe('admin');

    // b (owner) leaves: the longest-serving admin (the old owner) takes over.
    await t.api().post(`${base}/leave`).set(b.auth).expect(200);
    const afterLeave = await t.api().get(base).set(owner.auth).expect(200);
    expect(afterLeave.body.group.myRole).toBe('owner');

    await t.api().post(`${base}/leave`).set(a.auth).expect(200);
    await t.api().post(`${base}/leave`).set(owner.auth).expect(200);
    // The last member left, so the group is gone (and its code with it).
    const late = await createVerifiedUser(t);
    await joinGroup(t, late, transferred.body.group.joinCode).expect(404);
  });

  it('deletes a group for everyone', async () => {
    const { owner, group, members } = await groupWith(1);
    await t.api().delete(`/v1/groups/${group.id}`).set(owner.auth).expect(204);
    await t.api().get(`/v1/groups/${group.id}`).set(members[0]!.auth).expect(404);
  });
});

describe('membership controls', () => {
  it('requires admin approval when enabled', async () => {
    const owner = await createVerifiedUser(t, 'Owner');
    const group = await createGroup(t, owner, { requireApproval: true });
    const asker = await createVerifiedUser(t, 'Asker');

    const joined = await joinGroup(t, asker, group.joinCode).expect(200);
    expect(joined.body).toMatchObject({ status: 'pending', group: { myStatus: 'pending', joinCode: null } });
    const pending = await t.api().get(`/v1/groups/${group.id}`).set(asker.auth).expect(403);
    expect(pending.body.error.code).toBe('membership_pending');

    const ownerView = await t.api().get(`/v1/groups/${group.id}`).set(owner.auth).expect(200);
    expect(ownerView.body.group.pendingCount).toBe(1);
    expect(ownerView.body.members.find((m: { userId: string }) => m.userId === asker.id).status).toBe('pending');

    await t.api().post(`/v1/groups/${group.id}/members/${asker.id}/approve`).set(owner.auth).expect(200);
    const approved = await t.api().get(`/v1/groups/${group.id}`).set(asker.auth).expect(200);
    expect(approved.body.group.myStatus).toBe('active');
  });

  it('blocks joins while locked and after a ban', async () => {
    const { owner, group, members } = await groupWith(1);
    const base = `/v1/groups/${group.id}`;
    await t.api().patch(base).set(owner.auth).send({ locked: true }).expect(200);
    const newcomer = await createVerifiedUser(t);
    expect((await joinGroup(t, newcomer, group.joinCode).expect(403)).body.error.code).toBe('group_locked');
    await t.api().patch(base).set(owner.auth).send({ locked: false }).expect(200);
    await joinGroup(t, newcomer, group.joinCode).expect(200);

    const troll = members[0]!;
    await t.api().delete(`${base}/members/${troll.id}?ban=true`).set(owner.auth).expect(204);
    expect((await joinGroup(t, troll, group.joinCode).expect(403)).body.error.code).toBe('banned');
    const bans = await t.api().get(`${base}/bans`).set(owner.auth).expect(200);
    expect(bans.body.bans[0].userId).toBe(troll.id);
    await t.api().delete(`${base}/bans/${troll.id}`).set(owner.auth).expect(204);
    await joinGroup(t, troll, group.joinCode).expect(200);
  });

  it('enforces group size and per-user group limits', async () => {
    const { group } = await groupWith(4); // owner + 4 = 5 = MAX_MEMBERS_PER_GROUP
    const sixth = await createVerifiedUser(t);
    expect((await joinGroup(t, sixth, group.joinCode).expect(409)).body.error.code).toBe('group_full');

    const busy = await createVerifiedUser(t);
    for (let i = 0; i < 4; i++) await createGroup(t, busy, { name: `G${i}` });
    const tooMany = await t.api().post('/v1/groups').set(busy.auth).send({ name: 'One more' }).expect(409);
    expect(tooMany.body.error.code).toBe('too_many_groups');
  });

  it('validates settings changes', async () => {
    const { owner, group } = await groupWith(2);
    const base = `/v1/groups/${group.id}`;
    await t.api().patch(base).set(owner.auth).send({ maxMembers: 2 }).expect(400);
    await t.api().patch(base).set(owner.auth).send({ maxMembers: 50 }).expect(400);
    await t.api().patch(base).set(owner.auth).send({ unknownField: true }).expect(400);
    const ok = await t.api().patch(base).set(owner.auth).send({ maxMembers: 4, expiresInHours: 8 }).expect(200);
    expect(ok.body.group.maxMembers).toBe(4);
    expect(new Date(ok.body.group.expiresAt).getTime()).toBeGreaterThan(Date.now() + 7 * 3_600_000);
  });

  it('stops joins once a group has expired', async () => {
    const { owner, group } = await groupWith(0);
    await t.ctx.db.query(`UPDATE groups SET expires_at = now() - interval '1 minute' WHERE id = $1`, [group.id]);
    const late = await createVerifiedUser(t);
    expect((await joinGroup(t, late, group.joinCode).expect(410)).body.error.code).toBe('group_expired');
    const detail = await t.api().get(`/v1/groups/${group.id}`).set(owner.auth).expect(200);
    expect(detail.body.group.isExpired).toBe(true);
  });
});

describe('account deletion', () => {
  it('hands owned groups to the next member', async () => {
    const { owner, group, members } = await groupWith(1);
    await t.api().delete('/v1/me').set(owner.auth).send({ confirm: 'DELETE' }).expect(204);
    const view = await t.api().get(`/v1/groups/${group.id}`).set(members[0]!.auth).expect(200);
    expect(view.body.group.myRole).toBe('owner');
    expect(view.body.members).toHaveLength(1);
  });
});
