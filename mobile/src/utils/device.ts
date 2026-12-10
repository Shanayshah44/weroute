import * as Device from 'expo-device';
import { getLocales } from 'expo-localization';
import { Platform } from 'react-native';
import type { DeviceInfo } from '../api/types';

/** Shown in "Signed-in devices" so people can recognise and revoke sessions. */
export function deviceInfo(): DeviceInfo {
  const name = [Device.manufacturer, Device.modelName].filter(Boolean).join(' ') || Device.deviceName || undefined;
  return {
    name: name?.slice(0, 100),
    platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'other',
  };
}

export function deviceRegion(): string | undefined {
  const region = getLocales()[0]?.regionCode;
  return region && /^[A-Z]{2}$/.test(region) ? region : undefined;
}

export function usesImperialUnits(): boolean {
  const system = getLocales()[0]?.measurementSystem;
  return system === 'us' || system === 'uk';
}
