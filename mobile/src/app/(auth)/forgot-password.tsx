import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { authApi } from '../../api/endpoints';
import { Banner, Button, Screen, TextField } from '../../components/ui';
import { font } from '../../theme';
import { errorMessage } from '../../utils/errors';

export default function ForgotPassword() {
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter the email address of your account.');
    setLoading(true);
    setError(null);
    try {
      await authApi.forgotPassword(email.trim());
      router.push({ pathname: '/reset-password', params: { email: email.trim() } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Text style={font.title}>Forgot your password?</Text>
      <Text style={font.small}>Enter your email and we’ll send you a code to choose a new password.</Text>
      {error ? <Banner tone="error" message={error} /> : null}
      <TextField
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        autoComplete="email"
        textContentType="emailAddress"
        onSubmitEditing={submit}
      />
      <Button title="Send code" onPress={submit} loading={loading} />
    </Screen>
  );
}
