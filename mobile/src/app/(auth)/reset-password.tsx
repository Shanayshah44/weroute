import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { authApi } from '../../api/endpoints';
import { useAuth } from '../../auth/AuthProvider';
import { Banner, Button, Screen, TextField } from '../../components/ui';
import { useCountdown } from '../../hooks/useCountdown';
import { font } from '../../theme';
import { deviceInfo } from '../../utils/device';
import { errorMessage } from '../../utils/errors';

export default function ResetPassword() {
  const { email = '' } = useLocalSearchParams<{ email: string }>();
  const { completeSignIn } = useAuth();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(`If ${email} has a WeRoute account, a code is on its way.`);
  const [loading, setLoading] = useState(false);
  const resend = useCountdown(60);

  const submit = async () => {
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code from the email.');
    if (password.length < 8) return setError('Use at least 8 characters for your new password.');
    setLoading(true);
    setError(null);
    try {
      // Resetting signs you in here and signs you out on every other device.
      await completeSignIn(await authApi.resetPassword({ email, code, newPassword: password, device: deviceInfo() }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const resendCode = async () => {
    try {
      await authApi.forgotPassword(email);
      setInfo('A new code is on its way.');
      resend.restart(60);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Screen>
      <Text style={font.title}>Choose a new password</Text>
      {info ? <Banner tone="info" message={info} /> : null}
      {error ? <Banner tone="error" message={error} /> : null}
      <TextField
        label="6-digit code"
        value={code}
        onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
      />
      <TextField label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" hint="At least 8 characters" />
      <Button title="Save password and sign in" onPress={submit} loading={loading} />
      <Button title={resend.left > 0 ? `Resend code in ${resend.left}s` : 'Resend code'} variant="ghost" disabled={resend.left > 0} onPress={resendCode} />
    </Screen>
  );
}
