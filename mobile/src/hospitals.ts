// Hospitals and clinics for the traveller app (M2; ADR-029 directory, ADR-086 Lao hours). The
// app reads the same directory as the web finder (GET /api/v1/facilities with the bearer
// session), keeps the last good list on the phone for offline use and shows its date. The
// directory is public reference data: the saved file holds no personal data. A listing never
// says a hospital is covered or in a network (synthetic runtime, ADR-011).
import { File, Paths } from 'expo-file-system';
import type { Lang } from './i18n';
import { request } from './api';

export type Hospital = {
  id: string;
  nameEn: string;
  nameLo: string;
  kind: 'hospital' | 'clinic';
  provinceEn: string;
  provinceLo: string;
  districtEn: string;
  districtLo: string;
  address: string;
  phone: string | null;
  openingHours: string;
  openingHoursLo: string;
  emergency24h: boolean;
};

export type HospitalList = { savedAt: string; items: Hospital[] };
export type HospitalLoad = { list: HospitalList | null; source: 'live' | 'saved' | 'none' };

/** Where the saved list lives. Swappable so tests run without the native file system. */
export interface HospitalStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

const fileName = 'etravel-hospitals-v1.json';
export const fileHospitalStore: HospitalStore = {
  read: async () => {
    const file = new File(Paths.document, fileName);
    return file.exists ? file.text() : null;
  },
  write: async (text) => new File(Paths.document, fileName).write(text),
};
let store: HospitalStore = fileHospitalStore;
export const setHospitalStore = (next: HospitalStore) => {
  store = next;
};

const str = (value: unknown, max: number) =>
  typeof value === 'string' && value.length <= max ? value : null;
const place = (value: unknown) => {
  const row = value as { en?: unknown; lo?: unknown } | null;
  const en = str(row?.en, 120),
    lo = str(row?.lo, 120);
  return en !== null && lo !== null ? { en, lo } : null;
};

/** One directory row, copied field by field; null when a required field is missing. */
function parseHospital(raw: unknown): Hospital | null {
  const row = raw as Record<string, unknown> | null;
  if (!row || row.active === false) return null;
  const id = str(row.id, 64),
    nameEn = str(row.nameEn, 160),
    nameLo = str(row.nameLo, 160),
    province = place(row.province),
    district = place(row.district);
  if (!id || !nameEn || !nameLo || !province || !district) return null;
  if (row.kind !== 'hospital' && row.kind !== 'clinic') return null;
  const phone = str(row.phone, 24);
  return {
    id,
    nameEn,
    nameLo,
    kind: row.kind,
    provinceEn: province.en,
    provinceLo: province.lo,
    districtEn: district.en,
    districtLo: district.lo,
    address: str(row.address, 300) ?? '',
    // Dialable characters only, so a bad value never reaches the phone dialler.
    phone: phone && /^\+?[0-9][0-9 ()-]{2,23}$/.test(phone) ? phone : null,
    openingHours: str(row.openingHours, 200) ?? '',
    openingHoursLo: str(row.openingHoursLo, 200) ?? '',
    emergency24h: row.emergency24h === true,
  };
}

/** The list from an API answer or the saved file; null when it is not a usable list. */
export function parseHospitals(body: unknown): Hospital[] | null {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items) || items.length > 500) return null;
  return items.map(parseHospital).filter((row): row is Hospital => row !== null);
}

export const hospitalName = (h: Hospital, lang: Lang) => (lang === 'lo' ? h.nameLo : h.nameEn);

/** Opening hours in the reader's language; either line stands in for an empty one (ADR-086). */
export const hospitalHours = (h: Hospital, lang: Lang) =>
  lang === 'lo' ? h.openingHoursLo || h.openingHours : h.openingHours || h.openingHoursLo;

export const hospitalPlace = (h: Hospital, lang: Lang) =>
  lang === 'lo' ? `${h.districtLo}, ${h.provinceLo}` : `${h.districtEn}, ${h.provinceEn}`;

/** 24-hour emergency first, then by province, then by name, in the reader's language. */
export function sortHospitals(items: Hospital[], lang: Lang): Hospital[] {
  const collator = new Intl.Collator(lang === 'lo' ? 'lo' : 'en');
  return [...items].sort(
    (a, b) =>
      Number(b.emergency24h) - Number(a.emergency24h) ||
      collator.compare(
        lang === 'lo' ? a.provinceLo : a.provinceEn,
        lang === 'lo' ? b.provinceLo : b.provinceEn,
      ) ||
      collator.compare(hospitalName(a, lang), hospitalName(b, lang)) ||
      a.id.localeCompare(b.id),
  );
}

/** The saved list, or null. Never touches the network. */
export async function savedHospitals(): Promise<HospitalList | null> {
  try {
    const raw = await store.read();
    if (!raw) return null;
    const body = JSON.parse(raw) as { savedAt?: unknown; items?: unknown };
    const items = parseHospitals(body);
    const savedAt = typeof body.savedAt === 'string' ? body.savedAt : null;
    return items && savedAt ? { savedAt, items } : null;
  } catch {
    return null;
  }
}

/** The current directory, saved for offline; on any failure the saved copy, if any. */
export async function loadHospitals(now = () => new Date()): Promise<HospitalLoad> {
  try {
    const items = parseHospitals(await request<unknown>('/facilities'));
    if (items) {
      const list = { savedAt: now().toISOString(), items };
      try {
        await store.write(JSON.stringify(list));
      } catch {
        // Storage full: the live list still shows now.
      }
      return { list, source: 'live' };
    }
  } catch {
    // Offline, signed out or the server failed: fall back below.
  }
  const saved = await savedHospitals();
  return saved ? { list: saved, source: 'saved' } : { list: null, source: 'none' };
}
