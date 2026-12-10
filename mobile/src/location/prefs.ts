import AsyncStorage from '@react-native-async-storage/async-storage';

export type AccuracyProfile = 'high' | 'balanced';

export interface SharingPrefs {
  /** The user wants to share their location (master switch). */
  enabled: boolean;
  profile: AccuracyProfile;
  /** The in-app location disclosure was shown and accepted. */
  disclosureAccepted: boolean;
  /** iOS: the upgrade to "Always" location access was requested once (iOS won't show the prompt again anyway). */
  alwaysAsked: boolean;
  /** Android 13+: the notification permission was requested once. */
  notificationsAsked: boolean;
  /** Android: the battery-optimisation tip was shown once. */
  batteryTipShown: boolean;
}

const KEY = 'weroute.sharingPrefs.v1';
const DEFAULTS: SharingPrefs = {
  enabled: false,
  profile: 'high',
  disclosureAccepted: false,
  alwaysAsked: false,
  notificationsAsked: false,
  batteryTipShown: false,
};

function parse(raw: string | null): SharingPrefs {
  if (!raw) return DEFAULTS;
  try {
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<SharingPrefs>) };
  } catch {
    return DEFAULTS;
  }
}

export async function loadPrefs(): Promise<SharingPrefs> {
  try {
    return parse(await AsyncStorage.getItem(KEY));
  } catch {
    return DEFAULTS;
  }
}

/** For the background task: whether the user still wants to share, or null when storage can't be read right now. */
export async function readSharingEnabled(): Promise<boolean | null> {
  try {
    return parse(await AsyncStorage.getItem(KEY)).enabled;
  } catch {
    return null;
  }
}

// Writes run one at a time: overlapping read-modify-writes would otherwise undo each other (e.g. a "stop sharing"
// overwritten by a concurrent profile change).
let writes: Promise<unknown> = Promise.resolve();

export function savePrefs(patch: Partial<SharingPrefs>): Promise<SharingPrefs> {
  const result = writes.then(async () => {
    const next = { ...(await loadPrefs()), ...patch };
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    return next;
  });
  writes = result.catch(() => undefined);
  return result;
}

/** On sign-out: stop sharing but remember the one-time prompts that were already shown on this device. */
export async function resetPrefsForSignOut(): Promise<void> {
  await savePrefs({ enabled: false });
}
