import type { Traveller, TravellerGender } from './contracts.js';
import { travellerSchema } from './contracts.js';

// One roster model for every place a group or family roster is typed (data-input review
// M1/M2, 13 Dec 2026): the draft roster, group checkout and agency roster changes. The
// columns, their order, the per-row check and the guidance text live here so each editor
// and the server's file import say the same thing about the same row.

/** Roster columns in the order every editor shows them. */
export const rosterFields = [
  'name',
  'nationality',
  'gender',
  'birthDate',
  'documentNumber',
] as const;
export type RosterField = (typeof rosterFields)[number];

/** English source labels (translated by the web app's t()). */
export const rosterFieldLabel: Record<RosterField, string> = {
  name: 'Full name',
  nationality: 'Nationality',
  gender: 'Gender',
  birthDate: 'Date of birth',
  documentNumber: 'Travel document number',
};

/** What to do about a field that fails the traveller contract. Shared with the server import. */
export const rosterGuidance: Record<RosterField, string> = {
  name: 'Enter a full name (2–160 characters).',
  nationality: 'Use a two-letter nationality code.',
  birthDate: 'Use a valid date in YYYY-MM-DD format.',
  documentNumber: 'Enter a travel document number (3–40 characters).',
  gender: 'Use M, F or X for gender, or leave it empty.',
};
/** Shown when a roster needs gender (group payment prints it on the ePolicy) and it is empty. */
export const genderRequired = 'Choose the gender shown on the travel document.';

export type RosterIssue = { field: RosterField; message: string };

/** A row nobody has started: no name, document, birth date or gender. */
export const blankRosterRow = (row: Traveller) =>
  !row.name.trim() && !row.documentNumber.trim() && !row.birthDate && !row.gender;

/**
 * The first problem with one roster row, in column order, or null when the row is complete.
 * `requireGender` is for group payment, where the ePolicy prints gender (H5).
 */
export function rowIssue(row: Traveller, options: { requireGender?: boolean } = {}) {
  const parsed = travellerSchema.safeParse(row);
  const bad = new Set<string>(
    parsed.success ? [] : parsed.error.issues.map((issue) => String(issue.path[0])),
  );
  if (options.requireGender && !row.gender) bad.add('gender');
  const field = rosterFields.find((name) => bad.has(name));
  if (!field) return null;
  return {
    field,
    message: field === 'gender' && !row.gender ? genderRequired : rosterGuidance[field],
  } satisfies RosterIssue;
}

/** M, F or X from a pasted cell, or null when the cell is not a recognised gender. */
export function genderOf(cell: string): TravellerGender | null {
  const v = cell.trim().toLowerCase();
  if (['m', 'male', 'ຊາຍ'].includes(v)) return 'M';
  if (['f', 'female', 'ຍິງ'].includes(v)) return 'F';
  if (['x', 'unspecified', 'ບໍ່ລະບຸ'].includes(v)) return 'X';
  return null;
}

export type RosterParse = {
  travellers: Traveller[];
  errors: { line: number; message: string; field?: RosterField }[];
};

/**
 * Reads pasted spreadsheet rows: name, nationality (two letters), date of birth
 * (YYYY-MM-DD), travel document number and, optionally, gender (M, F or X; "male", "female"
 * and the Lao words are accepted), separated by tabs or commas. A header row whose
 * first cell says "name" is skipped. Rows that fail the traveller contract are reported by
 * line with the same guidance as the file import, and left out; nothing is saved until the
 * roster is saved.
 */
export function parseRosterText(text: string, limit = 1000): RosterParse {
  const travellers: Traveller[] = [];
  const errors: RosterParse['errors'] = [];
  const lines = text.split(/\r?\n/);
  for (const [n, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) continue;
    const cells = line.split(line.includes('\t') ? '\t' : ',').map((c) => c.trim());
    if (n === 0 && /^(full\s*)?name$/i.test(cells[0] ?? '')) continue;
    if (travellers.length >= limit) {
      errors.push({ line: n + 1, message: `More than ${limit} travellers.` });
      break;
    }
    const [name = '', nationality = '', birthDate = '', documentNumber = '', genderCell = ''] =
      cells;
    const gender = genderOf(genderCell);
    const parsed = travellerSchema.safeParse({
      name,
      nationality,
      birthDate,
      documentNumber,
      ...(genderCell ? { gender: gender ?? genderCell } : {}),
    });
    if (parsed.success) {
      travellers.push(parsed.data);
      continue;
    }
    const bad = new Set(parsed.error.issues.map((issue) => String(issue.path[0])));
    const field = rosterFields.find((f) => bad.has(f));
    errors.push({
      line: n + 1,
      message: field ? rosterGuidance[field] : 'Check this row against the template.',
      ...(field ? { field } : {}),
    });
  }
  return { travellers, errors };
}
