import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

/** In development, talk to the API on the same machine that serves the JS bundle (works on real phones too). */
function devApiUrl(): string {
  const hostUri = Constants.expoConfig?.hostUri; // e.g. "192.168.1.20:8081"
  const host = hostUri?.split(':')[0];
  if (host) return `http://${host}:4000`;
  return Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000';
}

const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();

export const API_URL = (configuredApiUrl || (__DEV__ ? devApiUrl() : 'https://api.example.com')).replace(/\/+$/, '');

/** Public website (GitHub Pages) with privacy policy, terms and invite pages. */
export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL?.trim() ?? '').replace(/\/+$/, '');

export const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ?? '';
export const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() ?? '';

/** Running inside the Expo Go app (no custom native code, no background location on iOS). */
export const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

export const links = {
  privacy: WEB_URL ? `${WEB_URL}/privacy.html` : '',
  terms: WEB_URL ? `${WEB_URL}/terms.html` : '',
  deleteAccount: WEB_URL ? `${WEB_URL}/delete-account.html` : '',
  invite: (code: string) => (WEB_URL ? `${WEB_URL}/join/?code=${encodeURIComponent(code)}` : ''),
};
