import type { WalletCard, WalletPayload } from '../../shared/contracts';
import { ePolicyStatus } from '../../shared/insurerStatus';

/**
 * Offline wallet snapshot (ADR-028). The traveller app keeps the last wallet it loaded online
 * in localStorage so it can still open with the phone offline.
 *
 * - Minimal by construction: `buildWalletSnapshot` copies an explicit allow-list of fields,
 *   so a document number, birth date or any field the server adds later never reaches storage.
 * - Per user: the key includes the user id, a read checks that the stored user matches, and
 *   saving one user's wallet removes every other user's, so a shared phone never shows
 *   another account's wallet.
 * - Cleared on sign-out (`clearWalletSnapshots`).
 * - It grants nothing: offline mode only renders this copy; every API call still needs the
 *   server session.
 */
export const WALLET_PREFIX = 'etravel.wallet.v1:';
/** Points at the one user whose wallet this device may show while offline. */
export const WALLET_LAST = 'etravel.wallet.last';

export type WalletSnapshot = {
  v: 1;
  userId: string;
  tenantId: string;
  savedAt: string;
  cards: WalletCard[];
};

type KeyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export const walletKey = (userId: string) => WALLET_PREFIX + userId;

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null);

/** Copies only the fields the wallet shows. Unknown or sensitive fields are dropped. */
export function sanitizeCard(card: WalletCard): WalletCard {
  const bindAuthority =
    card.bindAuthority === 'simulated' || card.bindAuthority === 'delegated_demo'
      ? card.bindAuthority
      : null;
  const insurerReview =
    card.insurerReview === 'PENDING' ||
    card.insurerReview === 'ACCEPTED' ||
    card.insurerReview === 'DECLINED'
      ? card.insurerReview
      : null;
  return {
    caseId: text(card.caseId),
    reference: text(card.reference),
    kind: card.kind === 'group' ? 'group' : 'individual',
    destination: text(card.destination),
    startDate: text(card.startDate),
    endDate: text(card.endDate),
    travellers: (Array.isArray(card.travellers) ? card.travellers : []).map((traveller) => ({
      name: text(traveller?.name),
      verificationToken: textOrNull(traveller?.verificationToken),
      cancelled: traveller?.cancelled === true,
    })),
    cancelled: card.cancelled === true,
    packageName: textOrNull(card.packageName),
    insurerName: textOrNull(card.insurerName),
    paymentStatus: textOrNull(card.paymentStatus),
    insurerStatus: textOrNull(card.insurerStatus),
    bindAuthority,
    insurerReview,
    // Derived, never copied: a saved card cannot claim an ePolicy its bind does not support.
    ePolicyStatus: ePolicyStatus(card.insurerStatus, bindAuthority, insurerReview),
    insurerHotline: textOrNull(card.insurerHotline),
    synthetic: true,
  };
}

export function buildWalletSnapshot(
  user: { userId: string; tenantId: string },
  payload: WalletPayload,
  savedAt = new Date().toISOString(),
): WalletSnapshot {
  return {
    v: 1,
    userId: user.userId,
    tenantId: user.tenantId,
    savedAt,
    cards: (payload.cards ?? []).map(sanitizeCard),
  };
}

const defaultStore = (): KeyStore | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

function walletKeys(store: KeyStore) {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key?.startsWith(WALLET_PREFIX)) keys.push(key);
  }
  return keys;
}

/** Removes every stored wallet except `keepUserId`'s (all of them when omitted). */
export function forgetOtherWallets(keepUserId?: string, store = defaultStore()) {
  if (!store) return;
  try {
    for (const key of walletKeys(store))
      if (!keepUserId || key !== walletKey(keepUserId)) store.removeItem(key);
    if (!keepUserId || store.getItem(WALLET_LAST) !== keepUserId) store.removeItem(WALLET_LAST);
  } catch {
    // Blocked storage holds nothing to forget.
  }
}

/** Sign-out: no wallet stays on the device. */
export const clearWalletSnapshots = (store = defaultStore()) =>
  forgetOtherWallets(undefined, store);

/** Stores `snapshot` as this device's only wallet. Returns false when storage is blocked. */
export function saveWalletSnapshot(snapshot: WalletSnapshot, store = defaultStore()) {
  if (!store) return false;
  try {
    forgetOtherWallets(snapshot.userId, store);
    store.setItem(walletKey(snapshot.userId), JSON.stringify(snapshot));
    store.setItem(WALLET_LAST, snapshot.userId);
    return true;
  } catch {
    return false;
  }
}

/** The stored wallet for `userId`, or null when absent, malformed or belonging to someone else. */
export function readWalletSnapshot(userId: string, store = defaultStore()): WalletSnapshot | null {
  if (!store || !userId) return null;
  try {
    const raw = store.getItem(walletKey(userId));
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<WalletSnapshot>;
    if (data?.v !== 1 || data.userId !== userId || !Array.isArray(data.cards)) return null;
    return {
      v: 1,
      userId,
      tenantId: text(data.tenantId),
      savedAt: text(data.savedAt),
      cards: data.cards.map(sanitizeCard),
    };
  } catch {
    return null;
  }
}

/** Offline start: the wallet of the user this device last saved one for, if any. */
export function readLastWalletSnapshot(store = defaultStore()): WalletSnapshot | null {
  if (!store) return null;
  try {
    const userId = store.getItem(WALLET_LAST);
    return userId ? readWalletSnapshot(userId, store) : null;
  } catch {
    return null;
  }
}

/** A failed request that never reached the server (offline, DNS, connection refused). */
export function isNetworkFailure(error: unknown) {
  if (error instanceof DOMException && error.name === 'AbortError') return false;
  if (error instanceof TypeError) return true;
  const answered = typeof error === 'object' && error !== null && 'status' in error;
  return !answered && typeof navigator !== 'undefined' && navigator.onLine === false;
}
