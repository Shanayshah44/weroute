import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Dynamic Expo config. Values come from environment variables so secrets never live in the repo:
 *  - locally from mobile/.env (see .env.example)
 *  - on EAS Build from EAS environment variables (see README)
 * `eas init` saves the EAS project ID and owner in app.json (not secrets – commit it); they are kept below.
 *
 * APP_VARIANT=development|preview|production gives each build its own app id, so all three can
 * be installed side by side.
 */
const variant = process.env.APP_VARIANT ?? 'production';
const isDev = variant === 'development';
const isPreview = variant === 'preview';

// The app's ID on the stores. It can't be changed after the first store upload; androidPackage in
// docs/assets/config.js must match.
const baseId = process.env.APP_BUNDLE_ID ?? 'com.shanayshah.weroute';
const appId = isDev ? `${baseId}.dev` : isPreview ? `${baseId}.preview` : baseId;
const appName = isDev ? 'WeRoute Dev' : isPreview ? 'WeRoute Preview' : 'WeRoute';

// Reversed iOS client ID, e.g. com.googleusercontent.apps.1234-abcd (needed for Google Sign-In on iOS).
const googleIosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME;

/** EAS project link written to app.json by `eas init`; EAS_PROJECT_ID overrides it. */
function easExtra(config: Partial<ExpoConfig>) {
  const projectId = process.env.EAS_PROJECT_ID || config.extra?.eas?.projectId;
  return projectId ? { eas: { ...config.extra?.eas, projectId } } : {};
}

if (!isDev && !process.env.EXPO_PUBLIC_API_URL) {
  console.warn(
    `[app.config] EXPO_PUBLIC_API_URL is not set for the "${variant}" build. The app will not be able to reach your server. ` +
      'Set it (an https:// URL) in mobile/.env or as an EAS environment variable.',
  );
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: appName,
  slug: 'weroute',
  owner: process.env.EXPO_OWNER || config.owner,
  scheme: 'weroute',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: appId,
    supportsTablet: false,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: appId,
    adaptiveIcon: {
      backgroundColor: '#0B5FFF',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    // Location keeps flowing through a foreground service started from the app, so the
    // "all the time" permission (and Google Play's background-location review) is not needed.
    // Unused template permissions are removed too, so the store listing asks for as little as possible.
    blockedPermissions: [
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    'expo-router',
    'expo-status-bar',
    'expo-secure-store',
    'expo-localization',
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        imageWidth: 180,
        resizeMode: 'contain',
        backgroundColor: '#0B5FFF',
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'WeRoute shows you on your group map and, while you choose to share, sends your location to the members of your groups.',
        locationAlwaysAndWhenInUsePermission:
          'Choose "Always" so your group keeps seeing you even if iOS closes WeRoute in the background. Your location is only shared while sharing is turned on in WeRoute.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: true,
        // Monochrome icon for the "WeRoute is sharing your location" notification (Android tints it).
        androidForegroundServiceIcon: './assets/notification-icon.png',
      },
    ],
    // Maps: Apple Maps on iOS through react-native-maps; Android uses MapLibre with free OpenFreeMap tiles (no API
    // key). react-native.config.js links each library only on the platform that uses it.
    'react-native-maps',
    ...(googleIosUrlScheme
      ? [['@react-native-google-signin/google-signin', { iosUrlScheme: googleIosUrlScheme }] as [string, object]]
      : []),
  ],
  extra: {
    ...config.extra,
    ...easExtra(config),
  },
});
