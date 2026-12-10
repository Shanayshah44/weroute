import * as Location from 'expo-location';
import { startBackgroundUpdates } from '../tracking';

jest.mock('../../config', () => ({ isExpoGo: false }));
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3, High: 4 },
  ActivityType: { AutomotiveNavigation: 2 },
  startLocationUpdatesAsync: jest.fn(async () => undefined),
  hasStartedLocationUpdatesAsync: jest.fn(async () => true),
  hasServicesEnabledAsync: jest.fn(async () => true),
}));

describe('background tracking', () => {
  it('registers again once Location is switched back on (Android requests nothing while it is off)', async () => {
    const services = Location.hasServicesEnabledAsync as jest.Mock;
    services.mockResolvedValue(false);
    await startBackgroundUpdates('high');
    services.mockResolvedValue(true);
    await startBackgroundUpdates('high');
    await startBackgroundUpdates('high'); // registered while on: no needless restart
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(2);
  });
});
