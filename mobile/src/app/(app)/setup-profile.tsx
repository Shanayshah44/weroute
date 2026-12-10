import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { meApi } from '../../api/endpoints';
import { useAuth } from '../../auth/AuthProvider';
import { Banner, Button, Screen, TextField } from '../../components/ui';
import { font } from '../../theme';
import { errorMessage } from '../../utils/errors';

/** First-run step for accounts created without a name (phone sign-up). */
export default function SetupProfile() {
  const { setUser } = useAuth();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!name.trim()) return setError('Enter your name so your group knows who you are.');
    setLoading(true);
    setError(null);
    try {
      setUser((await meApi.update({ displayName: name.trim() })).user);
      router.replace('/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Text style={font.title}>What should we call you?</Text>
      <Text style={font.small}>Your name is shown next to your position on the group map.</Text>
      {error ? <Banner tone="error" message={error} /> : null}
      <TextField label="Your name" value={name} onChangeText={setName} maxLength={50} autoFocus autoComplete="name" textContentType="name" onSubmitEditing={submit} />
      <Button title="Continue" onPress={submit} loading={loading} />
    </Screen>
  );
}
