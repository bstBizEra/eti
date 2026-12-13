// Offline ePolicy wallet (ADR-028 on the phone). The last wallet loaded online is kept in one
// file in the app's document directory so the Wallet tab still opens with no network.
//
// - Minimal by construction: `buildWalletCache` copies an allow-list of the fields the card
//   shows (names, trip dates, statuses, the traveller QR token and its printed short
//   reference). Document numbers, birth dates and anything the server adds later never reach
//   the file. The session token never goes here: it stays in expo-secure-store (session.ts).
// - Owner decision (10 Dec 2026): the copy outlives the session so a traveller whose 30-day
//   sign-in expires while offline (at a border, at a hospital) can still show it. It is
//   deleted on every sign-in (another account may sign in) and on sign-out
//   (`installWalletCacheGuard`), and each card is dropped once its trip has ended on the
//   Vientiane calendar (`readWalletCache`). Expiry or a 401 keeps it.
// - Encrypted at rest (S9, 13 Dec 2026): the file holds AES-256-GCM ciphertext under a random
//   key kept in expo-secure-store; a plaintext file from an earlier build is migrated on first
//   read (walletCipher.ts). Sign-in and sign-out delete the file and the key.
// - It grants nothing: it only renders this copy. Synthetic: no card is coverage (ADR-011).
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { DelegatedReview } from '../../shared/insurerStatus';
import { formatShortRef, shortRefFromHash } from '../../shared/qrRef';
import { getWallet, isNetworkFailure, type WalletCard, type WalletPayload } from './api';
import { vientianeToday } from './dates';
import { onSessionChange } from './session';
import { encryptedStore } from './walletCipher';

export type CachedTraveller = {
  name: string;
  /** Verification QR token (the existing handle the web QR carries), null until prepared. */
  token: string | null;
  /** Printed short reference ("7K2M-9QXA") under the QR, null without a token. */
  shortRef: string | null;
};

export type CachedCard = {
  caseId: string;
  reference: string;
  kind: 'individual' | 'group';
  destination: string;
  startDate: string;
  endDate: string;
  travellers: CachedTraveller[];
  packageName: string | null;
  insurerName: string | null;
  insurerHotline: string | null;
  paymentStatus: string | null;
  insurerStatus: string | null;
  /** `delegated_demo` shows the delegated-issue wording; otherwise the simulator wording. */
  bindAuthority: 'simulated' | 'delegated_demo' | null;
  /** The insurer's review of a delegated issue: pending until it accepts or declines (D1). */
  insurerReview: DelegatedReview | null;
  /** Always true: every card says "Demonstration · no coverage". */
  synthetic: true;
};

export type WalletCache = { v: 1; savedAt: string; cards: CachedCard[] };

/** Where the cache lives. Swappable so tests run without the native file system. */
export interface CacheStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  clear(): Promise<void>;
}

const fileName = 'etravel-wallet-v1.json';
/**
 * Kept out of device backups (Wave 1, M2). Android: the app sets `allowBackup: false`
 * (app.config.ts), so nothing of it reaches a Google Drive backup. iOS backs up the
 * Documents folder to iCloud, so the wallet lives in Caches, which iOS never backs up. iOS
 * may empty Caches when the phone is short of space; the next online load saves it again.
 */
export const walletDirectory = (os: string = Platform.OS) =>
  os === 'ios' ? Paths.cache : Paths.document;
const walletFile = () => new File(walletDirectory(), fileName);
/** Earlier builds kept the wallet in Documents on iOS too: that copy is removed on first use. */
const removeLegacyCopy = () => {
  if (Platform.OS !== 'ios') return;
  const legacy = new File(Paths.document, fileName);
  if (legacy.exists) legacy.delete();
};
export const fileCacheStore: CacheStore = {
  read: async () => {
    removeLegacyCopy();
    const file = walletFile();
    return file.exists ? file.text() : null;
  },
  write: async (text) => {
    removeLegacyCopy();
    walletFile().write(text);
  },
  clear: async () => {
    removeLegacyCopy();
    const file = walletFile();
    if (file.exists) file.delete();
  },
};

export function memoryCacheStore(): CacheStore & { peek(): string | null } {
  let value: string | null = null;
  return {
    read: async () => value,
    write: async (text) => {
      value = text;
    },
    clear: async () => {
      value = null;
    },
    peek: () => value,
  };
}

/**
 * The store the app uses: the wallet file, sealed with AES-256-GCM under a key kept in
 * expo-secure-store (walletCipher.ts, S9). Clearing it deletes the file and the key.
 */
export const secureFileCacheStore: CacheStore = encryptedStore(fileCacheStore);

let store: CacheStore = secureFileCacheStore;
export const setCacheStore = (next: CacheStore) => {
  store = next;
};

// Cache operations run one at a time, so a clear on sign-out cannot interleave with a write.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
};

export type Digest = (text: string) => Promise<string>;
const sha256: Digest = (text) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text);

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null);
const tokenOrNull = (value: unknown) =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
const review = (value: unknown): DelegatedReview | null =>
  value === 'PENDING' || value === 'ACCEPTED' || value === 'DECLINED' ? value : null;
const authority = (value: unknown) =>
  value === 'simulated' || value === 'delegated_demo' ? value : null;

function sanitizeCard(card: Partial<CachedCard>): CachedCard {
  return {
    caseId: text(card.caseId),
    reference: text(card.reference),
    kind: card.kind === 'group' ? 'group' : 'individual',
    destination: text(card.destination),
    startDate: text(card.startDate),
    endDate: text(card.endDate),
    travellers: (Array.isArray(card.travellers) ? card.travellers : []).map((row) => {
      const token = tokenOrNull(row?.token);
      return {
        name: text(row?.name),
        token,
        shortRef: token ? textOrNull(row?.shortRef) : null,
      };
    }),
    packageName: textOrNull(card.packageName),
    insurerName: textOrNull(card.insurerName),
    insurerHotline: textOrNull(card.insurerHotline),
    paymentStatus: textOrNull(card.paymentStatus),
    insurerStatus: textOrNull(card.insurerStatus),
    bindAuthority: authority(card.bindAuthority),
    insurerReview: review(card.insurerReview),
    synthetic: true,
  };
}

/** Copies only what the wallet card shows, and derives each QR's short reference. */
export async function buildWalletCache(
  payload: WalletPayload,
  savedAt = new Date().toISOString(),
  digest: Digest = sha256,
): Promise<WalletCache> {
  const cards: CachedCard[] = [];
  for (const card of (Array.isArray(payload?.cards) ? payload.cards : []) as WalletCard[]) {
    const travellers: CachedTraveller[] = [];
    for (const row of Array.isArray(card.travellers) ? card.travellers : []) {
      const token = tokenOrNull(row?.verificationToken);
      let shortRef: string | null = null;
      if (token) {
        try {
          shortRef = formatShortRef(shortRefFromHash((await digest(token)).toLowerCase()));
        } catch {
          shortRef = null;
        }
      }
      travellers.push({ name: text(row?.name), token, shortRef });
    }
    cards.push(
      sanitizeCard({
        caseId: card.caseId,
        reference: card.reference,
        kind: card.kind,
        destination: card.destination,
        startDate: card.startDate,
        endDate: card.endDate,
        travellers,
        packageName: card.packageName,
        insurerName: card.insurerName,
        insurerHotline: card.insurerHotline,
        paymentStatus: card.paymentStatus,
        insurerStatus: card.insurerStatus,
        bindAuthority: card.bindAuthority ?? null,
        insurerReview: card.insurerReview ?? null,
      }),
    );
  }
  return { v: 1, savedAt, cards };
}

export const saveWalletCache = (cache: WalletCache) =>
  serial(() => store.write(JSON.stringify(cache)));

/** A card stays saved until its trip has ended; a card without a readable end date is dropped. */
export const tripOngoing = (card: CachedCard, today: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(card.endDate) && card.endDate >= today;

/**
 * The saved wallet without trips that have ended (Vientiane calendar), or null when absent or
 * unreadable. Ended trips are removed from the file too, and the file goes once none is left.
 */
export const readWalletCache = (now = Date.now()) =>
  serial(async (): Promise<WalletCache | null> => {
    try {
      const raw = await store.read();
      if (!raw) return null;
      const data = JSON.parse(raw) as Partial<WalletCache>;
      if (data?.v !== 1 || !Array.isArray(data.cards)) return null;
      const all = data.cards.map(sanitizeCard);
      const today = vientianeToday(now);
      const cards = all.filter((card) => tripOngoing(card, today));
      const cache: WalletCache = { v: 1, savedAt: text(data.savedAt), cards };
      if (cards.length !== all.length) {
        if (cards.length) await store.write(JSON.stringify(cache));
        else await store.clear();
      }
      return cards.length || all.length === 0 ? cache : null;
    } catch {
      return null;
    }
  });

export const clearWalletCache = () =>
  serial(async () => {
    try {
      await store.clear();
    } catch {
      // Nothing readable to remove.
    }
  });

/**
 * Deletes the saved wallet on sign-in and sign-out; keeps it when the session expires or the
 * server answers 401, so it stays readable offline until each trip ends. Returns the unsubscribe.
 */
export const installWalletCacheGuard = () =>
  onSessionChange((signedIn, ended) => {
    if (signedIn || ended === 'signOut') void clearWalletCache();
  });

export type WalletLoad = {
  cache: WalletCache | null;
  /** True when the server could not be reached and the saved copy is shown. */
  offline: boolean;
  /** The server answered with an error; the saved copy (if any) is shown. */
  error: unknown;
};

/**
 * Loads the wallet online and saves it; with no network, falls back to the saved copy. A 401
 * ends the session (api.ts) but keeps the copy for offline use until the trips end.
 */
export async function loadWallet(
  options: {
    fetchWallet?: () => Promise<WalletPayload>;
    digest?: Digest;
    now?: () => string;
  } = {},
): Promise<WalletLoad> {
  const fetchWallet = options.fetchWallet ?? (() => getWallet());
  try {
    const payload = await fetchWallet();
    const cache = await buildWalletCache(
      payload,
      options.now?.() ?? new Date().toISOString(),
      options.digest,
    );
    await saveWalletCache(cache);
    return { cache, offline: false, error: null };
  } catch (error) {
    const cache = await readWalletCache();
    return isNetworkFailure(error)
      ? { cache, offline: true, error: null }
      : { cache, offline: false, error };
  }
}
