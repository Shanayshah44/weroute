import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { realtime } from '../../realtime/client';
import { GroupsProvider } from '../../state/GroupsProvider';
import { SharingProvider } from '../../state/SharingProvider';
import { colors } from '../../theme';

export const unstable_settings = { initialRouteName: 'index' };

/** Live connection only while the app is visible; background location uses plain HTTP. */
function RealtimeLifecycle() {
  useEffect(() => {
    if (AppState.currentState === 'active') realtime.start();
    const sub = AppState.addEventListener('change', (s) => (s === 'active' ? realtime.start() : realtime.stop()));
    return () => {
      sub.remove();
      realtime.stop();
    };
  }, []);
  return null;
}

export default function AppLayout() {
  return (
    <GroupsProvider>
      <SharingProvider>
        <RealtimeLifecycle />
        <Stack
          screenOptions={{
            headerTintColor: colors.primary,
            headerTitleStyle: { color: colors.text },
            headerBackTitle: 'Back',
            contentStyle: { backgroundColor: colors.background },
          }}
        >
          <Stack.Screen name="index" options={{ title: 'Your groups' }} />
          <Stack.Screen name="create-group" options={{ title: 'New group', presentation: 'modal' }} />
          <Stack.Screen name="join-group" options={{ title: 'Join a group', presentation: 'modal' }} />
          <Stack.Screen name="group/[id]/index" options={{ title: '' }} />
          <Stack.Screen name="group/[id]/settings" options={{ title: 'Group settings' }} />
          <Stack.Screen name="profile" options={{ title: 'Profile & settings' }} />
          <Stack.Screen name="sessions" options={{ title: 'Signed-in devices' }} />
          <Stack.Screen name="change-password" options={{ title: 'Password' }} />
          <Stack.Screen name="location-disclosure" options={{ title: 'Location sharing', presentation: 'modal' }} />
          <Stack.Screen name="setup-profile" options={{ title: 'Your name', headerBackVisible: false, gestureEnabled: false }} />
        </Stack>
      </SharingProvider>
    </GroupsProvider>
  );
}
