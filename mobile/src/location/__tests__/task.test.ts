import type { LocationObject } from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { readSharingEnabled } from '../prefs';
import { stopBackgroundUpdates } from '../tracking';
import { stopUploads, uploadLocations } from '../uploader';
import '../task';

jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));
jest.mock('../prefs', () => ({ readSharingEnabled: jest.fn() }));
jest.mock('../tracking', () => ({ stopBackgroundUpdates: jest.fn(async () => undefined) }));
jest.mock('../uploader', () => ({ uploadLocations: jest.fn(async () => undefined), stopUploads: jest.fn(async () => undefined) }));

type TaskBody = { data: { locations: LocationObject[] }; error: null };
const runTask = (TaskManager.defineTask as jest.Mock).mock.calls[0][1] as (body: TaskBody) => Promise<void>;
const delivery: TaskBody = {
  data: {
    locations: [
      {
        coords: { latitude: 1, longitude: 2, accuracy: 5, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
        timestamp: 1,
      },
    ],
  },
  error: null,
};
const enabled = readSharingEnabled as jest.Mock;

beforeEach(() => {
  enabled.mockReset();
  (uploadLocations as jest.Mock).mockClear();
  (stopUploads as jest.Mock).mockClear();
  (stopBackgroundUpdates as jest.Mock).mockClear();
});

describe('background location task', () => {
  it('uploads nothing and unregisters when the user stopped sharing before the app was closed', async () => {
    enabled.mockResolvedValue(false);
    await runTask(delivery);
    expect(uploadLocations).not.toHaveBeenCalled();
    expect(stopUploads).toHaveBeenCalled();
    expect(stopBackgroundUpdates).toHaveBeenCalled();
  });

  it('uploads while sharing is on, and only skips a delivery when the choice cannot be read', async () => {
    enabled.mockResolvedValueOnce(true).mockResolvedValueOnce(null);
    await runTask(delivery);
    await runTask(delivery);
    expect(uploadLocations).toHaveBeenCalledTimes(1);
    expect(stopBackgroundUpdates).not.toHaveBeenCalled();
  });
});
