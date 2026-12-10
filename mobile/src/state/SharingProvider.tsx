import * as Location from 'expo-location';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { AppState, Platform } from 'react-native';
import { locationsApi } from '../api/endpoints';
import {
  getLocationPermission,
  isBatteryOptimized,
  requestAlwaysPermission,
  requestLocationPermission,
  requestNotificationPermission,
  type LocationPermission,
} from '../location/permissions';
import { loadPrefs, savePrefs, type AccuracyProfile, type SharingPrefs } from '../location/prefs';
import {
  foregroundWatchOptions,
  isBackgroundUpdating,
  locationServicesEnabled,
  startBackgroundUpdates,
  stopBackgroundUpdates,
} from '../location/tracking';
import {
  getUploadStatus,
  resetUploadStatus,
  resumeUploads,
  stopUploads,
  subscribeUploadStatus,
  uploadLocations,
  type UploadStatus,
} from '../location/uploader';
import { useGroups } from './GroupsProvider';

/** off = not sending; background = OS-managed (keeps going in background); foreground = only while app is open. */
export type SharingMode = 'off' | 'background' | 'foreground';

export type StartResult =
  | 'started'
  | 'needs_disclosure'
  | 'permission_denied'
  | 'permission_blocked'
  | 'services_disabled'
  | 'no_groups';

export interface StartOptions {
  /** Pass the server's fresh answer (e.g. `sharingGroups > 0` after enabling a group) instead of the cached list. */
  sharingGroupsKnown?: boolean;
}

interface SharingContextValue {
  prefs: SharingPrefs | null;
  mode: SharingMode;
  permission: LocationPermission | null;
  servicesEnabled: boolean;
  /** Android: battery usage is "Optimized", which lets some phones stop background sharing. */
  batteryOptimized: boolean;
  upload: UploadStatus;
  /** Ask to start sharing; returns what the UI should do next. */
  start(options?: StartOptions): Promise<StartResult>;
  /** Called by the disclosure screen once the user agreed. */
  acceptDisclosure(): Promise<StartResult>;
  stop(): Promise<void>;
  setProfile(profile: AccuracyProfile): Promise<void>;
  recheck(): Promise<void>;
}

const SharingContext = createContext<SharingContextValue | null>(null);

export function SharingProvider({ children }: PropsWithChildren) {
  const { groups, hasSharingGroups, refresh: refreshGroups } = useGroups();
  const [prefs, setPrefs] = useState<SharingPrefs | null>(null);
  const [mode, setMode] = useState<SharingMode>('off');
  const [permission, setPermission] = useState<LocationPermission | null>(null);
  const [servicesEnabled, setServicesEnabled] = useState(true);
  const [batteryOptimized, setBatteryOptimized] = useState(false);
  const [upload, setUpload] = useState<UploadStatus>(getUploadStatus());
  const groupsKnown = groups !== null;

  // Latest values for async flows (closures would otherwise see stale renders).
  const hasGroupsRef = useRef(hasSharingGroups);
  const groupsKnownRef = useRef(groupsKnown);
  useEffect(() => {
    hasGroupsRef.current = hasSharingGroups;
    groupsKnownRef.current = groupsKnown;
  }, [hasSharingGroups, groupsKnown]);

  /**
   * Whether anyone can see us. Until the group list has loaded (e.g. the app started offline, or iOS relaunched
   * it in the background) we keep sharing: the server ignores positions nobody can see and tells the uploader
   * to stop, so being optimistic never exposes a location.
   */
  const canBeSeen = useCallback(
    (options?: StartOptions) => options?.sharingGroupsKnown ?? (groupsKnownRef.current ? hasGroupsRef.current : true),
    [],
  );

  /** Bumped by stop(): reconciliations started earlier must not (re)start tracking afterwards. */
  const generation = useRef(0);
  /** Reconciliations run one at a time, in order. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** Eligibility passed to start() that must survive the trip through the disclosure screen. */
  const pendingKnown = useRef<boolean | undefined>(undefined);

  /** Brings the OS tracking state in line with: user intent + permission + whether anyone can see us. */
  const runReconcile = useCallback(
    async (options?: StartOptions) => {
      const gen = generation.current;
      const current = await loadPrefs();
      const perm = await getLocationPermission();
      const services = await locationServicesEnabled();
      setPrefs(current);
      setPermission(perm);
      setServicesEnabled(services);
      setBatteryOptimized(await isBatteryOptimized());

      if (!(current.enabled && canBeSeen(options) && perm.state === 'granted')) {
        await stopUploads();
        await stopBackgroundUpdates();
        setMode('off');
        return;
      }
      // Android only allows starting the location foreground service while the app is visible. In the
      // background the already-running OS task keeps going on its own.
      if (AppState.currentState !== 'active') {
        setMode((await isBackgroundUpdating()) ? 'background' : 'off');
        return;
      }
      if (gen !== generation.current) return;
      resetUploadStatus();
      resumeUploads();
      const background = await startBackgroundUpdates(current.profile);
      if (gen !== generation.current) {
        // Stopped while starting: undo.
        await stopUploads();
        await stopBackgroundUpdates();
        return;
      }
      setMode(background ? 'background' : 'foreground');
    },
    [canBeSeen],
  );

  const reconcile = useCallback(
    (options?: StartOptions) => {
      const next = queue.current
        .then(() => runReconcile(options))
        .catch((err: unknown) => console.warn('[sharing] reconcile failed', err));
      queue.current = next;
      return next;
    },
    [runReconcile],
  );

  // Re-evaluate whenever eligibility changes (the refs above are updated first, effects run in order).
  useEffect(() => {
    void reconcile();
  }, [reconcile, groupsKnown, hasSharingGroups]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void reconcile();
    });
    // Android: switching Location on from the notification shade doesn't change AppState, but closing the shade
    // gives the window focus back.
    const focusSub = Platform.OS === 'android' ? AppState.addEventListener('focus', () => void reconcile()) : null;
    const off = subscribeUploadStatus((s) => {
      setUpload(s);
      // The server says nobody can see us any more (removed from a group, group ended, ...).
      if (s.stoppedReason === 'no_groups') {
        setMode('off');
        void refreshGroups();
      }
    });
    return () => {
      sub.remove();
      focusSub?.remove();
      off();
    };
  }, [reconcile, refreshGroups]);

  // Fallback when background updates are unavailable (e.g. Expo Go): track only while the app is open.
  useEffect(() => {
    if (mode !== 'foreground' || !prefs) return;
    let subscription: Location.LocationSubscription | null = null;
    let cancelled = false;
    const startWatching = async () => {
      if (subscription || AppState.currentState !== 'active') return;
      try {
        const sub = await Location.watchPositionAsync(foregroundWatchOptions(prefs.profile), (loc) => void uploadLocations([loc]));
        if (cancelled) sub.remove();
        else subscription = sub;
      } catch (err) {
        console.warn('[location] watchPosition failed', err);
      }
    };
    const stopWatching = () => {
      subscription?.remove();
      subscription = null;
    };
    void startWatching();
    const appSub = AppState.addEventListener('change', (s) => (s === 'active' ? void startWatching() : stopWatching()));
    return () => {
      cancelled = true;
      appSub.remove();
      stopWatching();
    };
  }, [mode, prefs]);

  const begin = useCallback(
    async (hasGroups: boolean): Promise<StartResult> => {
      if (!hasGroups) return 'no_groups';
      let perm = await getLocationPermission();
      // iOS shows the location prompt again only after an "Allow Once" grant expired, and ignores requests for
      // "Always" during such a grant, so an earlier "Always" request may be repeated after a fresh prompt.
      const promptedNow = perm.state !== 'granted';
      if (perm.state !== 'granted') {
        if (perm.state === 'blocked') {
          setPermission(perm);
          return 'permission_blocked';
        }
        perm = await requestLocationPermission();
        setPermission(perm);
        if (perm.state !== 'granted') return perm.state === 'blocked' ? 'permission_blocked' : 'permission_denied';
      }
      if (!(await locationServicesEnabled())) {
        if (Platform.OS === 'android') await Location.enableNetworkProviderAsync().catch(() => undefined);
        if (!(await locationServicesEnabled())) {
          setServicesEnabled(false);
          return 'services_disabled';
        }
      }
      // One-time prompts that make background sharing more robust. Sharing works even if they are declined.
      let current = await loadPrefs();
      if (Platform.OS === 'ios' && !perm.always && (promptedNow || !current.alwaysAsked)) {
        current = await savePrefs({ alwaysAsked: true });
        setPermission(await requestAlwaysPermission());
      }
      if (Platform.OS === 'android' && !current.notificationsAsked) {
        current = await savePrefs({ notificationsAsked: true });
        await requestNotificationPermission();
      }
      setPrefs(await savePrefs({ enabled: true }));
      await reconcile({ sharingGroupsKnown: true });
      return 'started';
    },
    [reconcile],
  );

  const start = useCallback(
    async (options?: StartOptions): Promise<StartResult> => {
      const hasGroups = canBeSeen(options);
      if (!hasGroups) return 'no_groups';
      // Always explain what is shared before the first permission request (store policy + trust).
      if (!(await loadPrefs()).disclosureAccepted) {
        pendingKnown.current = options?.sharingGroupsKnown;
        return 'needs_disclosure';
      }
      return begin(hasGroups);
    },
    [begin, canBeSeen],
  );

  const acceptDisclosure = useCallback(async () => {
    setPrefs(await savePrefs({ disclosureAccepted: true }));
    const known = pendingKnown.current;
    pendingKnown.current = undefined;
    return begin(canBeSeen({ sharingGroupsKnown: known }));
  }, [begin, canBeSeen]);

  const stop = useCallback(async () => {
    generation.current += 1;
    // Drop the queued fix and any late OS delivery right away (awaited below).
    const uploadsStopped = stopUploads();
    setPrefs(await savePrefs({ enabled: false }));
    // Let a running reconciliation finish – it sees the new generation and won't start anything.
    await queue.current;
    await uploadsStopped;
    await stopBackgroundUpdates();
    setMode('off');
    // Only now remove my marker everywhere: nothing can re-publish it afterwards.
    await locationsApi.clear().catch(() => undefined);
  }, []);

  const setProfile = useCallback(
    async (profile: AccuracyProfile) => {
      setPrefs(await savePrefs({ profile }));
      await reconcile();
    },
    [reconcile],
  );

  const recheck = useCallback(() => reconcile(), [reconcile]);

  const value = useMemo<SharingContextValue>(
    () => ({
      prefs,
      mode,
      permission,
      servicesEnabled,
      batteryOptimized,
      upload,
      start,
      acceptDisclosure,
      stop,
      setProfile,
      recheck,
    }),
    [prefs, mode, permission, servicesEnabled, batteryOptimized, upload, start, acceptDisclosure, stop, setProfile, recheck],
  );
  return <SharingContext value={value}>{children}</SharingContext>;
}

export function useSharing(): SharingContextValue {
  const ctx = use(SharingContext);
  if (!ctx) throw new Error('useSharing must be used inside <SharingProvider>');
  return ctx;
}
