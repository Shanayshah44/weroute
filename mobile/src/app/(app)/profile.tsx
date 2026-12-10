import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Platform, Text, View } from 'react-native';
import { meApi } from '../../api/endpoints';
import { useAuth, useUser } from '../../auth/AuthProvider';
import { Avatar } from '../../components/Avatar';
import { SharingCard } from '../../components/SharingCard';
import { Badge, Banner, Button, Card, Chips, Divider, Row, Screen, SectionTitle, TextField } from '../../components/ui';
import { API_URL, links } from '../../config';
import { openAppSettings, type LocationPermission } from '../../location/permissions';
import type { AccuracyProfile } from '../../location/prefs';
import { useSharing } from '../../state/SharingProvider';
import { colors, font, spacing } from '../../theme';
import { errorMessage } from '../../utils/errors';

/** One line telling the user how reliable background sharing is on this phone, and what to change. */
function backgroundStatus(permission: LocationPermission | null, batteryOptimized: boolean): string {
  if (!permission || permission.state !== 'granted') return 'Location access is off – tap to open Settings';
  if (Platform.OS === 'ios') {
    return permission.always
      ? 'Location: Always – sharing continues in the background'
      : 'Location: While Using – works in the background; choose "Always" so it also resumes if iOS closes WeRoute';
  }
  return batteryOptimized
    ? 'Battery: Optimized – some phones may pause sharing. Tap and choose "Unrestricted"'
    : 'Battery: Unrestricted – sharing continues in the background';
}

export default function Profile() {
  const user = useUser();
  const { setUser, signOut, signOutEverywhere, deleteAccount } = useAuth();
  const sharing = useSharing();
  const [name, setName] = useState(user.displayName ?? '');
  const [saving, setSaving] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const saveName = async () => {
    setSaving(true);
    try {
      setUser((await meApi.update({ displayName: name.trim() })).user);
    } catch (err) {
      Alert.alert('Could not save', errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      await deleteAccount();
    } catch (err) {
      Alert.alert('Could not delete account', errorMessage(err));
      setDeleting(false);
    }
  };

  return (
    <Screen>
      <Card style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <Avatar id={user.id} name={user.displayName} size={56} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={font.heading}>{user.displayName}</Text>
            {user.email ? (
              <View style={{ flexDirection: 'row', gap: spacing.xs, alignItems: 'center', flexWrap: 'wrap' }}>
                <Text style={font.small}>{user.email}</Text>
                <Badge label={user.emailVerified ? 'Verified' : 'Unverified'} tone={user.emailVerified ? 'success' : 'warning'} />
              </View>
            ) : null}
            {user.phone ? <Text style={font.small}>{user.phone}</Text> : null}
            {user.googleLinked ? <Badge label="Google account linked" tone="primary" /> : null}
          </View>
        </View>
        <TextField label="Display name" value={name} onChangeText={setName} maxLength={50} hint="This is how you appear to your groups." />
        {name.trim() && name.trim() !== user.displayName ? <Button title="Save name" onPress={saveName} loading={saving} /> : null}
      </Card>

      <SectionTitle>Location sharing</SectionTitle>
      <SharingCard />
      <Card style={{ gap: spacing.sm }}>
        <Text style={font.body}>Accuracy</Text>
        <Chips<AccuracyProfile>
          options={[
            { label: 'High accuracy', value: 'high' },
            { label: 'Battery saver', value: 'balanced' },
          ]}
          value={sharing.prefs?.profile ?? 'high'}
          onChange={(p) => void sharing.setProfile(p)}
        />
        <Text style={font.small}>
          High accuracy updates about every 5 seconds while moving and every minute while parked. Battery saver uses less
          GPS and updates less often.
        </Text>
        <Divider />
        <Row
          icon="navigate-circle-outline"
          title="Background sharing"
          subtitle={backgroundStatus(sharing.permission, sharing.batteryOptimized)}
          onPress={openAppSettings}
        />
      </Card>

      <SectionTitle>Security</SectionTitle>
      <Card>
        <Row icon="phone-portrait-outline" title="Signed-in devices" onPress={() => router.push('/sessions')} />
        {user.email ? (
          <>
            <Divider />
            <Row icon="key-outline" title={user.hasPassword ? 'Change password' : 'Set a password'} onPress={() => router.push('/change-password')} />
          </>
        ) : null}
        <Divider />
        <Row
          icon="log-out-outline"
          title="Sign out of all devices"
          onPress={() =>
            Alert.alert('Sign out everywhere?', 'Every device signed in to your account, including this one, will be signed out.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Sign out everywhere', style: 'destructive', onPress: () => void signOutEverywhere().catch((err: unknown) => Alert.alert('Error', errorMessage(err))) },
            ])
          }
        />
      </Card>

      {links.privacy ? (
        <>
          <SectionTitle>About</SectionTitle>
          <Card>
            <Row icon="document-text-outline" title="Privacy policy" onPress={() => Linking.openURL(links.privacy)} />
            <Divider />
            <Row icon="reader-outline" title="Terms of use" onPress={() => Linking.openURL(links.terms)} />
          </Card>
        </>
      ) : null}

      <Button title="Sign out" variant="secondary" icon="log-out-outline" onPress={signOut} style={{ marginTop: spacing.md }} />

      <SectionTitle>Delete account</SectionTitle>
      <Card style={{ gap: spacing.md }}>
        <Text style={font.small}>
          Permanently deletes your account, your location data and your group memberships. Groups you own are handed to another member (or deleted if
          you are the only one). This cannot be undone.
        </Text>
        <TextField label='Type "DELETE" to confirm' value={confirmText} onChangeText={setConfirmText} autoCapitalize="characters" autoCorrect={false} />
        <Button title="Delete my account" variant="danger" disabled={confirmText.trim() !== 'DELETE'} loading={deleting} onPress={confirmDelete} />
      </Card>

      <Text style={[font.tiny, { textAlign: 'center', marginTop: spacing.lg }]}>
        WeRoute {Constants.expoConfig?.version ?? ''}
        {__DEV__ ? ` · ${API_URL}` : ''}
      </Text>
      {__DEV__ ? <Banner tone="info" message="Development build: codes for email/SMS appear in the server console when using the console providers." /> : null}
      <View style={{ height: spacing.lg, backgroundColor: colors.background }} />
    </Screen>
  );
}
