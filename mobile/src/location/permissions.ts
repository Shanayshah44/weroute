import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import { Linking, PermissionsAndroid, Platform } from 'react-native';

export type PermissionState = 'granted' | 'denied' | 'blocked' | 'undetermined';

export interface LocationPermission {
  state: PermissionState;
  /** false when the user only allowed approximate location (Android "approximate" / iOS "Precise: Off"). */
  precise: boolean;
  /**
   * iOS: "Always" was granted, so iOS can relaunch WeRoute to keep sharing if it closed the app in the background.
   * Always true on Android, where the foreground service keeps sharing alive with "While using the app".
   */
  always: boolean;
}

function toPermission(res: Location.LocationPermissionResponse): LocationPermission {
  const precise = res.android?.accuracy !== 'coarse' && res.ios?.accuracy !== 'reduced';
  const always = Platform.OS !== 'ios' || res.ios?.scope === 'always';
  if (res.status === Location.PermissionStatus.GRANTED) return { state: 'granted', precise, always };
  if (res.status === Location.PermissionStatus.UNDETERMINED) return { state: 'undetermined', precise, always: false };
  return { state: res.canAskAgain ? 'denied' : 'blocked', precise, always: false };
}

export async function getLocationPermission(): Promise<LocationPermission> {
  try {
    return toPermission(await Location.getForegroundPermissionsAsync());
  } catch {
    return { state: 'undetermined', precise: true, always: false };
  }
}

export async function requestLocationPermission(): Promise<LocationPermission> {
  return toPermission(await Location.requestForegroundPermissionsAsync());
}

/**
 * iOS only: after "While Using" was granted, ask iOS to upgrade to "Always". Sharing in the background works
 * either way; "Always" additionally lets iOS relaunch WeRoute (e.g. after it was closed to free memory).
 */
export async function requestAlwaysPermission(): Promise<LocationPermission> {
  if (Platform.OS === 'ios') await Location.requestBackgroundPermissionsAsync().catch(() => undefined);
  return getLocationPermission();
}

/** Android 13+: lets the "WeRoute is sharing your location" notification appear. Sharing works either way. */
export async function requestNotificationPermission(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
  try {
    const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    if (!(await PermissionsAndroid.check(permission))) await PermissionsAndroid.request(permission);
  } catch {
    // Not critical.
  }
}

/** Android: "Optimized" battery usage lets some phone makers stop background apps, including sharing. */
export async function isBatteryOptimized(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    return await Battery.isBatteryOptimizationEnabledAsync();
  } catch {
    return false;
  }
}

export function openAppSettings(): void {
  void Linking.openSettings();
}
