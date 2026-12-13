// eTravel support contacts for Help (ADR-060): the signed-out Settings view
// GET /api/v1/settings/contacts, the same answer the web prints on the ePolicy. Every field is
// null until an approved Settings version sets it, and the screen prints nothing in place of
// a null. The last good answer is kept on the phone (public data only) so Help still shows
// it offline.
import { File, Paths } from 'expo-file-system';
import { getJson } from './api';
import type { Lang } from './i18n';

/** The fields Help shows (a local copy of shared/settings.ts `PublicContacts`, which uses zod). */
export type SupportContacts = {
  supportHotline: string | null;
  hotlineHours: { en: string | null; lo: string | null };
  supportEmail: string | null;
  messagingNumber: string | null;
  website: string | null;
};

export const noContacts: SupportContacts = {
  supportHotline: null,
  hotlineHours: { en: null, lo: null },
  supportEmail: null,
  messagingNumber: null,
  website: null,
};

export type ContactsLoad = { contacts: SupportContacts; source: 'live' | 'saved' | 'none' };

export interface ContactsStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}
const fileName = 'etravel-contacts-v1.json';
export const fileContactsStore: ContactsStore = {
  read: async () => {
    const file = new File(Paths.document, fileName);
    return file.exists ? file.text() : null;
  },
  write: async (text) => new File(Paths.document, fileName).write(text),
};
let store: ContactsStore = fileContactsStore;
export const setContactsStore = (next: ContactsStore) => {
  store = next;
};

const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value.trim() : null;
/** Dialable characters only, so a bad value never reaches the phone dialler. */
const phone = (value: unknown) => {
  const v = text(value, 40);
  return v && /^\+?[0-9][0-9 ()-]{2,30}$/.test(v) ? v : null;
};
const email = (value: unknown) => {
  const v = text(value, 120);
  return v && /^[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:]+$/.test(v) ? v : null;
};
const website = (value: unknown) => {
  const v = text(value, 200);
  return v && /^https:\/\/[^\s/$.?#].[^\s]*$/i.test(v) ? v : null;
};

/** Field by field copy of an API answer or the saved file; unusable values become null. */
export function parseContacts(body: unknown): SupportContacts {
  const row = (body ?? {}) as Record<string, unknown>;
  const hours = (row.hotlineHours ?? {}) as Record<string, unknown>;
  return {
    supportHotline: phone(row.supportHotline),
    hotlineHours: { en: text(hours.en, 80), lo: text(hours.lo, 80) },
    supportEmail: email(row.supportEmail),
    messagingNumber: phone(row.messagingNumber),
    website: website(row.website),
  };
}

export const hasContacts = (c: SupportContacts) =>
  !!(c.supportHotline || c.supportEmail || c.messagingNumber || c.website);

/** `tel:` with only the digits and a leading +. */
export const telLink = (number: string) => `tel:${number.replace(/[^\d+]/g, '')}`;
/** `mailto:` for an address parseContacts already checked (no spaces, quotes or brackets). */
export const mailLink = (address: string) => `mailto:${address}`;

/** Hotline hours in the reader's language; the other language stands in for an empty one. */
export const hoursText = (c: SupportContacts, lang: Lang) =>
  lang === 'lo'
    ? (c.hotlineHours.lo ?? c.hotlineHours.en)
    : (c.hotlineHours.en ?? c.hotlineHours.lo);

/** The saved copy, or nothing. Never touches the network. */
export async function savedContacts(): Promise<ContactsLoad> {
  try {
    const raw = await store.read();
    if (raw) {
      const contacts = parseContacts(JSON.parse(raw));
      if (hasContacts(contacts)) return { contacts, source: 'saved' };
    }
  } catch {
    // An unreadable file reads as nothing saved.
  }
  return { contacts: noContacts, source: 'none' };
}

/** Settings' current contacts, saved for offline; on any failure the saved copy. */
export async function loadContacts(): Promise<ContactsLoad> {
  try {
    const contacts = parseContacts(await getJson<unknown>('/settings/contacts'));
    try {
      await store.write(JSON.stringify(contacts));
    } catch {
      // Storage full: the live answer still shows now.
    }
    return { contacts, source: 'live' };
  } catch {
    return savedContacts();
  }
}
