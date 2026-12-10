import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { authApi } from '../../api/endpoints';
import { Banner, Button, Screen, TextField } from '../../components/ui';
import { font } from '../../theme';
import { deviceRegion } from '../../utils/device';
import { errorMessage } from '../../utils/errors';

export default function PhoneSignIn() {
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const region = deviceRegion();

  const submit = async () => {
    if (phone.replace(/\D/g, '').length < 6) return setError('Enter your mobile number.');
    setLoading(true);
    setError(null);
    try {
      const res = await authApi.startPhone({ phone: phone.trim(), country: region });
      router.push({ pathname: '/phone-verify', params: { phone: res.phone, resendAfter: String(res.resendAfterSeconds) } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Text style={font.title}>Your phone number</Text>
      <Text style={font.small}>We’ll text you a 6-digit code. Standard SMS rates may apply.</Text>
      {error ? <Banner tone="error" message={error} /> : null}
      <TextField
        label="Mobile number"
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="+1 415 555 2671"
        hint={region ? `Include the country code if your number isn't from ${region}.` : 'Include your country code, e.g. +44 or +91.'}
        onSubmitEditing={submit}
      />
      <Button title="Send code" onPress={submit} loading={loading} />
    </Screen>
  );
}
