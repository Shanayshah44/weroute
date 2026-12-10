import * as SecureStore from 'expo-secure-store';
import type { TokenPair, User } from '../api/types';

const KEYS = {
  accessToken: 'weroute.accessToken',
  accessTokenExpiresAt: 'weroute.accessTokenExpiresAt',
  refreshToken: 'weroute.refreshToken',
  user: 'weroute.user',
} as const;

// Readable after the first unlock so the background location task works while the phone is locked;
// never migrated to another device through backups.
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export interface StoredTokens {
  accessToken: string | null;
  accessTokenExpiresAt: number;
  refreshToken: string | null;
}

let cache: StoredTokens | null = null;

async function read(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key, OPTIONS);
  } catch {
    return null;
  }
}

async function write(key: string, value: string | null): Promise<void> {
  if (value === null) await SecureStore.deleteItemAsync(key, OPTIONS);
  else await SecureStore.setItemAsync(key, value, OPTIONS);
}

export const tokenStore = {
  /** `fresh` bypasses the in-memory cache (another JS context – e.g. the background task – may have rotated tokens). */
  async load(fresh = false): Promise<StoredTokens> {
    if (cache && !fresh) return cache;
    const [accessToken, expiresAt, refreshToken] = await Promise.all([
      read(KEYS.accessToken),
      read(KEYS.accessTokenExpiresAt),
      read(KEYS.refreshToken),
    ]);
    cache = { accessToken, accessTokenExpiresAt: expiresAt ? Number(expiresAt) : 0, refreshToken };
    return cache;
  },

  async save(tokens: TokenPair): Promise<void> {
    const expiresAt = new Date(tokens.accessTokenExpiresAt).getTime();
    cache = { accessToken: tokens.accessToken, accessTokenExpiresAt: expiresAt, refreshToken: tokens.refreshToken };
    await Promise.all([
      write(KEYS.accessToken, tokens.accessToken),
      write(KEYS.accessTokenExpiresAt, String(expiresAt)),
      write(KEYS.refreshToken, tokens.refreshToken),
    ]);
  },

  async clear(): Promise<void> {
    cache = { accessToken: null, accessTokenExpiresAt: 0, refreshToken: null };
    await Promise.all(Object.values(KEYS).map((k) => write(k, null).catch(() => undefined)));
  },

  async saveUser(user: User): Promise<void> {
    await write(KEYS.user, JSON.stringify(user)).catch(() => undefined);
  },

  async loadUser(): Promise<User | null> {
    const raw = await read(KEYS.user);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as User;
    } catch {
      return null;
    }
  },
};
