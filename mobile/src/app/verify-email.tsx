import { useState } from 'react';
import { Alert, Text } from 'react-native';
import { authApi } from '../api/endpoints';
import { useAuth, useUser } from '../auth/AuthProvider';
import { Banner, Button, Screen, TextField } from '../components/ui';
import { useCountdown } from '../hooks/useCountdown';
import { font } from '../theme';
import { errorMessage } from '../utils/errors';

/** Shown after email sign-up until the address is confirmed (groups require a verified account). */
export default function VerifyEmail() {
  const user = useUser();
  const { setUser, signOut } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const resend = useCountdown(30);

  const verify = async (value = code) => {
    if (!/^\d{6}$/.test(value)) return setError('Enter the 6-digit code from the email.');
    setLoading(true);
    setError(null);
    try {
      const res = await authApi.verifyEmail(value);
      setUser(res.user);
    } catch (err) {
      setError(errorMessage(err));
      setCode('');
    } finally {
      setLoading(false);
    }
  };

  const resendCode = async () => {
    setError(null);
    try {
      const res = await authApi.resendEmail();
      setInfo('We sent a new code. Check your spam folder too.');
      resend.restart(res.resendAfterSeconds);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Screen>
      <Text style={font.title}>Check your inbox</Text>
      <Text style={font.small}>Enter the 6-digit code we sent to {user.email}.</Text>
      {info ? <Banner tone="info" message={info} /> : null}
      {error ? <Banner tone="error" message={error} /> : null}
      <TextField
        label="6-digit code"
        value={code}
        onChangeText={(t) => {
          const digits = t.replace(/\D/g, '').slice(0, 6);
          setCode(digits);
          if (digits.length === 6 && !loading) void verify(digits);
        }}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
        autoFocus
      />
      <Button title="Verify email" onPress={() => verify()} loading={loading} />
      <Button title={resend.left > 0 ? `Resend code in ${resend.left}s` : 'Resend code'} variant="ghost" disabled={resend.left > 0} onPress={resendCode} />
      <Button
        title="Use a different account"
        variant="ghost"
        onPress={() =>
          Alert.alert('Sign out?', 'You can sign in again with another account.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
          ])
        }
      />
    </Screen>
  );
}
