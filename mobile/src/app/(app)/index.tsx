import { Ionicons } from '@expo/vector-icons';
import { Redirect, router, Stack } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Group } from '../../api/types';
import { useUser } from '../../auth/AuthProvider';
import { takePendingJoinCode } from '../../auth/pendingJoin';
import { SharingCard } from '../../components/SharingCard';
import { Badge, Banner, Button, EmptyState, IconButton, Loading, Screen } from '../../components/ui';
import { useNow } from '../../hooks/useNow';
import { useGroups } from '../../state/GroupsProvider';
import { colors, radius, spacing } from '../../theme';
import { remaining } from '../../utils/format';

export default function Home() {
  const user = useUser();
  const { groups, error, refreshing, refresh } = useGroups();
  const now = useNow(60_000);

  // Invite link opened earlier (possibly before signing in).
  useEffect(() => {
    if (!user.displayName) return;
    const code = takePendingJoinCode();
    if (code) router.push({ pathname: '/join-group', params: { code } });
  }, [user.displayName]);

  if (!user.displayName) return <Redirect href="/setup-profile" />;

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => <IconButton icon="person-circle-outline" size={28} color={colors.primary} label="Profile and settings" onPress={() => router.push('/profile')} />,
        }}
      />
      {groups === null && !error ? (
        <Loading />
      ) : (
        <Screen refreshing={refreshing} onRefresh={refresh}>
          {error ? <Banner tone="error" message={error} action="Retry" onAction={refresh} /> : null}
          <SharingCard />
          {groups === null ? null : groups.length === 0 ? (
            <EmptyState icon="people-outline" title="No groups yet" message="Create a group for your trip or convoy, or join one with the code a friend shared with you." />
          ) : (
            groups.map((g) => <GroupRow key={g.id} group={g} now={now} />)
          )}
          <View style={styles.actions}>
            <Button title="Create group" icon="add-circle-outline" onPress={() => router.push('/create-group')} style={{ flex: 1 }} />
            <Button title="Join with code" icon="key-outline" variant="secondary" onPress={() => router.push('/join-group')} style={{ flex: 1 }} />
          </View>
        </Screen>
      )}
    </>
  );
}

function GroupRow({ group, now }: { group: Group; now: number }) {
  const pending = group.myStatus === 'pending';
  const subtitle = pending
    ? 'Waiting for an admin to approve you'
    : [
        `${group.memberCount} member${group.memberCount === 1 ? '' : 's'}`,
        group.isExpired ? 'ended' : group.expiresAt ? remaining(group.expiresAt, now) : null,
        group.mySharingEnabled ? null : 'not sharing with this group',
      ]
        .filter(Boolean)
        .join(' · ');

  return (
    <Pressable
      accessibilityRole="button"
      disabled={pending}
      onPress={() => router.push({ pathname: '/group/[id]', params: { id: group.id } })}
      style={({ pressed }) => [styles.group, { opacity: pressed ? 0.7 : pending ? 0.75 : 1 }]}
    >
      <View style={styles.groupIcon}>
        <Ionicons name={pending ? 'hourglass-outline' : 'map'} size={22} color={colors.primary} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.groupName} numberOfLines={1}>
          {group.name}
        </Text>
        <Text style={styles.groupMeta}>{subtitle}</Text>
        <View style={{ flexDirection: 'row', gap: spacing.xs }}>
          {group.myRole !== 'member' ? <Badge label={group.myRole === 'owner' ? 'Owner' : 'Admin'} tone="primary" /> : null}
          {pending ? <Badge label="Pending" tone="warning" /> : null}
          {group.pendingCount > 0 ? <Badge label={`${group.pendingCount} to approve`} tone="warning" /> : null}
          {group.locked ? <Badge label="Locked" /> : null}
          {group.isExpired ? <Badge label="Ended" tone="danger" /> : null}
        </View>
      </View>
      {pending ? null : <Ionicons name="chevron-forward" size={20} color={colors.subtle} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.sm },
  group: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  groupIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  groupName: { fontSize: 17, fontWeight: '700', color: colors.text },
  groupMeta: { fontSize: 13, color: colors.muted },
});
