import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Switch, Text, View } from 'react-native';
import { groupsApi, type GroupSettingsPatch } from '../../../../api/endpoints';
import type { Ban, Member } from '../../../../api/types';
import { useUser } from '../../../../auth/AuthProvider';
import { ActionSheet, type SheetAction } from '../../../../components/ActionSheet';
import { Avatar } from '../../../../components/Avatar';
import { useStartSharing } from '../../../../components/SharingCard';
import { Badge, Banner, Button, Card, Chips, Divider, Loading, Row, Screen, SectionTitle, TextField } from '../../../../components/ui';
import { useGroupLive } from '../../../../realtime/useGroupLive';
import { useGroups } from '../../../../state/GroupsProvider';
import { useSharing } from '../../../../state/SharingProvider';
import { colors, font, spacing } from '../../../../theme';
import { errorMessage } from '../../../../utils/errors';
import { formatJoinCode, remaining } from '../../../../utils/format';
import { shareInvite } from '../../../../utils/invite';

const DURATIONS: { label: string; value: number | null }[] = [
  { label: 'No end', value: null },
  { label: '2 h', value: 2 },
  { label: '8 h', value: 8 },
  { label: '1 day', value: 24 },
  { label: '3 days', value: 72 },
  { label: '1 week', value: 168 },
];

export default function GroupSettings() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useUser();
  const live = useGroupLive(id, user.id);
  const { upsert, removeLocal, refresh: refreshGroups } = useGroups();
  const sharing = useSharing();
  const startSharing = useStartSharing();
  const [busy, setBusy] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [bans, setBans] = useState<Ban[]>([]);
  const [bansVersion, setBansVersion] = useState(0);
  const [sheet, setSheet] = useState<{ title: string; actions: SheetAction[] } | null>(null);

  const { group, members, ended } = live;
  const isOwner = group?.myRole === 'owner';
  const isAdmin = isOwner || group?.myRole === 'admin';
  const name = nameDraft ?? group?.name ?? '';
  const reloadBans = useCallback(() => setBansVersion((v) => v + 1), []);

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    groupsApi
      .bans(id)
      .then((res) => !cancelled && setBans(res.bans))
      .catch(() => undefined); // not critical for the screen
    return () => {
      cancelled = true;
    };
  }, [id, isAdmin, bansVersion]);

  useEffect(() => {
    if (ended) router.dismissTo('/');
  }, [ended]);

  /** Runs an action with a spinner key and shows server errors (e.g. permission changes made elsewhere). */
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
      await live.reload();
    } catch (err) {
      Alert.alert('Something went wrong', errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const update = (key: string, patch: GroupSettingsPatch) =>
    run(key, async () => {
      upsert((await groupsApi.update(id, patch)).group);
    });

  if (!group) return <Loading />;

  const pending = members.filter((m) => m.status === 'pending');
  const active = members.filter((m) => m.status === 'active');

  const memberActions = (m: Member): SheetAction[] => {
    if (m.userId === user.id) return [];
    const actions: SheetAction[] = [];
    if (isOwner) {
      if (m.role === 'member') actions.push({ label: 'Make admin', onPress: () => void run('role', async () => void (await groupsApi.setRole(id, m.userId, 'admin'))) });
      if (m.role === 'admin') actions.push({ label: 'Remove admin rights', onPress: () => void run('role', async () => void (await groupsApi.setRole(id, m.userId, 'member'))) });
      actions.push({
        label: 'Make owner',
        onPress: () =>
          Alert.alert('Transfer ownership?', `${m.displayName ?? 'This member'} becomes the owner. You stay in the group as an admin.`, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Transfer', onPress: () => void run('transfer', async () => void upsert((await groupsApi.transfer(id, m.userId)).group)) },
          ]),
      });
    }
    const canRemove = isOwner ? m.role !== 'owner' : isAdmin && m.role === 'member';
    if (canRemove) {
      actions.push({ label: 'Remove from group', destructive: true, onPress: () => void run('remove', () => groupsApi.removeMember(id, m.userId)) });
      actions.push({
        label: 'Remove and ban',
        destructive: true,
        onPress: () =>
          Alert.alert('Ban this person?', 'They are removed now and cannot rejoin with the code until you unban them.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Remove and ban', style: 'destructive', onPress: () => void run('ban', async () => { await groupsApi.removeMember(id, m.userId, true); reloadBans(); }) },
          ]),
      });
    }
    return actions;
  };

  const toggleMySharing = (value: boolean) =>
    run('sharing', async () => {
      const res = await groupsApi.setMySharing(id, value);
      await refreshGroups();
      // Use the server's fresh count: the groups list in context may not have re-rendered yet.
      if (value && sharing.mode === 'off') await startSharing({ sharingGroupsKnown: res.sharingGroups > 0 });
    });

  const leave = () => {
    const others = active.filter((m) => m.userId !== user.id);
    const successor = others.find((m) => m.role === 'admin') ?? others[0];
    const message = isOwner
      ? successor
        ? `${successor.displayName ?? 'Another member'} will become the owner.`
        : 'You are the last member, so the group will be deleted.'
      : 'You will stop seeing this group and it will stop seeing you.';
    Alert.alert('Leave group?', message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: () =>
          void run('leave', async () => {
            await groupsApi.leave(id);
            removeLocal(id);
            router.dismissTo('/');
          }),
      },
    ]);
  };

  const deleteGroup = () =>
    Alert.alert('Delete group?', 'Everyone is removed and the group is gone for good.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          void run('delete', async () => {
            await groupsApi.remove(id);
            removeLocal(id);
            router.dismissTo('/');
          }),
      },
    ]);

  return (
    <Screen refreshing={false} onRefresh={live.reload}>
      {group.joinCode ? (
        <Card style={{ alignItems: 'center', gap: spacing.sm }}>
          <Text style={font.small}>Join code</Text>
          <Text style={styles.code} selectable accessibilityLabel={`Join code ${group.joinCode.split('').join(' ')}`}>
            {formatJoinCode(group.joinCode)}
          </Text>
          <Text style={[font.tiny, { textAlign: 'center' }]}>
            {group.locked ? 'The group is locked – nobody can join right now.' : group.requireApproval ? 'New members need approval.' : 'Anyone with this code can join.'}
          </Text>
          <View style={styles.row}>
            <Button title="Share" icon="share-outline" onPress={() => shareInvite(group)} style={{ flex: 1 }} />
            <Button title="Copy" icon="copy-outline" variant="secondary" onPress={async () => { await Clipboard.setStringAsync(group.joinCode ?? ''); Alert.alert('Copied', 'The join code is on your clipboard.'); }} style={{ flex: 1 }} />
          </View>
          {isAdmin ? (
            <Button
              title="Get a new code"
              variant="ghost"
              loading={busy === 'rotate'}
              onPress={() =>
                Alert.alert('Replace the code?', 'The current code stops working. People already in the group stay.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'New code', onPress: () => void run('rotate', async () => void upsert((await groupsApi.rotateCode(id)).group)) },
                ])
              }
            />
          ) : null}
        </Card>
      ) : null}

      <SectionTitle>Your location</SectionTitle>
      <Card>
        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={font.body}>Share my location with this group</Text>
            <Text style={font.small}>Turn off to stay in the group without being visible on its map.</Text>
          </View>
          <Switch value={group.mySharingEnabled} disabled={busy === 'sharing'} onValueChange={toggleMySharing} trackColor={{ true: colors.primary }} />
        </View>
      </Card>

      {isAdmin ? (
        <>
          <SectionTitle>Group settings</SectionTitle>
          <Card style={{ gap: spacing.md }}>
            <TextField label="Name" value={name} onChangeText={setNameDraft} maxLength={60} />
            {name.trim() && name.trim() !== group.name ? (
              <Button title="Save name" loading={busy === 'name'} onPress={async () => { await update('name', { name: name.trim() }); setNameDraft(null); }} />
            ) : null}
            <Divider />
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={font.body}>Approve new members</Text>
                <Text style={font.small}>People who use the code wait until an admin approves them.</Text>
              </View>
              <Switch value={group.requireApproval} disabled={busy === 'approval'} onValueChange={(v) => update('approval', { requireApproval: v })} trackColor={{ true: colors.primary }} />
            </View>
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={font.body}>Lock group</Text>
                <Text style={font.small}>Nobody new can join, even with the code.</Text>
              </View>
              <Switch value={group.locked} disabled={busy === 'lock'} onValueChange={(v) => update('lock', { locked: v })} trackColor={{ true: colors.primary }} />
            </View>
            <Divider />
            <Text style={font.body}>
              Ends: <Text style={{ fontWeight: '700' }}>{group.expiresAt ? remaining(group.expiresAt) : 'never'}</Text>
            </Text>
            <Text style={font.small}>Set a new end time, counted from now:</Text>
            <Chips options={DURATIONS} onChange={(v) => update('duration', { expiresInHours: v })} />
          </Card>
        </>
      ) : null}

      {isAdmin && pending.length > 0 ? (
        <>
          <SectionTitle>Waiting for approval ({pending.length})</SectionTitle>
          <Card>
            {pending.map((m) => (
              <View key={m.userId} style={styles.memberRow}>
                <Avatar id={m.userId} name={m.displayName} size={36} />
                <Text style={[font.body, { flex: 1, marginLeft: spacing.md }]} numberOfLines={1}>
                  {m.displayName ?? 'Unnamed'}
                </Text>
                <Button title="Approve" onPress={() => run(`approve-${m.userId}`, async () => void (await groupsApi.approve(id, m.userId)))} loading={busy === `approve-${m.userId}`} style={styles.smallButton} />
                <Button title="Reject" variant="danger" onPress={() => run(`reject-${m.userId}`, () => groupsApi.removeMember(id, m.userId))} loading={busy === `reject-${m.userId}`} style={styles.smallButton} />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionTitle>Members ({active.length})</SectionTitle>
      <Card>
        {active.map((m, i) => {
          const actions = memberActions(m);
          return (
            <View key={m.userId}>
              {i > 0 ? <Divider /> : null}
              <Row
                title={`${m.displayName ?? 'Unnamed'}${m.userId === user.id ? ' (you)' : ''}`}
                subtitle={m.sharingEnabled ? (m.location ? 'On the map' : 'No location yet') : 'Not sharing with this group'}
                right={m.role !== 'member' ? <Badge label={m.role === 'owner' ? 'Owner' : 'Admin'} tone="primary" /> : undefined}
                onPress={actions.length > 0 ? () => setSheet({ title: m.displayName ?? 'Member', actions }) : undefined}
              />
            </View>
          );
        })}
      </Card>

      {isAdmin && bans.length > 0 ? (
        <>
          <SectionTitle>Banned</SectionTitle>
          <Card>
            {bans.map((b) => (
              <View key={b.userId} style={styles.memberRow}>
                <Text style={[font.body, { flex: 1 }]}>{b.displayName ?? 'Unnamed'}</Text>
                <Button title="Unban" variant="secondary" onPress={() => run('unban', async () => { await groupsApi.unban(id, b.userId); reloadBans(); })} style={styles.smallButton} />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionTitle>Leave</SectionTitle>
      {group.isExpired ? <Banner tone="info" message="This group has ended and will be removed automatically." /> : null}
      <Button title="Leave group" variant="danger" icon="exit-outline" loading={busy === 'leave'} onPress={leave} />
      {isOwner ? <Button title="Delete group for everyone" variant="danger" icon="trash-outline" loading={busy === 'delete'} onPress={deleteGroup} /> : null}

      <ActionSheet visible={sheet !== null} title={sheet?.title} actions={sheet?.actions ?? []} onClose={() => setSheet(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  code: { fontSize: 36, fontWeight: '800', letterSpacing: 4, color: colors.text, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', gap: spacing.md, alignSelf: 'stretch' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  memberRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.sm, gap: spacing.sm },
  smallButton: { minHeight: 38, paddingHorizontal: spacing.md },
});
