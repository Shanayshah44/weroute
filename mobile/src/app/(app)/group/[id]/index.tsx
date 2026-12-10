import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { groupsApi } from '../../../../api/endpoints';
import type { Member } from '../../../../api/types';
import { useUser } from '../../../../auth/AuthProvider';
import { Avatar } from '../../../../components/Avatar';
import { GroupMapView } from '../../../../components/map/GroupMapView';
import type { GroupMapHandle, MapPoint } from '../../../../components/map/types';
import { useStartSharing } from '../../../../components/SharingCard';
import { Badge, Banner, IconButton, Loading } from '../../../../components/ui';
import { useNow } from '../../../../hooks/useNow';
import { useGroupLive, type GroupEnded } from '../../../../realtime/useGroupLive';
import { useGroups } from '../../../../state/GroupsProvider';
import { useSharing } from '../../../../state/SharingProvider';
import { colors, radius, spacing } from '../../../../theme';
import { usesImperialUnits } from '../../../../utils/device';
import { errorMessage } from '../../../../utils/errors';
import { shareInvite } from '../../../../utils/invite';
import { distanceMeters, formatDistance, formatJoinCode, formatSpeed, freshness, timeAgo } from '../../../../utils/format';

const ENDED_MESSAGES: Record<GroupEnded, [string, string]> = {
  removed: ['No longer a member', 'You are not a member of this group any more.'],
  banned: ['Removed from group', 'An admin removed you from this group.'],
  deleted: ['Group deleted', 'This group was deleted by its owner.'],
  pending: ['Waiting for approval', 'An admin of this group still needs to approve you.'],
};

export default function GroupMap() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useUser();
  const live = useGroupLive(id, user.id);
  const { upsert, removeLocal, refresh: refreshGroups } = useGroups();
  const sharing = useSharing();
  const startSharing = useStartSharing();
  const insets = useSafeAreaInsets();
  const now = useNow(15_000);
  const imperial = usesImperialUnits();
  const mapRef = useRef<GroupMapHandle>(null);
  const fitted = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [myPosition, setMyPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [panelHeight, setPanelHeight] = useState(260);

  const { group, members, ended, connected } = live;
  const showsUserLocation = sharing.permission?.state === 'granted';
  const activeMembers = useMemo(() => members.filter((m) => m.status === 'active'), [members]);
  // My own position is the native blue dot; only show my server marker when that dot isn't available.
  const markers = useMemo(
    () => activeMembers.filter((m) => m.location && (m.userId !== user.id || !showsUserLocation)),
    [activeMembers, user.id, showsUserLocation],
  );
  const selected = activeMembers.find((m) => m.userId === selectedId) ?? null;

  useEffect(() => {
    if (!ended) return;
    if (ended !== 'pending') removeLocal(id);
    else void refreshGroups();
    const [title, message] = ENDED_MESSAGES[ended];
    Alert.alert(title, message, [{ text: 'OK', onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }]);
  }, [ended, id, removeLocal, refreshGroups]);

  useEffect(() => {
    if (group) upsert(group);
  }, [group, upsert]);

  const fitAll = useCallback(
    (animated = true) => {
      const points: MapPoint[] = markers.map((m) => ({ lat: m.location!.lat, lng: m.location!.lng }));
      if (myPosition) points.push(myPosition);
      mapRef.current?.fit(points, { top: 140, right: 70, bottom: panelHeight + 60, left: 70 }, animated);
    },
    [markers, myPosition, panelHeight],
  );

  // Frame everyone once the first positions arrive. Marked done only when it actually ran, so a re-render
  // that cancels the timer simply reschedules it.
  useEffect(() => {
    if (fitted.current || (markers.length === 0 && !myPosition)) return;
    const timer = setTimeout(() => {
      fitted.current = true;
      fitAll(false);
    }, 400);
    return () => clearTimeout(timer);
  }, [markers.length, myPosition, fitAll]);

  const focus = (member: Member) => {
    setSelectedId(member.userId);
    const loc = member.userId === user.id && showsUserLocation && myPosition ? myPosition : member.location;
    if (loc) mapRef.current?.focus({ lat: loc.lat, lng: loc.lng });
  };

  const enableSharingForGroup = async () => {
    try {
      const res = await groupsApi.setMySharing(id, true);
      await live.reload();
      await refreshGroups();
      if (sharing.mode === 'off') await startSharing({ sharingGroupsKnown: res.sharingGroups > 0 });
    } catch (err) {
      Alert.alert('Could not update sharing', errorMessage(err));
    }
  };

  if (!group) {
    return live.error ? (
      <View style={styles.center}>
        <Banner tone="error" message={live.error} action="Retry" onAction={live.reload} />
      </View>
    ) : (
      <Loading />
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: group.name,
          headerRight: () => (
            <IconButton icon="settings-outline" color={colors.primary} label="Group settings" onPress={() => router.push({ pathname: '/group/[id]/settings', params: { id } })} />
          ),
        }}
      />
      <GroupMapView
        ref={mapRef}
        markers={markers}
        now={now}
        selectedId={selectedId}
        onMarkerPress={focus}
        onMapPress={() => setSelectedId(null)}
        showsUserLocation={showsUserLocation}
        onUserLocation={setMyPosition}
        bottomInset={panelHeight}
        accuracyCircle={
          selected?.location?.accuracy && selected.location.accuracy > 25
            ? { center: { lat: selected.location.lat, lng: selected.location.lng }, radius: selected.location.accuracy }
            : null
        }
      />

      <View style={[styles.topOverlay, { top: spacing.sm }]} pointerEvents="box-none">
        {!connected ? <Banner tone="warning" message="Reconnecting… positions refresh every 20 seconds until the live connection is back." /> : null}
        {group.isExpired ? <Banner tone="info" title="This group has ended" message="Locations are no longer shared here." /> : null}
        {!group.isExpired && !group.mySharingEnabled ? (
          <Banner tone="info" message="You're hidden from this group." action="Share" onAction={enableSharingForGroup} />
        ) : null}
        {!group.isExpired && group.mySharingEnabled && sharing.mode === 'off' ? (
          <Banner tone="warning" message="You're not sharing your location." action="Start" onAction={() => void startSharing()} />
        ) : null}
        {group.memberCount === 1 && group.joinCode ? (
          <Banner tone="info" title={`Invite people – code ${formatJoinCode(group.joinCode)}`} message="Anyone with this code can join and see the map." action="Share" onAction={() => void shareInvite(group)} />
        ) : null}
      </View>

      <View style={[styles.fabs, { bottom: panelHeight + spacing.md }]}>
        <Fab icon="scan-outline" label="Show everyone" onPress={() => fitAll()} />
        {group.joinCode ? <Fab icon="person-add-outline" label="Invite" onPress={() => void shareInvite(group)} /> : null}
      </View>

      <View style={[styles.panel, { paddingBottom: insets.bottom + spacing.sm }]} onLayout={(e) => setPanelHeight(e.nativeEvent.layout.height)}>
        <View style={styles.handle} />
        <Text style={styles.panelTitle}>
          {activeMembers.length} member{activeMembers.length === 1 ? '' : 's'} · {activeMembers.filter((m) => m.location).length} on the map
        </Text>
        <ScrollView style={{ maxHeight: 230 }} contentContainerStyle={{ paddingBottom: spacing.sm }}>
          {activeMembers.map((m) => (
            <MemberRow
              key={m.userId}
              member={m}
              isMe={m.userId === user.id}
              me={myPosition}
              now={now}
              imperial={imperial}
              selected={m.userId === selectedId}
              onPress={() => focus(m)}
            />
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

function MemberRow({
  member,
  isMe,
  me,
  now,
  imperial,
  selected,
  onPress,
}: {
  member: Member;
  isMe: boolean;
  me: { lat: number; lng: number } | null;
  now: number;
  imperial: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  const loc = member.location;
  let status: string;
  if (!member.sharingEnabled) status = 'Not sharing with this group';
  else if (!loc) status = isMe ? 'Not sharing right now' : 'No location yet';
  else {
    const parts = [
      !isMe && me ? `${formatDistance(distanceMeters(me, loc), imperial)} away` : null,
      timeAgo(loc.recordedAt, now),
      formatSpeed(loc.speed, imperial),
      loc.battery !== null ? `🔋 ${loc.battery}%` : null,
    ];
    status = parts.filter(Boolean).join(' · ');
  }
  const fresh = loc ? freshness(loc.recordedAt, now) : 'old';
  return (
    <Pressable onPress={onPress} disabled={!loc} accessibilityRole="button" style={[styles.memberRow, selected ? { backgroundColor: colors.primarySoft } : null]}>
      <Avatar id={member.userId} name={member.displayName} size={38} dimmed={!loc || fresh === 'old'} />
      <View style={{ flex: 1, marginLeft: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
          <Text style={styles.memberName} numberOfLines={1}>
            {member.displayName ?? 'Unnamed'}
            {isMe ? ' (you)' : ''}
          </Text>
          {member.role !== 'member' ? <Badge label={member.role === 'owner' ? 'Owner' : 'Admin'} tone="primary" /> : null}
          {loc?.mocked ? <Badge label="Simulated GPS" tone="warning" /> : null}
        </View>
        <Text style={[styles.memberStatus, fresh === 'old' && loc ? { color: colors.warning } : null]} numberOfLines={1}>
          {status}
        </Text>
      </View>
      {loc ? <Ionicons name="locate-outline" size={20} color={colors.subtle} /> : null}
    </Pressable>
  );
}

function Fab({ icon, label, onPress }: { icon: 'scan-outline' | 'person-add-outline'; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.fab, { opacity: pressed ? 0.8 : 1 }]}>
      <Ionicons name={icon} size={22} color={colors.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.background },
  topOverlay: { position: 'absolute', left: spacing.md, right: spacing.md, gap: spacing.sm },
  fabs: { position: 'absolute', right: spacing.md, gap: spacing.sm },
  fab: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: -2 },
    elevation: 10,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: spacing.sm },
  panelTitle: { fontSize: 13, fontWeight: '700', color: colors.muted, marginBottom: spacing.xs },
  memberRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.sm, paddingHorizontal: spacing.xs, borderRadius: radius.md },
  memberName: { fontSize: 16, fontWeight: '600', color: colors.text, flexShrink: 1 },
  memberStatus: { fontSize: 13, color: colors.muted, marginTop: 2 },
});
