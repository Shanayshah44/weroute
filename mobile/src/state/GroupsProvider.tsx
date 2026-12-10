import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { groupsApi } from '../api/endpoints';
import type { Group } from '../api/types';
import { realtime } from '../realtime/client';
import { errorMessage } from '../utils/errors';

interface GroupsContextValue {
  /** null until the list was loaded successfully once (a failed load keeps the last known list). */
  groups: Group[] | null;
  error: string | null;
  refreshing: boolean;
  refresh(): Promise<void>;
  upsert(group: Group): void;
  removeLocal(groupId: string): void;
  /** At least one group can currently see my location. */
  hasSharingGroups: boolean;
}

const GroupsContext = createContext<GroupsContextValue | null>(null);

export function GroupsProvider({ children }: PropsWithChildren) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const inflight = useRef<Promise<void> | null>(null);

  const refresh = useCallback(() => {
    inflight.current ??= (async () => {
      setRefreshing(true);
      try {
        const res = await groupsApi.list();
        setGroups(res.groups);
        setError(null);
      } catch (err) {
        // Keep the last known list. Treating "couldn't load" as "no groups" would stop location sharing
        // whenever the app starts without a connection.
        setError(errorMessage(err));
      } finally {
        setRefreshing(false);
        inflight.current = null;
      }
    })();
    return inflight.current;
  }, []);

  const upsert = useCallback((group: Group) => {
    setGroups((list) => {
      const current = list ?? [];
      return current.some((g) => g.id === group.id) ? current.map((g) => (g.id === group.id ? group : g)) : [group, ...current];
    });
  }, []);

  const removeLocal = useCallback((groupId: string) => {
    setGroups((list) => (list ? list.filter((g) => g.id !== groupId) : list));
  }, []);

  useEffect(() => {
    void refresh();
    const offs = [
      realtime.on('group:deleted', (p: { groupId: string }) => removeLocal(p.groupId)),
      realtime.on('group:removed', (p: { groupId: string }) => removeLocal(p.groupId)),
      realtime.on('group:approved', () => void refresh()),
      realtime.on('member:pending', () => void refresh()),
      realtime.on('group:updated', (p: { groupId: string; group: Partial<Group> }) =>
        setGroups((list) => list?.map((g) => (g.id === p.groupId ? { ...g, ...p.group } : g)) ?? list),
      ),
    ];
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh();
    });
    return () => {
      offs.forEach((off) => off());
      sub.remove();
    };
  }, [refresh, removeLocal]);

  const hasSharingGroups = useMemo(
    () => (groups ?? []).some((g) => g.myStatus === 'active' && g.mySharingEnabled && !g.isExpired),
    [groups],
  );

  const value = useMemo(
    () => ({ groups, error, refreshing, refresh, upsert, removeLocal, hasSharingGroups }),
    [groups, error, refreshing, refresh, upsert, removeLocal, hasSharingGroups],
  );
  return <GroupsContext value={value}>{children}</GroupsContext>;
}

export function useGroups(): GroupsContextValue {
  const ctx = use(GroupsContext);
  if (!ctx) throw new Error('useGroups must be used inside <GroupsProvider>');
  return ctx;
}
