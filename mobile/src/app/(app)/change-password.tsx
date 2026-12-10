import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Text } from 'react-native';
import { meApi } from '../../api/endpoints';
import { useUser } from '../../auth/AuthProvider';
import { Banner, Button, Screen, TextField } from '../../components/ui';
import { font } from '../../theme';
import { errorMessage } from '../../utils/errors';

export default function ChangePassword() {
  const user = useUser();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (user.hasPassword && !current) return setError('Enter your current password.');
    if (next.length < 8) return setError('Use at least 8 characters for your new password.');
    setLoading(true);
    setError(null);
    try {
      await meApi.changePassword({ currentPassword: user.hasPassword ? current : undefined, newPassword: next });
      Alert.alert('Password saved', 'Other devices were signed out.');
      router.back();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Text style={font.title}>{user.hasPassword ? 'Change password' : 'Set a password'}</Text>
      <Text style={font.small}>
        {user.hasPassword ? 'All your other devices will be signed out.' : `You can then also sign in with ${user.email} and this password.`}
      </Text>
      {error ? <Banner tone="error" message={error} /> : null}
      {user.hasPassword ? (
        <TextField label="Current password" value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" textContentType="password" />
      ) : null}
      <TextField label="New password" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" textContentType="newPassword" hint="At least 8 characters" onSubmitEditing={submit} />
      <Button title="Save password" onPress={submit} loading={loading} />
    </Screen>
  );
}
