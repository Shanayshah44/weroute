import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { authApi } from '../../api/endpoints';
import { useAuth } from '../../auth/AuthProvider';
import { Banner, Button, Screen, TextField } from '../../components/ui';
import { colors, font, spacing } from '../../theme';
import { deviceInfo } from '../../utils/device';
import { errorMessage } from '../../utils/errors';

export default function EmailSignUp() {
  const { completeSignIn } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!name.trim()) return setError('Enter your name so your group knows who you are.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter a valid email address.');
    if (password.length < 8) return setError('Use at least 8 characters for your password.');
    setLoading(true);
    setError(null);
    try {
      // Signs in right away; the app then asks for the emailed verification code.
      await completeSignIn(
        await authApi.signUp({ displayName: name.trim(), email: email.trim(), password, device: deviceInfo() }),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Text style={font.title}>Create your account</Text>
      <Text style={font.small}>We’ll email you a 6-digit code to confirm it’s you.</Text>
      {error ? <Banner tone="error" message={error} /> : null}
      <TextField label="Your name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" maxLength={50} hint="Shown to people in your groups" />
      <TextField
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        autoComplete="email"
        textContentType="emailAddress"
      />
      <TextField
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        hint="At least 8 characters. A short phrase is easy to remember and hard to guess."
        onSubmitEditing={submit}
      />
      <Button title="Create account" onPress={submit} loading={loading} />
      <Pressable onPress={() => router.replace('/email-sign-in')} hitSlop={8} style={{ marginTop: spacing.lg }}>
        <Text style={styles.center}>
          Already have an account? <Text style={styles.link}>Sign in</Text>
        </Text>
      </Pressable>
    </Screen>
  );
}

const styles = StyleSheet.create({
  link: { color: colors.primary, fontWeight: '600' },
  center: { textAlign: 'center', fontSize: 15, color: colors.muted },
});
