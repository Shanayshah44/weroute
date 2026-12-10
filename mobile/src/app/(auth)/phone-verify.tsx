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

export default function PhoneVerify() {
  const params = useLocalSearchParams<{ phone: string; resendAfter?: string }>();
  const phone = params.phone ?? '';
  const { completeSignIn } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const resend = useCountdown(Number(params.resendAfter ?? 60));

  const verify = async (value = code) => {
    if (!/^\d{6}$/.test(value)) return setError('Enter the 6-digit code from the SMS.');
    setLoading(true);
    setError(null);
    try {
      await completeSignIn(await authApi.verifyPhone({ phone, code: value, device: deviceInfo() }));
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
      const res = await authApi.startPhone({ phone });
      setInfo('We sent you a new code.');
      resend.restart(res.resendAfterSeconds);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Screen>
      <Text style={font.title}>Enter the code</Text>
      <Text style={font.small}>Sent by SMS to {phone}. It expires in 10 minutes.</Text>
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
      <Button title="Verify" onPress={() => verify()} loading={loading} />
      <Button title={resend.left > 0 ? `Resend code in ${resend.left}s` : 'Resend code'} variant="ghost" disabled={resend.left > 0} onPress={resendCode} />
    </Screen>
  );
}
