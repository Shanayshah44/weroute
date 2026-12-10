import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { authApi } from '../../api/endpoints';
import { useAuth } from '../../auth/AuthProvider';
import { Banner, Button, Screen, TextField } from '../../components/ui';
import { colors, font, spacing } from '../../theme';
import { deviceInfo } from '../../utils/device';
import { errorMessage } from '../../utils/errors';

export default function EmailSignIn() {
  const { completeSignIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await completeSignIn(await authApi.signIn({ email: email.trim(), password, device: deviceInfo() }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Text style={font.title}>Welcome back</Text>
      <Text style={font.small}>Sign in with the email you used to create your account.</Text>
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
        returnKeyType="next"
      />
      <TextField
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <Button title="Sign in" onPress={submit} loading={loading} />
      <Pressable onPress={() => router.push({ pathname: '/forgot-password', params: { email: email.trim() } })} hitSlop={8}>
        <Text style={styles.link}>Forgot your password?</Text>
      </Pressable>
      <Pressable onPress={() => router.replace('/email-sign-up')} hitSlop={8} style={{ marginTop: spacing.lg }}>
        <Text style={styles.center}>
          New to WeRoute? <Text style={styles.link}>Create an account</Text>
        </Text>
      </Pressable>
    </Screen>
  );
}

const styles = StyleSheet.create({
  link: { color: colors.primary, fontWeight: '600', fontSize: 15, textAlign: 'center' },
  center: { textAlign: 'center', fontSize: 15, color: colors.muted },
});
