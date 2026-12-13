// SOS v1 helpers (ADR-030). Pure functions so the message and storage rules are unit tested.
// Nothing here talks to the eTravel server: the SMS is sent by the traveller's own phone to a
// recipient they choose, and the medical ID lives only in this browser's localStorage.

export type SosLocation = { latitude: number; longitude: number; accuracy: number };

export type SosMessageInput = {
  location: SosLocation | null;
  /** Trip or policy reference of the trip in focus, if any. */
  reference?: string | null;
  lang?: 'en' | 'lo';
};

const copy = {
  en: {
    need: 'I need help.',
    location: 'My location: {coords} (accuracy about {accuracy} m).',
    noLocation: 'My phone could not share my location.',
    reference: 'Trip/policy reference: {reference}.',
    footer: 'Written in the eTravel app. eTravel does not receive or watch this message.',
  },
  lo: {
    need: 'ຂ້ອຍຕ້ອງການຄວາມຊ່ວຍເຫຼືອ.',
    location: 'ທີ່ຢູ່ຂອງຂ້ອຍ: {coords} (ຄວາມແມ່ນຍຳປະມານ {accuracy} ມ).',
    noLocation: 'ໂທລະສັບຂອງຂ້ອຍບໍ່ສາມາດແບ່ງປັນທີ່ຢູ່ໄດ້.',
    reference: 'ເລກອ້າງອີງການເດີນທາງ/ກົມມະທຳ: {reference}.',
    footer: 'ຂຽນໃນແອັບ eTravel. eTravel ບໍ່ໄດ້ຮັບ ຫຼື ຕິດຕາມຂໍ້ຄວາມນີ້.',
  },
};

const validLocation = (l: SosLocation | null): l is SosLocation =>
  !!l &&
  Number.isFinite(l.latitude) &&
  Number.isFinite(l.longitude) &&
  Math.abs(l.latitude) <= 90 &&
  Math.abs(l.longitude) <= 180;

/** Plain "lat,long" with 5 decimals (about 1 m), no map provider. */
export const coordinates = (l: SosLocation) => `${l.latitude.toFixed(5)},${l.longitude.toFixed(5)}`;

/** RFC 5870 geo: URI, which phones open in whichever maps app the recipient uses. */
export const geoUri = (l: SosLocation) => {
  const u = Number.isFinite(l.accuracy) && l.accuracy > 0 ? `;u=${Math.round(l.accuracy)}` : '';
  return `geo:${coordinates(l)}${u}`;
};

/** The SMS text. It never claims that anyone is monitoring or responding. */
export function buildSosMessage({ location, reference, lang = 'en' }: SosMessageInput): string {
  const c = copy[lang];
  const lines = [c.need];
  if (validLocation(location)) {
    const accuracy = Number.isFinite(location.accuracy) ? Math.round(location.accuracy) : '?';
    lines.push(
      c.location.replace('{coords}', coordinates(location)).replace('{accuracy}', String(accuracy)),
      geoUri(location),
    );
  } else lines.push(c.noLocation);
  const ref = reference?.trim();
  if (ref) lines.push(c.reference.replace('{reference}', ref));
  lines.push(c.footer);
  return lines.join('\n');
}

/**
 * An sms: link with no recipient, so the traveller picks one in their messages app.
 * `sms:?&body=` is read by both iOS (which wants `&body`) and Android (`?body`).
 */
export const smsHref = (body: string) => `sms:?&body=${encodeURIComponent(body)}`;

// Medical ID: optional, on this device only, one entry per signed-in user.
export type MedicalId = {
  bloodType: string;
  allergies: string;
  conditions: string;
  medications: string;
  contactName: string;
  contactPhone: string;
};

export const emptyMedicalId: MedicalId = {
  bloodType: '',
  allergies: '',
  conditions: '',
  medications: '',
  contactName: '',
  contactPhone: '',
};

export const medicalIdPrefix = 'etravel.medicalId.v1.';
export const medicalIdKey = (userId: string) => {
  if (!userId) throw new Error('A signed-in user is required for a medical ID.');
  return medicalIdPrefix + encodeURIComponent(userId);
};

type KeyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
const store = (): KeyStore | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const fields = Object.keys(emptyMedicalId) as (keyof MedicalId)[];
const clean = (value: unknown): MedicalId => {
  const source = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const result = { ...emptyMedicalId };
  for (const f of fields)
    if (typeof source[f] === 'string') result[f] = (source[f] as string).slice(0, 500);
  return result;
};
export const isEmptyMedicalId = (m: MedicalId) => fields.every((f) => !m[f].trim());

export function loadMedicalId(userId: string, storage = store()): MedicalId | null {
  try {
    const raw = storage?.getItem(medicalIdKey(userId));
    if (!raw) return null;
    const value = clean(JSON.parse(raw));
    return isEmptyMedicalId(value) ? null : value;
  } catch {
    return null;
  }
}

/** Returns false when the browser refuses storage (private mode, quota, blocked). */
export function saveMedicalId(userId: string, value: MedicalId, storage = store()): boolean {
  try {
    if (!storage) return false;
    const cleaned = clean(value);
    if (isEmptyMedicalId(cleaned)) storage.removeItem(medicalIdKey(userId));
    else storage.setItem(medicalIdKey(userId), JSON.stringify(cleaned));
    return true;
  } catch {
    return false;
  }
}

export function clearMedicalId(userId: string, storage = store()) {
  try {
    storage?.removeItem(medicalIdKey(userId));
  } catch {
    /* storage unavailable: nothing was stored */
  }
}

/** Sign-out removes every medical ID in this browser, whoever saved it. */
export function clearAllMedicalIds(storage = store()) {
  try {
    if (!storage) return;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith(medicalIdPrefix)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch {
    /* storage unavailable: nothing was stored */
  }
}
