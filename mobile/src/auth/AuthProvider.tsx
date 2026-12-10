import { createContext, use, useCallback, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { onSessionExpired } from '../api/client';
import { authApi, locationsApi, meApi } from '../api/endpoints';
import type { AuthResult, User } from '../api/types';
import { resetPrefsForSignOut } from '../location/prefs';
import { stopBackgroundUpdates } from '../location/tracking';
import { stopUploads } from '../location/uploader';
import { realtime } from '../realtime/client';
import { errorMessage, isApiError } from '../utils/errors';
import { googleSignOut } from './google';
import { tokenStore } from './tokenStore';

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; user: User }
  | { status: 'error'; message: string };

interface AuthContextValue {
  state: AuthState;
  /** Store tokens + user after any successful sign-in / sign-up. */
  completeSignIn(result: AuthResult): Promise<void>;
  setUser(user: User): void;
  refreshUser(): Promise<void>;
  signOut(): Promise<void>;
  signOutEverywhere(): Promise<void>;
  deleteAccount(): Promise<void>;
  retry(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function stopSharingLocally(): Promise<void> {
  await stopUploads();
  await stopBackgroundUpdates().catch(() => undefined);
  await resetPrefsForSignOut().catch(() => undefined);
}

/**
 * Restores the stored session. `onCached` receives the cached profile right away (works offline);
 * resolves with the final state, or null when nothing should change (e.g. the session expired and the
 * expiry listener already signed out).
 */
async function restoreSession(onCached: (user: User) => void): Promise<AuthState | null> {
  const { refreshToken } = await tokenStore.load(true);
  if (!refreshToken) {
    await stopSharingLocally();
    return { status: 'signedOut' };
  }
  const cached = await tokenStore.loadUser();
  if (cached) onCached(cached);
  try {
    const { user } = await meApi.get();
    await tokenStore.saveUser(user);
    return { status: 'signedIn', user };
  } catch (err) {
    if (isApiError(err) && err.status === 401) return null;
    return cached ? null : { status: 'error', message: errorMessage(err) };
  }
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const finishSignOut = useCallback(async () => {
    realtime.stop();
    await stopSharingLocally();
    await tokenStore.clear();
    await googleSignOut();
    setState({ status: 'signedOut' });
  }, []);

  const bootstrap = useCallback(() => {
    let cancelled = false;
    restoreSession((user) => !cancelled && setState({ status: 'signedIn', user }))
      .then((next) => {
        if (!cancelled && next) setState(next);
      })
      .catch((err: unknown) => !cancelled && setState({ status: 'error', message: errorMessage(err) }));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const off = onSessionExpired(() => void finishSignOut());
    const cancel = bootstrap();
    return () => {
      cancel();
      off();
    };
  }, [bootstrap, finishSignOut]);

  // The background location task runs in its own JS context and may have ended the session while we
  // were away (e.g. revoked from another device): re-check stored tokens when the app comes back.
  const signedIn = state.status === 'signedIn';
  useEffect(() => {
    if (!signedIn) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      void tokenStore.load(true).then((t) => {
        if (!t.refreshToken) void finishSignOut();
      });
    });
    return () => sub.remove();
  }, [signedIn, finishSignOut]);

  const completeSignIn = useCallback(async (result: AuthResult) => {
    await tokenStore.save(result.tokens);
    await tokenStore.saveUser(result.user);
    setState({ status: 'signedIn', user: result.user });
  }, []);

  const setUser = useCallback((user: User) => {
    void tokenStore.saveUser(user);
    setState({ status: 'signedIn', user });
  }, []);

  const refreshUser = useCallback(async () => {
    const { user } = await meApi.get();
    setUser(user);
  }, [setUser]);

  const signOut = useCallback(async () => {
    // Stop tracking first, then remove my marker from every map and end this session on the server.
    await stopSharingLocally();
    await locationsApi.clear().catch(() => undefined);
    const { refreshToken } = await tokenStore.load();
    if (refreshToken) await authApi.signOut(refreshToken).catch(() => undefined);
    await finishSignOut();
  }, [finishSignOut]);

  const signOutEverywhere = useCallback(async () => {
    await stopSharingLocally();
    await locationsApi.clear().catch(() => undefined);
    await authApi.signOutAll();
    await finishSignOut();
  }, [finishSignOut]);

  const deleteAccount = useCallback(async () => {
    await stopSharingLocally();
    await meApi.deleteAccount();
    await finishSignOut();
  }, [finishSignOut]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      completeSignIn,
      setUser,
      refreshUser,
      signOut,
      signOutEverywhere,
      deleteAccount,
      retry: () => {
        setState({ status: 'loading' });
        bootstrap();
      },
    }),
    [state, completeSignIn, setUser, refreshUser, signOut, signOutEverywhere, deleteAccount, bootstrap],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const ctx = use(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** For screens that only render when signed in. */
export function useUser(): User {
  const { state } = useAuth();
  if (state.status !== 'signedIn') throw new Error('useUser requires a signed-in user');
  return state.user;
}
