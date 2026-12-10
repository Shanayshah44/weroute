import { useCallback, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { meApi } from '../../api/endpoints';
import type { Session } from '../../api/types';
import { Badge, Banner, Button, Card, Loading, Screen } from '../../components/ui';
import { font, spacing } from '../../theme';
import { errorMessage } from '../../utils/errors';
import { timeAgo } from '../../utils/format';

export default function Sessions() {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setSessions((await meApi.sessions()).sessions);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    meApi
      .sessions()
      .then((res) => !cancelled && setSessions(res.sessions))
      .catch((err: unknown) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  const revoke = (s: Session) =>
    Alert.alert('Sign out this device?', `${s.deviceName ?? 'This device'} will need to sign in again.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () =>
          void meApi
            .revokeSession(s.id)
            .then(load)
            .catch((err: unknown) => Alert.alert('Error', errorMessage(err))),
      },
    ]);

  if (!sessions && !error) return <Loading />;

  return (
    <Screen refreshing={refreshing} onRefresh={load}>
      <Text style={font.small}>Devices where your account is signed in. Sign out any you don’t recognise and change your password.</Text>
      {error ? <Banner tone="error" message={error} action="Retry" onAction={load} /> : null}
      {sessions?.map((s) => (
        <Card key={s.id} style={{ gap: spacing.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text style={[font.heading, { flex: 1 }]} numberOfLines={1}>
              {s.deviceName ?? 'Unknown device'}
            </Text>
            {s.current ? <Badge label="This device" tone="success" /> : null}
          </View>
          <Text style={font.small}>
            {s.platform ?? 'unknown'} · signed in {timeAgo(s.createdAt)} · last active {timeAgo(s.lastUsedAt)}
          </Text>
          {!s.current ? <Button title="Sign out" variant="danger" onPress={() => revoke(s)} style={{ marginTop: spacing.sm }} /> : null}
        </Card>
      ))}
    </Screen>
  );
}
