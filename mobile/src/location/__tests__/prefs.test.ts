import { loadPrefs, savePrefs } from '../prefs';

const mockStorage = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockStorage.get(key) ?? null,
    setItem: async (key: string, value: string) => void mockStorage.set(key, value),
  },
}));

describe('sharing preferences', () => {
  it('overlapping changes never undo "stop sharing"', async () => {
    await savePrefs({ enabled: true });
    await Promise.all([savePrefs({ profile: 'balanced' }), savePrefs({ enabled: false }), savePrefs({ batteryTipShown: true })]);
    expect(await loadPrefs()).toMatchObject({ enabled: false, profile: 'balanced', batteryTipShown: true });
  });
});
