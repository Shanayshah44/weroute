import { Platform } from 'react-native';
import { GOOGLE_IOS_CLIENT_ID, GOOGLE_WEB_CLIENT_ID, isExpoGo } from '../config';

/** Google needs the web client ID (token audience) and, on iOS, the iOS client ID. */
export const googleConfigured =
  !isExpoGo && GOOGLE_WEB_CLIENT_ID !== '' && (Platform.OS !== 'ios' || GOOGLE_IOS_CLIENT_ID !== '');

let configured = false;

// Loaded lazily: the native module does not exist in Expo Go and importing it there would crash.
async function load() {
  const mod = await import('@react-native-google-signin/google-signin');
  if (!configured) {
    mod.GoogleSignin.configure({
      webClientId: GOOGLE_WEB_CLIENT_ID,
      iosClientId: GOOGLE_IOS_CLIENT_ID || undefined,
    });
    configured = true;
  }
  return mod;
}

/** Opens the Google account picker. Resolves with an ID token, or null if the user cancelled. */
export async function getGoogleIdToken(): Promise<string | null> {
  if (!googleConfigured) throw new Error('Google sign-in is not set up in this build.');
  const { GoogleSignin, isSuccessResponse, isErrorWithCode, statusCodes } = await load();
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) return null;
    if (!response.data.idToken) {
      throw new Error('Google did not return an ID token. Check EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID.');
    }
    return response.data.idToken;
  } catch (err) {
    if (isErrorWithCode(err)) {
      if (err.code === statusCodes.SIGN_IN_CANCELLED || err.code === statusCodes.IN_PROGRESS) return null;
      if (err.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        throw new Error('Google Play services are missing or out of date on this device.');
      }
    }
    throw err;
  }
}

/** Clears the cached Google account so the picker shows again next time. */
export async function googleSignOut(): Promise<void> {
  if (!googleConfigured) return;
  try {
    const { GoogleSignin } = await load();
    await GoogleSignin.signOut();
  } catch {
    // Not signed in with Google – nothing to do.
  }
}
