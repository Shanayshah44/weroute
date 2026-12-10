import * as Location from 'expo-location';
import { isExpoGo } from '../config';
import { LOCATION_TASK } from './constants';
import type { AccuracyProfile } from './prefs';

/**
 * Background (OS-managed) tracking options.
 *
 * There is deliberately no distance filter: both platforms then keep delivering fixes on a fixed cadence even
 * while the phone is parked, and the uploader decides what to send (see uploader.ts). Relying on JS timers for a
 * "still here" heartbeat would not work, because Android pauses them in the background.
 */
function taskOptions(profile: AccuracyProfile): Location.LocationTaskOptions {
  const high = profile === 'high';
  return {
    accuracy: high ? Location.Accuracy.High : Location.Accuracy.Balanced,
    // Android: one fix every 5 s (high) / 20 s (battery saver). iOS reports as fixes arrive.
    timeInterval: high ? 5_000 : 20_000,
    distanceInterval: 0,
    // Background batching. Both platforms report a batch only when BOTH thresholds are met, so the distance
    // must stay 0 (a parked phone would otherwise never report). Slightly below timeInterval so every Android fix
    // is reported.
    deferredUpdatesInterval: high ? 4_000 : 15_000,
    deferredUpdatesDistance: 0,
    activityType: Location.ActivityType.AutomotiveNavigation,
    pausesUpdatesAutomatically: false,
    // iOS blue status-bar pill: tells the user sharing is on (required for "While Using" background updates).
    showsBackgroundLocationIndicator: true,
    // Android foreground service: keeps updates flowing in the background without the "Allow all the time"
    // permission, and tells the user that sharing is on.
    foregroundService: {
      notificationTitle: 'WeRoute is sharing your location',
      notificationBody: 'Your groups can see where you are. Open WeRoute to stop sharing.',
      notificationColor: '#0B5FFF',
      killServiceOnDestroy: false,
    },
  };
}

/** Profile the updates were (re)registered with in this JS context, to avoid needless restarts. */
let startedProfile: AccuracyProfile | null = null;

export async function isBackgroundUpdating(): Promise<boolean> {
  try {
    return await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    return false;
  }
}

/**
 * Starts OS-managed location updates delivered to the background task. Must be called while the app is in the
 * foreground (Android only allows starting the location foreground service then). Returns false when
 * unsupported (e.g. Expo Go), so callers can fall back to foreground-only tracking.
 */
export async function startBackgroundUpdates(profile: AccuracyProfile): Promise<boolean> {
  if (isExpoGo) return false;
  // Re-register once per app launch anyway, so updated options from a new app version take effect.
  if (startedProfile === profile && (await isBackgroundUpdating())) return true;
  try {
    const servicesBefore = await locationServicesEnabled();
    await Location.startLocationUpdatesAsync(LOCATION_TASK, taskOptions(profile));
    // Android requests no updates if Location is off at registration and doesn't retry when it's turned back on,
    // so only remember registrations made while it was on; otherwise the next check registers again.
    startedProfile = servicesBefore && (await locationServicesEnabled()) ? profile : null;
    return true;
  } catch (err) {
    console.warn('[location] background updates unavailable:', err);
    return false;
  }
}

export async function stopBackgroundUpdates(): Promise<void> {
  startedProfile = null;
  if (await isBackgroundUpdating()) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);
  }
}

export async function locationServicesEnabled(): Promise<boolean> {
  try {
    return await Location.hasServicesEnabledAsync();
  } catch {
    return true;
  }
}

/** Foreground-only fallback (Expo Go). Same idea: steady cadence, the uploader filters. */
export const foregroundWatchOptions = (profile: AccuracyProfile): Location.LocationOptions => ({
  accuracy: profile === 'high' ? Location.Accuracy.High : Location.Accuracy.Balanced,
  timeInterval: profile === 'high' ? 5_000 : 20_000,
  distanceInterval: 0,
});
