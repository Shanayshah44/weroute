import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Text } from 'react-native';
import { groupsApi } from '../../api/endpoints';
import { Banner, Button, Screen, TextField } from '../../components/ui';
import { useGroups } from '../../state/GroupsProvider';
import { font } from '../../theme';
import { errorMessage } from '../../utils/errors';
import { extractJoinCode, formatJoinCode, normalizeJoinCode } from '../../utils/format';

/** Formats as the user types: "abcd2" -> "ABCD-2". */
function formatTyping(input: string): string {
  const raw = input.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
}

export default function JoinGroup() {
  const params = useLocalSearchParams<{ code?: string }>();
  const { upsert, refresh } = useGroups();
  const [code, setCode] = useState(params.code ? formatJoinCode(params.code) : '');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [clipboardCode, setClipboardCode] = useState<string | null>(null);

  useEffect(() => {
    if (params.code) return;
    Clipboard.hasStringAsync()
      .then(async (has) => (has ? extractJoinCode(await Clipboard.getStringAsync()) : null))
      .then(setClipboardCode)
      .catch(() => undefined);
  }, [params.code]);

  const submit = async (value = code) => {
    const normalized = normalizeJoinCode(value);
    if (!normalized) return setError('Join codes have 8 letters and numbers, like ABCD-2345.');
    setLoading(true);
    setError(null);
    try {
      const res = await groupsApi.join(normalized);
      upsert(res.group);
      if (res.status === 'pending') {
        Alert.alert('Request sent', `An admin of "${res.group.name}" needs to approve you. You'll see the group here once they do.`);
        void refresh();
        router.back();
        return;
      }
      router.replace({ pathname: '/group/[id]', params: { id: res.group.id } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Text style={font.small}>Ask anyone in the group for its 8-character code, or open the invite link they sent you.</Text>
      {error ? <Banner tone="error" message={error} /> : null}
      {clipboardCode && normalizeJoinCode(code) !== clipboardCode ? (
        <Banner
          tone="info"
          message={`Use the code ${formatJoinCode(clipboardCode)} from your clipboard?`}
          action="Use"
          onAction={() => {
            setCode(formatJoinCode(clipboardCode));
            void submit(clipboardCode);
          }}
        />
      ) : null}
      <TextField
        label="Join code"
        value={code}
        onChangeText={(t) => setCode(formatTyping(t))}
        autoCapitalize="characters"
        autoCorrect={false}
        autoFocus={!params.code}
        placeholder="ABCD-2345"
        style={{ fontSize: 24, letterSpacing: 4, fontWeight: '700' }}
        maxLength={9}
        onSubmitEditing={() => submit()}
      />
      <Button title="Join group" onPress={() => submit()} loading={loading} />
    </Screen>
  );
}
