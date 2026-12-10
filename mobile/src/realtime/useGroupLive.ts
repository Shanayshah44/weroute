import { useCallback, useEffect, useRef, useState } from 'react';
import { groupsApi } from '../api/endpoints';
import type { Group, GroupDetail, Member, MemberLocation } from '../api/types';
import { errorMessage, isApiError } from '../utils/errors';
import { realtime } from './client';

export type GroupEnded = 'removed' | 'banned' | 'deleted' | 'pending';

interface LiveState {
  group: Group | null;
  members: Member[];
  loading: boolean;
  error: string | null;
  ended: GroupEnded | null;
}

/** Live view of one group: initial load over HTTP, then realtime events; polls while the socket is down. */
export function useGroupLive(groupId: string, myUserId: string) {
  const [state, setState] = useState<LiveState>({ group: null, members: [], loading: true, error: null, ended: null });
  const [connected, setConnected] = useState(realtime.connected);
  const alive = useRef(true);

  const applySnapshot = useCallback((detail: GroupDetail) => {
    if (!alive.current) return;
    setState((s) => ({ ...s, group: detail.group, members: detail.members, loading: false, error: null }));
  }, []);

  const end = useCallback((ended: GroupEnded) => {
    if (alive.current) setState((s) => ({ ...s, ended, loading: false }));
  }, []);

  const load = useCallback(async () => {
    try {
      applySnapshot(await groupsApi.get(groupId));
    } catch (err) {
      if (isApiError(err, 'group_not_found')) end('removed');
      else if (isApiError(err, 'membership_pending')) end('pending');
      else if (alive.current) setState((s) => ({ ...s, loading: false, error: errorMessage(err) }));
    }
  }, [groupId, applySnapshot, end]);

  useEffect(() => {
    alive.current = true;
    const mine = (p: { groupId?: string }) => p.groupId === groupId;
    const updateMember = (userId: string, fn: (m: Member) => Member) =>
      setState((s) => ({ ...s, members: s.members.map((m) => (m.userId === userId ? fn(m) : m)) }));
    const upsertMember = (member: Member) =>
      setState((s) => {
        const exists = s.members.some((m) => m.userId === member.userId);
        return { ...s, members: exists ? s.members.map((m) => (m.userId === member.userId ? member : m)) : [...s.members, member] };
      });
    const removeMember = (userId: string) => setState((s) => ({ ...s, members: s.members.filter((m) => m.userId !== userId) }));

    const offs = [
      realtime.onConnectionChange(setConnected),
      realtime.on('snapshot', (p: GroupDetail & { groupId: string }) => mine(p) && applySnapshot(p)),
      realtime.on('subscribe_error', (p: { groupId: string; error?: { code: string; message: string } }) => {
        if (!mine(p)) return;
        if (p.error?.code === 'group_not_found') end('removed');
        else if (p.error?.code === 'membership_pending') end('pending');
      }),
      realtime.on('location', (p: { groupId: string; userId: string; location: MemberLocation }) => {
        if (mine(p)) updateMember(p.userId, (m) => ({ ...m, location: p.location }));
      }),
      realtime.on('location:removed', (p: { groupId: string; userId: string }) => {
        if (mine(p)) updateMember(p.userId, (m) => ({ ...m, location: null }));
      }),
      realtime.on('member:joined', (p: { groupId: string; member: Member }) => mine(p) && upsertMember(p.member)),
      realtime.on('member:pending', (p: { groupId: string; member: Member }) => mine(p) && upsertMember(p.member)),
      realtime.on('member:updated', (p: { groupId: string; member: Member }) => {
        if (!mine(p)) return;
        upsertMember(p.member);
        // My own role/sharing changed (e.g. promoted, or ownership transferred): refresh my permissions.
        if (p.member.userId === myUserId) void load();
      }),
      realtime.on('member:left', (p: { groupId: string; userId: string; newOwnerId: string | null }) => {
        if (!mine(p)) return;
        removeMember(p.userId);
        if (p.newOwnerId) void load();
      }),
      realtime.on('member:removed', (p: { groupId: string; userId: string }) => mine(p) && removeMember(p.userId)),
      realtime.on('group:updated', (p: { groupId: string; group: Partial<Group> }) => {
        if (mine(p)) setState((s) => (s.group ? { ...s, group: { ...s.group, ...p.group } } : s));
      }),
      realtime.on('group:deleted', (p: { groupId: string }) => mine(p) && end('deleted')),
      realtime.on('group:removed', (p: { groupId: string; banned: boolean }) => mine(p) && end(p.banned ? 'banned' : 'removed')),
    ];

    void load();
    const unsubscribe = realtime.subscribe(groupId);
    return () => {
      alive.current = false;
      offs.forEach((off) => off());
      unsubscribe();
    };
  }, [groupId, myUserId, load, applySnapshot, end]);

  // Without a live connection, keep the map reasonably fresh by polling.
  useEffect(() => {
    if (connected || state.ended) return;
    const timer = setInterval(() => void load(), 20_000);
    return () => clearInterval(timer);
  }, [connected, state.ended, load]);

  return { ...state, connected, reload: load };
}
