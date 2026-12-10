import { Stack } from 'expo-router';
import { colors } from '../../theme';

export const unstable_settings = { initialRouteName: 'welcome' };

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{
        headerTintColor: colors.primary,
        headerTitleStyle: { color: colors.text },
        headerBackTitle: 'Back',
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="welcome" options={{ headerShown: false }} />
      <Stack.Screen name="email-sign-in" options={{ title: 'Sign in' }} />
      <Stack.Screen name="email-sign-up" options={{ title: 'Create account' }} />
      <Stack.Screen name="forgot-password" options={{ title: 'Forgot password' }} />
      <Stack.Screen name="reset-password" options={{ title: 'New password' }} />
      <Stack.Screen name="phone" options={{ title: 'Phone number' }} />
      <Stack.Screen name="phone-verify" options={{ title: 'Enter code' }} />
    </Stack>
  );
}
