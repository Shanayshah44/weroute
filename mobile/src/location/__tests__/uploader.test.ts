import type { LocationObject } from 'expo-location';
import { ApiError } from '../../api/client';
import { KEEPALIVE_MS, MIN_UPLOAD_INTERVAL_MS } from '../constants';
import { getUploadStatus, pickBest, resumeUploads, stopUploads, toPoint, uploadLocations } from '../uploader';

// jest.mock calls are hoisted above the imports by babel-jest. The `mock…` values live in this file, so modules
// loaded again in an isolated registry (a "fresh JavaScript context", see below) share them.
const mockUpdate = jest.fn();
const mockStop = jest.fn(async () => undefined);
const mockStorage = new Map<string, string>();
jest.mock('../../api/endpoints', () => ({ locationsApi: { update: (...args: unknown[]) => mockUpdate(...args) } }));
jest.mock('../tracking', () => ({ stopBackgroundUpdates: () => mockStop() }));
jest.mock('expo-battery', () => ({ getBatteryLevelAsync: jest.fn(async () => 0.42) }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockStorage.get(key) ?? null,
    setItem: async (key: string, value: string) => void mockStorage.set(key, value),
    removeItem: async (key: string) => void mockStorage.delete(key),
  },
}));

const update = mockUpdate;
const stop = mockStop;

/** The uploader as loaded by a new JavaScript context (e.g. Android running the task while the app is closed). */
function freshContext(): typeof import('../uploader') {
  let mod: typeof import('../uploader') | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a synchronous require
    mod = require('../uploader') as typeof import('../uploader');
  });
  return mod!;
}

const BASE_LAT = 12.9716;
/** ~11 m per 0.0001° of latitude. */
const metersNorth = (m: number) => BASE_LAT + m / 111_195;

let clock = 1_000_000;
function advance(ms: number) {
  clock += ms;
  (Date.now as jest.Mock).mockReturnValue(clock);
}

function loc(lat: number, timestamp = clock, accuracy: number | null = 5): LocationObject {
  return {
    coords: { latitude: lat, longitude: 77.5946, accuracy, altitude: null, altitudeAccuracy: null, heading: -1, speed: -1 },
    timestamp,
  };
}

const sentLatitudes = () => update.mock.calls.map(([body]) => body.points[0].lat as number);

beforeEach(() => {
  update.mockReset();
  update.mockResolvedValue({ accepted: 1, sharingGroups: 1 });
  stop.mockClear();
  clock += 10 * 60_000;
  jest.spyOn(Date, 'now').mockReturnValue(clock);
  resumeUploads(); // fresh start for every test (earlier tests stop sharing)
});

afterEach(() => jest.restoreAllMocks());

describe('location uploader', () => {
  it('picks the newest fix and ignores wildly inaccurate ones', () => {
    const best = pickBest([loc(1, 100), loc(2, 300, 5_000), loc(3, 200)]);
    expect(best?.coords.latitude).toBe(3);
    expect(pickBest([loc(1, 100, 9_999)])).toBeNull();
  });

  it('drops invalid heading/speed values reported by the OS', () => {
    expect(toPoint(loc(1, 123))).toMatchObject({ heading: null, speed: null, recordedAt: 123, mocked: false });
  });

  it('sends the newest point together with the battery level', async () => {
    await uploadLocations([loc(metersNorth(0), clock - 2000), loc(metersNorth(5), clock - 1000)]);
    expect(update).toHaveBeenCalledWith({ points: [expect.objectContaining({ lat: metersNorth(5) })], battery: 42 });
    expect(getUploadStatus()).toMatchObject({ sharingGroups: 1, lastError: null });
  });

  it('uploads while moving, but never more often than the minimum interval', async () => {
    await uploadLocations([loc(metersNorth(0))]);
    advance(MIN_UPLOAD_INTERVAL_MS / 2);
    await uploadLocations([loc(metersNorth(50))]); // too soon – kept as pending
    advance(MIN_UPLOAD_INTERVAL_MS);
    await uploadLocations([loc(metersNorth(100))]);
    expect(sentLatitudes()).toEqual([metersNorth(0), metersNorth(100)]);
  });

  it('while parked, only sends a keep-alive once a minute', async () => {
    await uploadLocations([loc(metersNorth(0))]);
    for (let i = 0; i < 5; i++) {
      advance(10_000);
      await uploadLocations([loc(metersNorth(2))]); // GPS jitter, not movement
    }
    expect(update).toHaveBeenCalledTimes(1);
    advance(KEEPALIVE_MS);
    await uploadLocations([loc(metersNorth(1))]);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('ignores movement smaller than the fix accuracy', async () => {
    await uploadLocations([loc(metersNorth(0), clock, 40)]);
    advance(10_000);
    await uploadLocations([loc(metersNorth(25), clock, 40)]);
    expect(update).toHaveBeenCalledTimes(1);
    advance(10_000);
    await uploadLocations([loc(metersNorth(80), clock, 40)]);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('stops tracking when no group can see the user any more', async () => {
    update.mockResolvedValue({ accepted: 0, sharingGroups: 0 });
    await uploadLocations([loc(metersNorth(0))]);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(getUploadStatus().stoppedReason).toBe('no_groups');
    advance(KEEPALIVE_MS);
    await uploadLocations([loc(metersNorth(500))]);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('stops tracking when the session has ended', async () => {
    update.mockRejectedValue(new ApiError(401, 'signed_out', 'Please sign in again.'));
    await uploadLocations([loc(metersNorth(0))]);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(getUploadStatus().stoppedReason).toBe('signed_out');
  });

  it('keeps the newest fix after a network error and retries it with the next delivery', async () => {
    update.mockRejectedValueOnce(new ApiError(0, 'network_error', 'offline'));
    await uploadLocations([loc(metersNorth(30))]);
    expect(stop).not.toHaveBeenCalled();
    expect(getUploadStatus().lastError).toBe('offline');

    advance(MIN_UPLOAD_INTERVAL_MS);
    await uploadLocations([loc(metersNorth(10), clock - 60_000)]); // an older fix arrives late
    expect(sentLatitudes()).toEqual([metersNorth(30), metersNorth(30)]);
  });

  it('after "stop sharing" drops the queued fix and late deliveries, and sends right away when resumed', async () => {
    await uploadLocations([loc(metersNorth(0))]);
    advance(1_000);
    await uploadLocations([loc(metersNorth(40))]); // queued behind the minimum interval
    await stopUploads();
    advance(10_000);
    await uploadLocations([loc(metersNorth(80))]); // the OS delivered one more fix after stopping
    expect(update).toHaveBeenCalledTimes(1);

    resumeUploads();
    advance(1_000);
    await uploadLocations([loc(metersNorth(0))]); // same place as the last upload, but sharing just restarted
    expect(sentLatitudes()).toEqual([metersNorth(0), metersNorth(0)]);
  });

  it('keeps the once-a-minute keep-alive when every delivery runs in a new JavaScript context', async () => {
    await freshContext().uploadLocations([loc(metersNorth(0))]);
    for (let i = 0; i < 3; i++) {
      advance(10_000);
      await freshContext().uploadLocations([loc(metersNorth(2))]); // parked: GPS jitter only
    }
    expect(update).toHaveBeenCalledTimes(1);
    advance(KEEPALIVE_MS);
    await freshContext().uploadLocations([loc(metersNorth(2))]);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('is not blocked by a saved upload from the future after the phone clock was set back', async () => {
    await uploadLocations([loc(metersNorth(0))]);
    advance(-3_600_000);
    await freshContext().uploadLocations([loc(metersNorth(0))]);
    expect(update).toHaveBeenCalledTimes(2);
  });
});
