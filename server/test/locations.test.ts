import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runCleanup } from '../src/jobs/cleanup.js';
import {
  connectSocket,
  createGroup,
  createTestApp,
  createVerifiedUser,
  joinGroup,
  nextEvent,
  noEvent,
  point,
  type TestApp,
  type TestUser,
} from './helpers.js';

let t: TestApp;
const sockets: Socket[] = [];

beforeAll(async () => {
  t = await createTestApp();
});

afterEach(() => {
  for (const s of sockets.splice(0)) s.close();
});

afterAll(async () => {
  await t?.close();
});

async function pair() {
  const alice = await createVerifiedUser(t, 'Alice');
  const bob = await createVerifiedUser(t, 'Bob');
  const group = await createGroup(t, alice);
  await joinGroup(t, bob, group.joinCode).expect(200);
  return { alice, bob, group };
}

async function socketFor(user: TestUser) {
  const s = await connectSocket(t, user.accessToken);
  sockets.push(s);
  return s;
}

function share(user: TestUser, body: Record<string, unknown>) {
  return t.api().post('/v1/locations').set(user.auth).send(body);
}

describe('location sharing over HTTP', () => {
  it('only stores a position when someone can see it', async () => {
    const loner = await createVerifiedUser(t);
    const res = await share(loner, { points: [point(12.97, 77.59)] }).expect(200);
    expect(res.body).toEqual({ accepted: 0, sharingGroups: 0 });
    const { rowCount } = await t.ctx.db.query('SELECT 1 FROM user_locations WHERE user_id = $1', [loner.id]);
    expect(rowCount).toBe(0);
  });

  it('shows the latest position to group members only', async () => {
    const { alice, bob, group } = await pair();
    const res = await share(alice, { points: [point(12.9, 77.5, Date.now() - 5000), point(12.97, 77.59)], battery: 64 }).expect(200);
    expect(res.body).toEqual({ accepted: 1, sharingGroups: 1 });

    const view = await t.api().get(`/v1/groups/${group.id}`).set(bob.auth).expect(200);
    const a = view.body.members.find((m: { userId: string }) => m.userId === alice.id);
    expect(a.location).toMatchObject({ lat: 12.97, lng: 77.59, battery: 64, mocked: false });

    const stranger = await createVerifiedUser(t);
    await t.api().get(`/v1/groups/${group.id}`).set(stranger.auth).expect(404);
  });

  it('ignores out-of-order points and clamps future timestamps', async () => {
    const { alice, bob, group } = await pair();
    await share(alice, { points: [point(10, 10)] }).expect(200);
    const stale = await share(alice, { points: [point(11, 11, Date.now() - 60_000)] }).expect(200);
    expect(stale.body.accepted).toBe(0);

    await share(alice, { points: [point(12, 12, Date.now() + 3_600_000)] }).expect(200);
    const view = await t.api().get(`/v1/groups/${group.id}`).set(bob.auth).expect(200);
    const loc = view.body.members.find((m: { userId: string }) => m.userId === alice.id).location;
    expect(loc.lat).toBe(12);
    expect(new Date(loc.recordedAt).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('validates coordinates and payload shape', async () => {
    const { alice } = await pair();
    await share(alice, { points: [point(91, 0)] }).expect(400);
    await share(alice, { points: [point(0, 181)] }).expect(400);
    await share(alice, { points: [] }).expect(400);
    await share(alice, { points: [{ lat: 1, lng: 1 }] }).expect(400);
  });

  it('hides the position when sharing is turned off for a group or stopped entirely', async () => {
    const { alice, bob, group } = await pair();
    await share(alice, { points: [point(1, 1)] }).expect(200);

    const off = await t.api().patch(`/v1/groups/${group.id}/me`).set(alice.auth).send({ sharingEnabled: false }).expect(200);
    expect(off.body.sharingGroups).toBe(0);
    let view = await t.api().get(`/v1/groups/${group.id}`).set(bob.auth).expect(200);
    expect(view.body.members.find((m: { userId: string }) => m.userId === alice.id).location).toBeNull();
    expect((await share(alice, { points: [point(2, 2)] }).expect(200)).body.sharingGroups).toBe(0);

    await t.api().patch(`/v1/groups/${group.id}/me`).set(alice.auth).send({ sharingEnabled: true }).expect(200);
    await share(alice, { points: [point(3, 3)] }).expect(200);
    await t.api().delete('/v1/locations').set(alice.auth).expect(204);
    view = await t.api().get(`/v1/groups/${group.id}`).set(bob.auth).expect(200);
    expect(view.body.members.find((m: { userId: string }) => m.userId === alice.id).location).toBeNull();
  });

  it('hides positions in expired groups and cleans up old data', async () => {
    const { alice, bob, group } = await pair();
    await share(alice, { points: [point(5, 5)] }).expect(200);
    await t.ctx.db.query(`UPDATE groups SET expires_at = now() - interval '2 days' WHERE id = $1`, [group.id]);
    const view = await t.api().get(`/v1/groups/${group.id}`).set(bob.auth).expect(200);
    expect(view.body.members.every((m: { location: unknown }) => m.location === null)).toBe(true);
    expect((await share(alice, { points: [point(6, 6)] }).expect(200)).body.sharingGroups).toBe(0);

    const result = await runCleanup(t.ctx);
    expect(result.groups).toBeGreaterThanOrEqual(1);
    await t.api().get(`/v1/groups/${group.id}`).set(bob.auth).expect(404);
  });
});

describe('realtime', () => {
  it('rejects unauthenticated connections', async () => {
    await expect(connectSocket(t)).rejects.toMatchObject({ data: { code: 'unauthorized' } });
    await expect(connectSocket(t, 'garbage')).rejects.toMatchObject({ data: { code: 'invalid_token' } });
  });

  it('streams live positions to subscribed members', async () => {
    const { alice, bob, group } = await pair();
    const bobSocket = await socketFor(bob);
    const sub = await bobSocket.emitWithAck('group:subscribe', { groupId: group.id });
    expect(sub.ok).toBe(true);
    expect(sub.members).toHaveLength(2);

    const event = nextEvent<{ groupId: string; userId: string; location: { lat: number } }>(bobSocket, 'location');
    await share(alice, { points: [point(19.07, 72.87)] }).expect(200);
    expect(await event).toMatchObject({ groupId: group.id, userId: alice.id, location: { lat: 19.07 } });

    // Locations can also be sent over the socket.
    const aliceSocket = await socketFor(alice);
    const viaSocket = nextEvent<{ location: { lat: number } }>(bobSocket, 'location');
    const ack = await aliceSocket.emitWithAck('location:update', { points: [point(19.08, 72.88)] });
    expect(ack).toMatchObject({ ok: true, accepted: 1, sharingGroups: 1 });
    expect((await viaSocket).location.lat).toBe(19.08);
  });

  it('refuses subscriptions to groups the user is not in', async () => {
    const { group } = await pair();
    const stranger = await createVerifiedUser(t);
    const s = await socketFor(stranger);
    const res = await s.emitWithAck('group:subscribe', { groupId: group.id });
    expect(res).toMatchObject({ ok: false, error: { code: 'group_not_found' } });
    const bad = await s.emitWithAck('group:subscribe', { groupId: 'nope' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'validation_error' } });
  });

  it('cuts off removed members immediately', async () => {
    const { alice, bob, group } = await pair();
    const bobSocket = await socketFor(bob);
    await bobSocket.emitWithAck('group:subscribe', { groupId: group.id });

    const removed = nextEvent<{ groupId: string; banned: boolean }>(bobSocket, 'group:removed');
    await t.api().delete(`/v1/groups/${group.id}/members/${bob.id}`).set(alice.auth).expect(204);
    expect(await removed).toEqual({ groupId: group.id, banned: false });

    const silent = noEvent(bobSocket, 'location');
    await share(alice, { points: [point(1, 2)] }).expect(200);
    expect(await silent).toBe(true);
  });

  it('never sends positions into an ended group, even through member events', async () => {
    const { alice, bob, group } = await pair();
    await createGroup(t, alice, { name: 'Still running' }); // keeps Alice's sharing alive elsewhere
    await share(alice, { points: [point(7, 7)] }).expect(200);
    await t.ctx.db.query(`UPDATE groups SET expires_at = now() - interval '1 minute' WHERE id = $1`, [group.id]);

    const bobSocket = await socketFor(bob);
    const sub = await bobSocket.emitWithAck('group:subscribe', { groupId: group.id });
    expect(sub.ok).toBe(true);
    expect(sub.members.every((m: { location: unknown }) => m.location === null)).toBe(true);

    const updated = nextEvent<{ member: { displayName: string; location: unknown } }>(bobSocket, 'member:updated');
    await t.api().patch('/v1/me').set(alice.auth).send({ displayName: 'Alice Renamed' }).expect(200);
    const event = await updated;
    expect(event.member.displayName).toBe('Alice Renamed');
    expect(event.member.location).toBeNull();
  });

  it('notifies members about joins, leaves and setting changes', async () => {
    const { alice, bob, group } = await pair();
    const aliceSocket = await socketFor(alice);
    await aliceSocket.emitWithAck('group:subscribe', { groupId: group.id });

    const carol = await createVerifiedUser(t, 'Carol');
    const joined = nextEvent<{ member: { userId: string; displayName: string } }>(aliceSocket, 'member:joined');
    await joinGroup(t, carol, group.joinCode).expect(200);
    expect((await joined).member).toMatchObject({ userId: carol.id, displayName: 'Carol' });

    const updated = nextEvent<{ group: { locked: boolean } }>(aliceSocket, 'group:updated');
    await t.api().patch(`/v1/groups/${group.id}`).set(alice.auth).send({ locked: true }).expect(200);
    expect((await updated).group.locked).toBe(true);

    const left = nextEvent<{ userId: string }>(aliceSocket, 'member:left');
    await t.api().post(`/v1/groups/${group.id}/leave`).set(bob.auth).expect(200);
    expect((await left).userId).toBe(bob.id);
  });

  it('disconnects sockets when the session is revoked', async () => {
    const user = await createVerifiedUser(t);
    const s = await socketFor(user);
    const disconnected = nextEvent<string>(s, 'disconnect');
    await t.api().post('/v1/auth/sign-out').send({ refreshToken: user.refreshToken }).expect(204);
    expect(await disconnected).toBe('io server disconnect');
    await expect(connectSocket(t, user.accessToken)).rejects.toMatchObject({ data: { code: 'session_revoked' } });
  });
});
