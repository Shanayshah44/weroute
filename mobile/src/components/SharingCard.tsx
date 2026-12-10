import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useCallback } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNow } from '../hooks/useNow';
import { isBatteryOptimized, openAppSettings } from '../location/permissions';
import { loadPrefs, savePrefs } from '../location/prefs';
import { useGroups } from '../state/GroupsProvider';
import { useSharing, type StartOptions, type StartResult } from '../state/SharingProvider';
import { colors, spacing } from '../theme';
import { timeAgo } from '../utils/format';
import { Banner, Button, Card } from './ui';

export function explainStartResult(result: StartResult): void {
  switch (result) {
    case 'needs_disclosure':
      router.push('/location-disclosure');
      break;
    case 'permission_blocked':
      Alert.alert(
        'Allow location access',
        'WeRoute is not allowed to use your location. Open Settings > Location and choose "While using the app".',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: openAppSettings },
        ],
      );
      break;
    case 'permission_denied':
      Alert.alert('Location access needed', 'Your group can only see you if WeRoute can use your location.');
      break;
    case 'services_disabled':
      Alert.alert('Location is turned off', 'Turn on Location Services in your phone settings, then try again.');
      break;
    case 'no_groups':
      Alert.alert('Join a group first', 'Create a group or join one with a code to start sharing your location.');
      break;
    case 'started':
      void maybeShowBatteryTip();
      break;
  }
}

/**
 * Android: with "Optimized" battery usage some phone makers stop background apps even while they show a
 * notification. Explain it once, right after sharing starts; the profile screen keeps a permanent shortcut.
 */
async function maybeShowBatteryTip(): Promise<void> {
  if (Platform.OS !== 'android' || (await loadPrefs()).batteryTipShown || !(await isBatteryOptimized())) return;
  await savePrefs({ batteryTipShown: true });
  Alert.alert(
    'Keep sharing in the background',
    'To make sure your group keeps seeing you while your screen is off, open Settings > Battery (or App battery usage) and choose "Unrestricted" for WeRoute.',
    [
      { text: 'Not now', style: 'cancel' },
      { text: 'Open Settings', onPress: openAppSettings },
    ],
  );
}

export function useStartSharing() {
  const sharing = useSharing();
  return useCallback(async (options?: StartOptions) => explainStartResult(await sharing.start(options)), [sharing]);
}

export function SharingCard() {
  const sharing = useSharing();
  const { hasSharingGroups } = useGroups();
  const startSharing = useStartSharing();
  const now = useNow(10_000);
  const { prefs, mode, permission, servicesEnabled, upload } = sharing;
  if (!prefs) return null;

  if (prefs.enabled && hasSharingGroups && permission?.state === 'blocked') {
    return (
      <Banner tone="error" title="Location access is off" message="Your group can't see you. Allow location access for WeRoute in Settings." action="Settings" onAction={openAppSettings} />
    );
  }
  if (prefs.enabled && hasSharingGroups && !servicesEnabled) {
    // Android can switch Location on from a system dialog; on iPhone it's Settings → Privacy → Location Services.
    const turnOn =
      Platform.OS === 'android'
        ? () => void Location.enableNetworkProviderAsync().catch(() => undefined).then(sharing.recheck)
        : undefined;
    return (
      <Banner
        tone="warning"
        title="Location Services are off"
        message="Turn on Location in your phone settings so your group can see you."
        action={turnOn ? 'Turn on' : undefined}
        onAction={turnOn}
      />
    );
  }

  if (mode === 'off') {
    if (!hasSharingGroups) return null;
    return (
      <Card style={styles.card}>
        <View style={styles.header}>
          <View style={[styles.dot, { backgroundColor: colors.subtle }]} />
          <Text style={styles.title}>You’re not sharing your location</Text>
        </View>
        <Text style={styles.subtitle}>Your group sees you only while sharing is on. You can stop at any time.</Text>
        <Button title="Start sharing" icon="navigate" onPress={() => startSharing()} style={{ marginTop: spacing.md }} />
      </Card>
    );
  }

  const groupsText =
    upload.sharingGroups === null ? 'with your groups' : `with ${upload.sharingGroups} group${upload.sharingGroups === 1 ? '' : 's'}`;
  const detail = upload.lastError
    ? `Can't reach the server – will retry. (${upload.lastError})`
    : upload.lastSuccessAt
      ? `Updated ${timeAgo(upload.lastSuccessAt, now)}`
      : 'Waiting for your first location fix…';

  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <View style={[styles.dot, { backgroundColor: upload.lastError ? colors.warning : colors.success }]} />
        <Text style={styles.title}>Sharing your location {groupsText}</Text>
      </View>
      <Text style={styles.subtitle}>{detail}</Text>
      {mode === 'foreground' ? (
        <Text style={[styles.subtitle, { color: colors.warning }]}>Background sharing isn’t available in this build – keep WeRoute open to share.</Text>
      ) : null}
      {permission && !permission.precise ? (
        <Text style={[styles.subtitle, { color: colors.warning }]}>Precise location is off, so your group sees an approximate position.</Text>
      ) : null}
      {mode === 'background' && permission && !permission.always ? (
        <Tip text="Tip: set Location to “Always” so sharing resumes even if iOS closes WeRoute in the background." />
      ) : null}
      {mode === 'background' && sharing.batteryOptimized ? (
        <Tip text="Tip: set WeRoute’s battery usage to “Unrestricted” so your phone doesn’t pause sharing." />
      ) : null}
      <Button title="Stop sharing" variant="secondary" icon="stop-circle-outline" onPress={sharing.stop} style={{ marginTop: spacing.md }} />
    </Card>
  );
}

function Tip({ text }: { text: string }) {
  return (
    <Pressable onPress={openAppSettings} accessibilityRole="button" accessibilityHint="Opens WeRoute's settings" hitSlop={6}>
      <Text style={[styles.subtitle, { color: colors.primaryDark }]}>
        {text} <Text style={{ fontWeight: '700' }}>Open Settings</Text>
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: 4 },
  header: { flexDirection: 'row', alignItems: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: spacing.sm },
  title: { fontSize: 16, fontWeight: '700', color: colors.text, flex: 1 },
  subtitle: { fontSize: 14, color: colors.muted, lineHeight: 19 },
});
