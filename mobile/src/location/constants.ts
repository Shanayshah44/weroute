export const LOCATION_TASK = 'weroute-location-updates';

/** Never upload more often than this. Also the retry pace while offline. */
export const MIN_UPLOAD_INTERVAL_MS = 4_000;

/** Upload once the position moved at least this far (or the fix's accuracy radius, if larger) since the last upload. */
export const MIN_MOVE_M = 10;

/** Upload at least this often while sharing, so a parked member still shows as live to the group. */
export const KEEPALIVE_MS = 60_000;

/** Fixes worse than this are useless on a map and are dropped. */
export const MAX_ACCEPTABLE_ACCURACY_M = 2_000;
