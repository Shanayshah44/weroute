import { router } from 'expo-router';
import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { groupsApi } from '../../api/endpoints';
import { Banner, Button, Card, Chips, Screen, SectionTitle, TextField } from '../../components/ui';
import { useGroups } from '../../state/GroupsProvider';
import { colors, font, spacing } from '../../theme';
import { errorMessage } from '../../utils/errors';

const DURATIONS: { label: string; value: number | null }[] = [
  { label: 'No end', value: null },
  { label: '2 hours', value: 2 },
  { label: '8 hours', value: 8 },
  { label: '1 day', value: 24 },
  { label: '3 days', value: 72 },
  { label: '1 week', value: 168 },
];

export default function CreateGroup() {
  const { upsert } = useGroups();
  const [name, setName] = useState('');
  const [requireApproval, setRequireApproval] = useState(false);
  const [duration, setDuration] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!name.trim()) return setError('Give your group a name, e.g. "Goa road trip".');
    setLoading(true);
    setError(null);
    try {
      const { group } = await groupsApi.create({ name: name.trim(), requireApproval, expiresInHours: duration });
      upsert(group);
      router.replace({ pathname: '/group/[id]', params: { id: group.id } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      {error ? <Banner tone="error" message={error} /> : null}
      <TextField label="Group name" value={name} onChangeText={setName} maxLength={60} placeholder="Weekend convoy" autoFocus />

      <SectionTitle>How long should it last?</SectionTitle>
      <Chips options={DURATIONS} value={duration} onChange={setDuration} />
      <Text style={font.tiny}>When the time is up, sharing stops automatically and the group is removed a day later.</Text>

      <SectionTitle>Who can join</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <View style={{ flex: 1 }}>
            <Text style={font.body}>Approve new members</Text>
            <Text style={font.small}>People with the code must be approved by you or an admin before they see the map.</Text>
          </View>
          <Switch value={requireApproval} onValueChange={setRequireApproval} trackColor={{ true: colors.primary }} />
        </View>
      </Card>

      <Button title="Create group" onPress={submit} loading={loading} style={{ marginTop: spacing.md }} />
    </Screen>
  );
}
