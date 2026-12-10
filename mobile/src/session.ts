// Native session token storage (ADR-080). The API returns an opaque bearer token from the
// one-time-code sign-in; it lives only in the platform keystore through expo-secure-store
// (iOS Keychain, this device only, readable while unlocked; Android Keystore-backed storage,
// excluded from Auto Backup by the expo-secure-store config plugin). Never in AsyncStorage,
// logs, analytics or crash reports.
import * as SecureStore from 'expo-secure-store';

export type StoredSession = { token: string; expiresAt: string };

/** Where the app keeps its session. Swappable so tests run without the native keystore. */
export interface TokenStore {
  get(): Promise<StoredSession | null>;
  set(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

const key = 'etravel.session.v1';
const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const parse = (raw: string | null): StoredSession | null => {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredSession>;
    return typeof value.token === 'string' && typeof value.expiresAt === 'string'
      ? { token: value.token, expiresAt: value.expiresAt }
      : null;
  } catch {
    return null;
  }
};

export const secureTokenStore: TokenStore = {
  get: async () => parse(await SecureStore.getItemAsync(key, options)),
  set: (session) => SecureStore.setItemAsync(key, JSON.stringify(session), options),
  clear: () => SecureStore.deleteItemAsync(key, options),
};

/** In-memory store for tests and previews; forgets the session when the app closes. */
export function memoryTokenStore(): TokenStore {
  let value: StoredSession | null = null;
  return {
    get: async () => value,
    set: async (session) => {
      value = session;
    },
    clear: async () => {
      value = null;
    },
  };
}

let store: TokenStore = secureTokenStore;
export const setTokenStore = (next: TokenStore) => {
  store = next;
};
export const tokenStore = () => store;

/**
 * Told when the app signs in or its session ends (sign-out, a 401, expiry). The sign-in gate
 * and the offline wallet (src/walletCache.ts: cleared on sign-in and sign-out, kept on expiry) listen; the token
 * itself is never passed to listeners.
 */
/** Why a session ended: the traveller signed out, or it expired / the server answered 401. */
export type SessionEnd = 'signOut' | 'expired';
export type SessionListener = (signedIn: boolean, ended?: SessionEnd) => void;
const listeners = new Set<SessionListener>();
export function onSessionChange(listener: SessionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const emit = (signedIn: boolean, ended?: SessionEnd) => {
  for (const listener of [...listeners]) listener(signedIn, ended);
};

/** Stores a new session and tells the listeners. */
export async function saveSession(session: StoredSession) {
  await store.set(session);
  emit(true);
}

/** Forgets the session and tells the listeners. */
export async function clearSession(ended: SessionEnd = 'expired') {
  await store.clear();
  emit(false, ended);
}

/** The stored token while it is unexpired; an expired one is deleted. */
export async function currentToken(now = Date.now()): Promise<string | null> {
  const session = await store.get();
  if (!session) return null;
  if (!(Date.parse(session.expiresAt) > now)) {
    await clearSession();
    return null;
  }
  return session.token;
}
