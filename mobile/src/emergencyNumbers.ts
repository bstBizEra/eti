// Emergency numbers for Help & SOS (12 Dec 2026 UX test N5; ADR-063). The numbers belong to
// admin Settings: the app reads the same signed-out list the web uses
// (GET /api/v1/settings/emergency-numbers), keeps the last good answer on the phone for
// offline use, and falls back to the bundled list (shared/emergencyNumbers.ts) only on a
// first run with no network. Nothing personal is stored: the file holds the public list.
import { File, Paths } from 'expo-file-system';
import {
  emergencyNumbers as bundledNumbers,
  type EmergencyNumber,
} from '../../shared/emergencyNumbers';
import { getJson } from './api';

export type NumbersSource = 'live' | 'saved' | 'bundled';
export type NumbersLoad = { numbers: readonly EmergencyNumber[]; source: NumbersSource };

/** Where the saved list lives. Swappable so tests run without the native file system. */
export interface NumbersStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

const fileName = 'etravel-emergency-numbers-v1.json';
export const fileNumbersStore: NumbersStore = {
  read: async () => {
    const file = new File(Paths.document, fileName);
    return file.exists ? file.text() : null;
  },
  write: async (text) => new File(Paths.document, fileName).write(text),
};
let store: NumbersStore = fileNumbersStore;
export const setNumbersStore = (next: NumbersStore) => {
  store = next;
};

const ids = new Set(['police', 'fire', 'ambulance', 'tourist_police']);
const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;

/**
 * The list from an API answer or the saved file, or null when it is not a usable list:
 * police, fire and ambulance present, each service once, dialable digits only. A bad answer
 * never replaces a good list.
 */
export function parseNumbers(body: unknown): EmergencyNumber[] | null {
  const list = (body as { numbers?: unknown } | null)?.numbers;
  if (!Array.isArray(list) || list.length < 3 || list.length > ids.size) return null;
  const out: EmergencyNumber[] = [];
  for (const raw of list) {
    const row = raw as Partial<EmergencyNumber> | null;
    if (
      !row ||
      !ids.has(row.id as string) ||
      typeof row.number !== 'string' ||
      !/^[0-9+*#][0-9+*# -]{1,19}$/.test(row.number) ||
      !text(row.label?.en, 80) ||
      !text(row.label?.lo, 80) ||
      (row.status !== 'confirmed' && row.status !== 'unconfirmed')
    )
      return null;
    out.push({
      id: row.id as EmergencyNumber['id'],
      number: row.number,
      label: { en: row.label!.en, lo: row.label!.lo },
      status: row.status,
      source: typeof row.source === 'string' ? row.source.slice(0, 200) : '',
    });
  }
  const have = new Set<string>(out.map((row) => row.id));
  if (have.size !== out.length || !['police', 'fire', 'ambulance'].every((id) => have.has(id)))
    return null;
  return out;
}

/** The saved list, else the bundled one. Never touches the network. */
export async function savedNumbers(): Promise<NumbersLoad> {
  try {
    const raw = await store.read();
    const saved = raw ? parseNumbers(JSON.parse(raw)) : null;
    if (saved) return { numbers: saved, source: 'saved' };
  } catch {
    // An unreadable file falls through to the bundled list.
  }
  return { numbers: bundledNumbers, source: 'bundled' };
}

/** Settings' current list, saved for offline; on any failure the saved or bundled list. */
export async function loadNumbers(): Promise<NumbersLoad> {
  try {
    const live = parseNumbers(await getJson<unknown>('/settings/emergency-numbers'));
    if (live) {
      try {
        await store.write(JSON.stringify({ numbers: live }));
      } catch {
        // Storage full: the live list still shows now.
      }
      return { numbers: live, source: 'live' };
    }
  } catch {
    // Offline or the server failed: fall back below.
  }
  return savedNumbers();
}
