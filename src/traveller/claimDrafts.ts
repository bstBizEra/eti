import { dataUrlBytes, fitWithin } from '../../shared/claims';

/**
 * Offline claim drafts (ADR-041). A traveller can prepare a claim with no connection; the
 * draft stays in this phone's localStorage until it is sent. Allow-listed fields only: claim
 * facts, a masked payout account (bank name and last four digits), an optional medical
 * summary the traveller typed, and compressed photos. Never passport or document numbers,
 * birth dates or full account numbers. Per user (key includes the user id) and removed on
 * sign-out with `clearClaimDrafts`. Not encrypted (ADR-041; device protection is the phone
 * lock, as for the wallet, ADR-028).
 */
export const DRAFTS_PREFIX = 'etravel.claims.v1:';
const OPTIONS_PREFIX = 'etravel.claims.options.v1:';
/** Photos kept with an offline draft stay under this total so localStorage does not fill. */
export const DRAFT_PHOTO_BUDGET = 3 * 1024 * 1024;

export type DraftDocument = {
  document: string;
  mediaType: 'image/jpeg' | 'image/png' | 'application/pdf';
  byteSize: number;
  /** Compressed photo or small file as a data URL; absent when it did not fit the budget. */
  dataUrl?: string;
};
export type ClaimDraft = {
  localId: string;
  savedAt: string;
  caseId: string;
  travellerIndex: number;
  claimType: string;
  incidentDate: string;
  incidentPlace: string;
  /** Amount as typed, in major units. */
  amount: string;
  medicalSummary: string;
  payoutBank: string;
  payoutLast4: string;
  documents: DraftDocument[];
  /** Set once the server holds the draft, so a retry resumes instead of filing twice. */
  serverId?: string;
};

const store = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};
const str = (v: unknown, max = 1000) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Copies only the allowed fields; anything else a caller passes is dropped. */
export function sanitizeDraft(d: ClaimDraft): ClaimDraft {
  let budget = DRAFT_PHOTO_BUDGET;
  return {
    localId: str(d.localId, 64),
    savedAt: str(d.savedAt, 40),
    caseId: str(d.caseId, 64),
    travellerIndex: Number.isInteger(d.travellerIndex) ? d.travellerIndex : 0,
    claimType: str(d.claimType, 40),
    incidentDate: str(d.incidentDate, 10),
    incidentPlace: str(d.incidentPlace, 60),
    amount: str(d.amount, 20),
    medicalSummary: str(d.medicalSummary),
    payoutBank: str(d.payoutBank, 80),
    payoutLast4: str(d.payoutLast4, 4).replace(/\D/g, ''),
    documents: (Array.isArray(d.documents) ? d.documents : []).slice(0, 20).map((doc) => {
      const size = doc.dataUrl ? dataUrlBytes(doc.dataUrl) : 0;
      const keep = !!doc.dataUrl && size <= budget;
      if (keep) budget -= size;
      return {
        document: str(doc.document, 120),
        mediaType: doc.mediaType,
        byteSize: Number(doc.byteSize) || 0,
        ...(keep ? { dataUrl: doc.dataUrl } : {}),
      };
    }),
    ...(d.serverId ? { serverId: str(d.serverId, 64) } : {}),
  };
}

export function loadDrafts(userId: string): ClaimDraft[] {
  try {
    const raw = store()?.getItem(DRAFTS_PREFIX + userId);
    const list = raw ? (JSON.parse(raw) as ClaimDraft[]) : [];
    return Array.isArray(list) ? list.map(sanitizeDraft) : [];
  } catch {
    return [];
  }
}
/** Saves one draft (replacing its earlier copy). False when the phone storage is full. */
export function saveDraft(userId: string, draft: ClaimDraft): boolean {
  const s = store();
  if (!s) return false;
  const list = loadDrafts(userId).filter((d) => d.localId !== draft.localId);
  list.unshift(sanitizeDraft({ ...draft, savedAt: new Date().toISOString() }));
  try {
    s.setItem(DRAFTS_PREFIX + userId, JSON.stringify(list.slice(0, 10)));
    return true;
  } catch {
    // Quota: keep the facts, drop the photos.
    try {
      s.setItem(
        DRAFTS_PREFIX + userId,
        JSON.stringify(
          list.slice(0, 10).map((d) => ({
            ...d,
            documents: d.documents.map(({ dataUrl: _photo, ...rest }) => rest),
          })),
        ),
      );
      return true;
    } catch {
      return false;
    }
  }
}
export function removeDraft(userId: string, localId: string) {
  const s = store();
  if (!s) return;
  const list = loadDrafts(userId).filter((d) => d.localId !== localId);
  try {
    if (list.length) s.setItem(DRAFTS_PREFIX + userId, JSON.stringify(list));
    else s.removeItem(DRAFTS_PREFIX + userId);
  } catch {
    /* storage unavailable */
  }
}
export function saveOptions(userId: string, options: unknown) {
  try {
    store()?.setItem(OPTIONS_PREFIX + userId, JSON.stringify(options));
  } catch {
    /* optional offline copy */
  }
}
export function loadOptions<T>(userId: string): T | null {
  try {
    const raw = store()?.getItem(OPTIONS_PREFIX + userId);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
/** Sign-out: every account's drafts and cached options leave this phone. */
export function clearClaimDrafts() {
  const s = store();
  if (!s) return;
  try {
    for (let i = s.length - 1; i >= 0; i--) {
      const key = s.key(i);
      if (key && (key.startsWith(DRAFTS_PREFIX) || key.startsWith(OPTIONS_PREFIX)))
        s.removeItem(key);
    }
  } catch {
    /* storage unavailable */
  }
}

/**
 * Camera photo to an upload-sized JPEG: longest side at most 1600 px, quality 0.7, drawn on
 * a canvas (no library). PDFs and files that cannot be decoded are returned unchanged.
 */
export async function compressImage(file: Blob, max = 1600, quality = 0.7): Promise<Blob> {
  if (!file.type.startsWith('image/')) return file;
  let source: ImageBitmap | HTMLImageElement;
  let url: string | null = null;
  try {
    if (typeof createImageBitmap === 'function') source = await createImageBitmap(file);
    else {
      url = URL.createObjectURL(file);
      const img = new Image();
      img.src = url;
      await img.decode();
      source = img;
    }
  } catch {
    if (url) URL.revokeObjectURL(url);
    return file;
  }
  const { width, height } = fitWithin(source.width, source.height, max);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context || !width) return file;
  context.drawImage(source, 0, 0, width, height);
  if ('close' in source) source.close();
  if (url) URL.revokeObjectURL(url);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality),
  );
  return blob ?? file;
}

export const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
/** Decodes a base64 data URL without fetch (the page CSP does not allow `data:` fetches). */
export function dataUrlToBlob(dataUrl: string) {
  const comma = dataUrl.indexOf(',');
  const type = dataUrl.slice(5, dataUrl.indexOf(';'));
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}
