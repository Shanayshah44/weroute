import type { LocationObject } from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { LOCATION_TASK } from './constants';
import { readSharingEnabled } from './prefs';
import { stopBackgroundUpdates } from './tracking';
import { stopUploads, uploadLocations } from './uploader';

// Must run at module scope (imported from the app entry point): when the OS wakes the app in the
// background to deliver locations, no React components are mounted.
try {
  TaskManager.defineTask<{ locations: LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
    if (error) {
      console.warn('[location task]', error.message);
      return;
    }
    if (!data?.locations?.length) return;
    // This may be a fresh JavaScript context (the app was closed) and the user may have tapped "Stop sharing"
    // just before, while the OS task was still registered: the saved choice always wins.
    const enabled = await readSharingEnabled();
    if (enabled === false) {
      await stopUploads();
      await stopBackgroundUpdates();
      return;
    }
    // Storage unreadable for now (e.g. iPhone restarted and not unlocked yet): skip this delivery.
    if (enabled === null) return;
    await uploadLocations(data.locations);
  });
} catch (err) {
  // Task manager is unavailable in some environments (e.g. tests); foreground sharing still works.
  console.warn('[location task] could not be registered:', err);
}
