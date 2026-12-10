import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { authApi } from '../../api/endpoints';
import type { PublicConfig } from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { getGoogleIdToken, googleConfigured } from '../../auth/google';
import { Banner, Button } from '../../components/ui';
import { API_URL, links } from '../../config';
import { colors, spacing } from '../../theme';
import { deviceInfo } from '../../utils/device';
import { errorMessage } from '../../utils/errors';

export default function Welcome() {
  const insets = useSafeAreaInsets();
  const { completeSignIn } = useAuth();
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);

  const loadConfig = useCallback(async () => {
    setConfigError(null);
    try {
      setConfig(await authApi.config());
    } catch (err) {
      setConfigError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    authApi
      .config()
      .then((c) => !cancelled && setConfig(c))
      .catch((err: unknown) => !cancelled && setConfigError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  const signInWithGoogle = async () => {
    setGoogleBusy(true);
    try {
      const idToken = await getGoogleIdToken();
      if (!idToken) return; // cancelled
      await completeSignIn(await authApi.google({ idToken, device: deviceInfo() }));
    } catch (err) {
      Alert.alert('Google sign-in failed', errorMessage(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  const showGoogle = googleConfigured && (config?.auth.google ?? false);
  const showPhone = config?.auth.phone ?? false;

  return (
    <View style={[styles.container, { paddingTop: insets.top + spacing.xxl, paddingBottom: insets.bottom + spacing.lg }]}>
      <View style={styles.hero}>
        <View style={styles.logo}>
          <Ionicons name="navigate" size={44} color={colors.white} />
        </View>
        <Text style={styles.title}>WeRoute</Text>
        <Text style={styles.tagline}>Share a code. See your whole group on one live map.</Text>
        <View style={styles.points}>
          <Point icon="people" text="Create a group and share its code with your drivers" />
          <Point icon="map" text="Everyone sees everyone's live position" />
          <Point icon="shield-checkmark" text="You choose when and with whom you share" />
        </View>
      </View>

      <View style={{ gap: spacing.md }}>
        {configError ? (
          <Banner tone="error" title="Can't reach the WeRoute server" message={`${configError}\nServer: ${API_URL}`} action="Retry" onAction={loadConfig} />
        ) : null}
        {showGoogle ? <Button title="Continue with Google" icon="logo-google" variant="secondary" loading={googleBusy} onPress={signInWithGoogle} /> : null}
        {showPhone ? <Button title="Continue with phone" icon="call" variant="secondary" onPress={() => router.push('/phone')} /> : null}
        <Button title="Continue with email" icon="mail" onPress={() => router.push('/email-sign-in')} />
        {links.privacy ? (
          <Text style={styles.legal}>
            By continuing you agree to the{' '}
            <Text style={styles.link} onPress={() => Linking.openURL(links.terms)}>
              Terms
            </Text>{' '}
            and{' '}
            <Text style={styles.link} onPress={() => Linking.openURL(links.privacy)}>
              Privacy Policy
            </Text>
            .
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function Point({ icon, text }: { icon: 'people' | 'map' | 'shield-checkmark'; text: string }) {
  return (
    <View style={styles.point}>
      <Ionicons name={icon} size={20} color={colors.primary} />
      <Text style={styles.pointText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, paddingHorizontal: spacing.xl, justifyContent: 'space-between' },
  hero: { alignItems: 'center' },
  logo: { width: 88, height: 88, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.lg },
  title: { fontSize: 34, fontWeight: '800', color: colors.text },
  tagline: { fontSize: 17, color: colors.muted, textAlign: 'center', marginTop: spacing.sm, lineHeight: 23 },
  points: { marginTop: spacing.xl, gap: spacing.md, alignSelf: 'stretch' },
  point: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  pointText: { flex: 1, fontSize: 15, color: colors.text },
  legal: { fontSize: 12, color: colors.muted, textAlign: 'center', lineHeight: 18 },
  link: { color: colors.primary, fontWeight: '600' },
});
