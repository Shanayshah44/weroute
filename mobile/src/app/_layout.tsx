import { SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { Button } from '../components/ui';
import { API_URL } from '../config';
import { colors, font, spacing } from '../theme';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AuthProvider>
        <RootNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

function RootNavigator() {
  const { state, retry } = useAuth();

  useEffect(() => {
    if (state.status !== 'loading') void SplashScreen.hideAsync();
  }, [state.status]);

  if (state.status === 'loading') return null;

  if (state.status === 'error') {
    return (
      <View style={styles.error}>
        <Text style={font.title}>Can’t connect</Text>
        <Text style={[font.small, { textAlign: 'center' }]}>{state.message}</Text>
        <Text style={[font.tiny, { textAlign: 'center' }]}>Server: {API_URL}</Text>
        <Button title="Try again" onPress={retry} style={{ alignSelf: 'stretch' }} />
      </View>
    );
  }

  const signedIn = state.status === 'signedIn';
  const verified = signedIn && state.user.verified;

  return (
    <Stack screenOptions={{ headerTintColor: colors.primary, headerTitleStyle: { color: colors.text }, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !verified}>
        <Stack.Screen name="verify-email" options={{ title: 'Verify your email' }} />
      </Stack.Protected>
      <Stack.Protected guard={verified}>
        <Stack.Screen name="(app)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Screen name="join/[code]" options={{ headerShown: false }} />
      <Stack.Screen name="+not-found" options={{ title: 'Not found' }} />
    </Stack>
  );
}

const styles = StyleSheet.create({
  error: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md, backgroundColor: colors.background },
});
