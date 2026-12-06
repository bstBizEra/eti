import type {
  BorderAction,
  BorderArrival,
  BorderArrivals,
  BorderOtherDay,
  BorderSyncResult,
} from '../../shared/border';

/**
 * Border officer offline store (ADR-037), following the wallet pattern (ADR-028):
 * - Minimal by construction: `sanitizeArrival` copies an allow-list of fields only.
 * - One officer per device: keys carry the user id; saving one officer's list removes any
 *   other officer's list and queue.
 * - Cleared on sign-out (`clearBorderData`).
 * - Grants nothing: matching against the cache never records a crossing; queued actions
 *   still need the officer's server session, and the server decides (server wins).
 * Imported by the shared entry only for the offline start, so it stays dependency-free.
 */
export const BORDER_PREFIX = 'etravel.border.v1:';
export const BORDER_LAST = 'etravel.border.last';

/** A device action waiting to sync, plus what the officer saw when acting. */
export type QueuedAction = BorderAction & { maskedName: string };
/** A server answer the officer still has to read (conflict or refusal). */
export type SyncNotice = {
  idempotencyKey: string;
  kind: BorderAction['kind'];
  maskedName: string;
  outcome: BorderSyncResult['outcome'];
  code?: BorderSyncResult['code'];
  at: string;
};

export type BorderSnapshot = {
  v: 1;
  userId: string;
  tenantId: string;
  savedAt: string;
  list: BorderArrivals | null;
  queue: QueuedAction[];
  notices: SyncNotice[];
};

type KeyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
const defaultStore = (): KeyStore | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};
export const borderKey = (userId: string) => BORDER_PREFIX + userId;

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const textOrNull = (v: unknown) => (typeof v === 'string' ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function sanitizeArrival(a: BorderArrival): BorderArrival {
  return {
    id: text(a.id),
    checkpointCode: text(a.checkpointCode),
    direction: a.direction === 'exit' ? 'exit' : 'entry',
    expectedDate: text(a.expectedDate),
    groupId: textOrNull(a.groupId),
    groupLabel: textOrNull(a.groupLabel),
    groupSize: typeof a.groupSize === 'number' ? a.groupSize : null,
    maskedName: text(a.maskedName),
    qrRef: text(a.qrRef).toUpperCase(),
    qrHash: text(a.qrHash).toLowerCase(),
    coverageStatus: text(a.coverageStatus) || 'CANNOT_CONFIRM',
    permitStatus: text(a.permitStatus) || 'CANNOT_CONFIRM',
    version: num(a.version),
    revoked: a.revoked === true,
    confirmations: (Array.isArray(a.confirmations) ? a.confirmations : []).map((c) => ({
      kind: c?.kind === 'exit' ? 'exit' : 'entry',
      checkpointCode: text(c?.checkpointCode),
      here: c?.here === true,
      recordedAt: text(c?.recordedAt),
    })),
  };
}

export function sanitizeList(list: BorderArrivals): BorderArrivals {
  return {
    checkpoints: (list.checkpoints ?? []).map((c) => ({
      code: text(c.code),
      label: text(c.label),
    })),
    window: { from: text(list.window?.from), to: text(list.window?.to) },
    generatedAt: text(list.generatedAt),
    items: (list.items ?? []).map(sanitizeArrival),
    // Only the five fields of an other-day code are kept on the device.
    otherDays: (Array.isArray(list.otherDays) ? list.otherDays : []).map((o) => ({
      checkpointCode: text(o?.checkpointCode),
      direction: o?.direction === 'exit' ? 'exit' : 'entry',
      expectedDate: text(o?.expectedDate),
      qrRef: text(o?.qrRef).toUpperCase(),
      qrHash: text(o?.qrHash).toLowerCase(),
    })),
    synthetic: true,
    noCoverage: true,
    noPermit: true,
  };
}

function keys(store: KeyStore) {
  const found: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key?.startsWith(BORDER_PREFIX)) found.push(key);
  }
  return found;
}

/** Removes every officer's border data except `keepUserId`'s (all of it when omitted). */
export function forgetOtherBorderData(keepUserId?: string, store = defaultStore()) {
  if (!store) return;
  try {
    for (const key of keys(store))
      if (!keepUserId || key !== borderKey(keepUserId)) store.removeItem(key);
    if (!keepUserId || store.getItem(BORDER_LAST) !== keepUserId) store.removeItem(BORDER_LAST);
  } catch {
    // Blocked storage holds nothing to forget.
  }
}

/** Sign-out: no arrivals list or queued action stays on the device. */
export const clearBorderData = (store = defaultStore()) => forgetOtherBorderData(undefined, store);

export function saveBorderSnapshot(snapshot: BorderSnapshot, store = defaultStore()) {
  if (!store) return false;
  try {
    forgetOtherBorderData(snapshot.userId, store);
    store.setItem(borderKey(snapshot.userId), JSON.stringify(snapshot));
    store.setItem(BORDER_LAST, snapshot.userId);
    return true;
  } catch {
    return false;
  }
}

export function readBorderSnapshot(userId: string, store = defaultStore()): BorderSnapshot | null {
  if (!store || !userId) return null;
  try {
    const raw = store.getItem(borderKey(userId));
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<BorderSnapshot>;
    if (data?.v !== 1 || data.userId !== userId) return null;
    return {
      v: 1,
      userId,
      tenantId: text(data.tenantId),
      savedAt: text(data.savedAt),
      list: data.list ? sanitizeList(data.list) : null,
      queue: Array.isArray(data.queue) ? data.queue : [],
      notices: Array.isArray(data.notices) ? data.notices.slice(-50) : [],
    };
  } catch {
    return null;
  }
}

/** Offline start: the border data of the officer this device last saved it for. */
export function readLastBorderSnapshot(store = defaultStore()): BorderSnapshot | null {
  if (!store) return null;
  try {
    const userId = store.getItem(BORDER_LAST);
    return userId ? readBorderSnapshot(userId, store) : null;
  } catch {
    return null;
  }
}

/**
 * What the officer typed or the camera read: an 8-character QR reference, a 43-character
 * QR token, or a verify link ending in a token. Anything else is unreadable.
 */
export function parseScan(input: string): { ref: string } | { token: string } | null {
  const value = input.trim();
  const token = value.match(/(?:^|[/#])([A-Za-z0-9_-]{43})$/);
  if (token) return { token: token[1] };
  const ref = value.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{8}$/.test(ref) ? { ref } : null;
}

export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Resolves a scan against the downloaded list only, never the network. Several rows can
 * match one traveller (e.g. entry today and exit tomorrow); today's rows come first.
 */
export async function matchScan(list: BorderArrivals | null, input: string) {
  const scan = parseScan(input);
  const none: BorderOtherDay[] = [];
  if (!scan || !list) return { readable: !!scan, matches: [] as BorderArrival[], otherDays: none };
  const hash = 'token' in scan ? await sha256Hex(scan.token) : null;
  const ref = 'ref' in scan ? scan.ref : null;
  const same = (a: { qrHash: string; qrRef: string }) =>
    hash ? a.qrHash === hash : a.qrRef === ref;
  const matches = list.items.filter(same);
  // Not expected today or tomorrow: is it a known code for another day here?
  const otherDays = matches.length ? none : (list.otherDays ?? []).filter(same);
  return { readable: true, matches, otherDays };
}

/** Apply a server answer to the cached list: the server's row replaces the device copy. */
export function mergeServerArrival(list: BorderArrivals, arrival: BorderArrival | null) {
  if (!arrival) return list;
  const clean = sanitizeArrival(arrival);
  return {
    ...list,
    items: list.items.map((item) => (item.id === clean.id ? clean : item)),
  };
}
