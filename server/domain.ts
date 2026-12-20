import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import {
  applicationSchema,
  travellerSchema,
  type Application,
  type Traveller,
  type FieldError,
} from '../shared/contracts.js';
import { referenceErrors } from './references.js';
import { rosterGuidance } from '../shared/roster.js';
import { baseDayFieldRule, type DayFieldRule } from '../shared/teletour.js';
import { maxTripDays, tripLengthErrors } from '../shared/tripDates.js';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const contentHash = (value: unknown) => hash(canonical(value));
export const insuredHash = (rows: Traveller[]) =>
  contentHash(rows.map(({ membershipId: _membershipId, ...row }) => canonical(row)).sort());
/**
 * Sealed values (AES-256-GCM, AAD bound to tenant and resource). Every value carries the key
 * version that sealed it, `vN:` + base64(iv | tag | body).
 * - Unprefixed (before S10, ADR-097): sealed with DATA_ENCRYPTION_KEY itself. Read only.
 * - `v1`: an HKDF sub-key of DATA_ENCRYPTION_KEY (label `etravel-data-aes-v1`).
 * - `v2` and later (ADR-105): independent 32-byte keys from DATA_SEAL_KEYS, so the sealing key
 *   can be replaced without touching DATA_ENCRYPTION_KEY, which also roots lookup hashes.
 * DATA_SEAL_KEY_VERSION names the version new writes use (default `v1`). Every version that
 * still seals stored data must stay configured; `npm run seal:rotate` moves stored values to
 * the current version and reports what is left, so an old key is retired only at zero.
 */
const versionPattern = /^v([1-9]\d{0,2})$/;
export type SealKeyring = { current: string; keys: ReadonlyMap<string, Buffer> };
/** Reads DATA_SEAL_KEYS (`v2:<base64>,v3:<base64>`) and DATA_SEAL_KEY_VERSION; throws if unsafe. */
export function parseSealKeyring(env: {
  DATA_SEAL_KEYS?: string;
  DATA_SEAL_KEY_VERSION?: string;
}): SealKeyring {
  const keys = new Map<string, Buffer>();
  for (const entry of (env.DATA_SEAL_KEYS ?? '').split(',')) {
    if (!entry.trim()) continue;
    const at = entry.indexOf(':');
    const version = entry.slice(0, at).trim(),
      raw = Buffer.from(entry.slice(at + 1).trim(), 'base64');
    if (at < 1 || !versionPattern.test(version) || version === 'v1')
      throw new Error('DATA_SEAL_KEYS entries are vN:<base64 key> with N of 2 or more.');
    if (raw.length !== 32) throw new Error(`DATA_SEAL_KEYS ${version} must be 32 bytes, base64.`);
    if (keys.has(version)) throw new Error(`DATA_SEAL_KEYS lists ${version} twice.`);
    keys.set(version, raw);
  }
  const current = (env.DATA_SEAL_KEY_VERSION ?? '').trim() || 'v1';
  if (current !== 'v1' && !keys.has(current))
    throw new Error(`DATA_SEAL_KEY_VERSION ${current} has no key in DATA_SEAL_KEYS.`);
  return { current, keys };
}
let keyring: SealKeyring | undefined;
/** The process keyring, read from the environment once (loadConfig reads it at start). */
export function sealKeyring(): SealKeyring {
  return (keyring ??= parseSealKeyring(process.env));
}
/** Tests and the rotation tool replace the keyring; `undefined` reads the environment again. */
export function useSealKeyring(next: SealKeyring | undefined) {
  keyring = next;
}
const derivedKeys = new Map<string, Buffer>();
function sealKey(key: string, version: string | null) {
  if (version === null) return Buffer.from(key, 'base64');
  if (version === 'v1') {
    let derived = derivedKeys.get(key);
    if (!derived) {
      derived = Buffer.from(
        hkdfSync('sha256', Buffer.from(key, 'base64'), Buffer.alloc(0), 'etravel-data-aes-v1', 32),
      );
      derivedKeys.set(key, derived);
    }
    return derived;
  }
  const own = sealKeyring().keys.get(version);
  if (!own) throw new Error(`Sealed value version ${version} has no configured key.`);
  return own;
}
/** The key version of a sealed value: `vN`, or null for a value from before versions. */
export function sealedVersion(value: string): string | null {
  return /^(v\d{1,3}):/.exec(value)?.[1] ?? null;
}
export function encrypt(value: unknown, aad: string, key: string): string {
  const version = sealKeyring().current;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sealKey(key, version), iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return `${version}:` + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}
export function decrypt<T>(value: string, aad: string, key: string): T {
  const version = sealedVersion(value);
  const data = Buffer.from(version ? value.slice(version.length + 1) : value, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', sealKey(key, version), data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(12, 28));
  cipher.setAAD(Buffer.from(aad));
  return JSON.parse(
    Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8'),
  ) as T;
}
export const validateInsuranceSubmission = (input: unknown): FieldError[] =>
  validate(input, false, false);
/** TeleTour checks; `dayRule` says whether meals and shopping are required (ADR-100). */
export const validateSubmission = (
  input: unknown,
  dayRule: DayFieldRule = baseDayFieldRule,
): FieldError[] => validate(input, true, true, dayRule);
export const validateLegacyGroupSubmission = (input: unknown): FieldError[] =>
  validate(input, true, false);
function validate(
  input: unknown,
  requireTour: boolean,
  requireEntry: boolean,
  dayRule: DayFieldRule = baseDayFieldRule,
): FieldError[] {
  const parsed = applicationSchema.safeParse(input);
  if (!parsed.success)
    return parsed.error.issues.map((e) => ({ path: e.path.join('.'), message: e.message }));
  const p = parsed.data,
    errors: FieldError[] = [];
  errors.push(...referenceErrors(p, requireTour));
  if (p.endDate < p.startDate)
    errors.push({ path: 'endDate', message: 'End date must follow the start date.' });
  errors.push(...tripLengthErrors(p.startDate, p.endDate));
  if (!p.travellers.length)
    errors.push({ path: 'travellers', message: 'Add at least one traveller.' });
  const seen = new Set<string>();
  p.travellers.forEach((row, i) => {
    const identity = `${row.nationality}:${row.documentNumber.toUpperCase().replace(/\s/g, '')}`;
    if (seen.has(identity))
      errors.push({
        path: `travellers.${i}.documentNumber`,
        message: 'Duplicate traveller document.',
      });
    seen.add(identity);
    if (row.birthDate >= p.startDate)
      errors.push({
        path: `travellers.${i}.birthDate`,
        message: 'Birth date must be before travel.',
      });
  });
  if (p.kind === 'group' && requireTour) {
    if (requireEntry && !p.entryPoint)
      errors.push({ path: 'entryPoint', message: 'Entry point is required.' });
    if (requireEntry && !p.exitPoint)
      errors.push({ path: 'exitPoint', message: 'Exit point is required.' });
    for (const field of ['companyLicence', 'guideLicence'] as const) {
      if (!p[field])
        errors.push({ path: field, message: 'Licence details are required for group review.' });
      else if (p[field].expiresOn < p.endDate)
        errors.push({ path: field, message: 'Licence must be valid through the trip.' });
    }
    if (p.vehicles && p.vehicleLicence)
      errors.push({ path: 'vehicles', message: 'Use one vehicle assignment format.' });
    if (!p.vehicles && !p.vehicleLicence)
      errors.push({ path: 'vehicles', message: 'Add vehicle assignments for every traveller.' });
    if (p.vehicleLicence && p.vehicleLicence.expiresOn < p.endDate)
      errors.push({ path: 'vehicleLicence', message: 'Licence must be valid through the trip.' });
    if (p.vehicleLicence && p.vehicleLicence.capacity < p.travellers.length)
      errors.push({
        path: 'vehicleLicence',
        message: 'Vehicle capacity is below the traveller count.',
      });
    if (p.vehicles) {
      const roster = new Set(p.travellers.map((row) => row.membershipId));
      const assigned = new Set<string>();
      const vehicleNumbers = new Set<string>();
      if (roster.has(undefined) || roster.size !== p.travellers.length)
        errors.push({
          path: 'travellers',
          message: 'Vehicle assignments need unique saved traveller IDs.',
        });
      p.vehicles.forEach((vehicle, index) => {
        const number = vehicle.number.toUpperCase().replace(/\s/g, '');
        if (vehicleNumbers.has(number))
          errors.push({
            path: `vehicles.${index}.number`,
            message: 'Vehicle licence is duplicated.',
          });
        vehicleNumbers.add(number);
        if (vehicle.expiresOn < p.endDate)
          errors.push({
            path: `vehicles.${index}.expiresOn`,
            message: 'Licence must be valid through the trip.',
          });
        if (vehicle.travellerIds.length > vehicle.capacity)
          errors.push({
            path: `vehicles.${index}.capacity`,
            message: 'Assigned travellers exceed vehicle capacity.',
          });
        vehicle.travellerIds.forEach((id) => {
          if (!roster.has(id) || assigned.has(id))
            errors.push({
              path: `vehicles.${index}.travellerIds`,
              message: 'Assignment is stale or duplicated.',
            });
          assigned.add(id);
        });
      });
      if (assigned.size !== p.travellers.length)
        errors.push({
          path: 'vehicles',
          message: 'Assign every traveller to exactly one vehicle.',
        });
    }
    const days = Math.round((Date.parse(p.endDate) - Date.parse(p.startDate)) / 86400000) + 1;
    const unique = new Set(p.itinerary.map((d) => d.date));
    if (
      days > maxTripDays ||
      days < 1 ||
      p.itinerary.length !== days ||
      unique.size !== days ||
      p.itinerary.some(
        (d) =>
          d.date < p.startDate ||
          d.date > p.endDate ||
          !d.route ||
          !d.stay ||
          (dayRule.requireMeals && !d.meals) ||
          (dayRule.requireShopping && !d.shopping),
      )
    )
      errors.push({
        path: 'itinerary',
        message:
          'Provide one complete itinerary day per travel date (maximum 60 days). Use “None” when an activity does not apply.',
      });
  }
  return errors;
}
export function parseManifest(csv: string): {
  rows: Traveller[];
  errors: FieldError[];
  sourceRows: number[];
} {
  if (Buffer.byteLength(csv) > 512000)
    return { rows: [], errors: [{ path: 'file', message: 'CSV exceeds 500 KB.' }], sourceRows: [] };
  let raw: { record: Record<string, string>; info: { lines: number } }[];
  let invalidHeader = false;
  try {
    raw = parse(csv, {
      columns: (header: string[]) => {
        // Gender is an optional fifth column (H5); four-column files still import.
        const names = header.map((name) => name.trim()),
          required = ['name', 'nationality', 'birthDate', 'documentNumber'],
          allowed = new Set([...required, 'gender']);
        if (
          new Set(names).size !== names.length ||
          names.some((name) => !allowed.has(name)) ||
          required.some((name) => !names.includes(name))
        ) {
          invalidHeader = true;
          throw new Error('Invalid manifest header');
        }
        return names;
      },
      bom: true,
      skip_empty_lines: true,
      max_record_size: 2000,
      trim: true,
      info: true,
    });
  } catch {
    return {
      rows: [],
      errors: [
        {
          path: 'file',
          message: invalidHeader
            ? 'Use the supplied template without duplicate or unknown headers.'
            : 'Malformed CSV. Use the supplied template.',
        },
      ],
      sourceRows: [],
    };
  }
  if (raw.length > 1000)
    return {
      rows: [],
      errors: [{ path: 'file', message: 'Maximum 1,000 travellers per import.' }],
      sourceRows: [],
    };
  const rows: Traveller[] = [],
    errors: FieldError[] = [],
    sourceRows: number[] = [],
    seen = new Set<string>();
  let quotedCrLf = 0;
  const guidance = rosterGuidance;
  raw.forEach(({ record, info }) => {
    const fields = Object.values(record);
    // csv-parse counts both bytes of a quoted CRLF; report the record's first physical line.
    quotedCrLf += fields.reduce((n, value) => n + (value.match(/\r\n/g)?.length ?? 0), 0);
    const row =
      info.lines -
      quotedCrLf -
      fields.reduce((n, value) => n + (value.match(/\r\n|\r|\n/g)?.length ?? 0), 0);
    // An empty gender cell is left out; a filled one is read in capitals ("f" is F).
    const { gender, ...rest } = record;
    const p = travellerSchema.safeParse(
      gender?.trim() ? { ...rest, gender: gender.trim().toUpperCase() } : rest,
    );
    if (!p.success) {
      const invalidFields = new Set<string>();
      for (const issue of p.error.issues) {
        const field = String(issue.path[0]);
        if (invalidFields.has(field)) continue;
        invalidFields.add(field);
        errors.push({
          path: `row ${row}.${field}`,
          message:
            guidance[field as keyof typeof guidance] ?? 'Check this row against the template.',
        });
      }
      return;
    }
    const identity = `${p.data.nationality}:${p.data.documentNumber.toUpperCase().replace(/\s/g, '')}`;
    if (seen.has(identity)) {
      errors.push({
        path: `row ${row}.documentNumber`,
        message: 'Duplicate traveller document in this file.',
      });
      return;
    }
    seen.add(identity);
    rows.push(p.data);
    sourceRows.push(row);
  });
  return { rows, errors, sourceRows };
}
/**
 * What a ministry reviewer (tourism or security stage) sees of a snapshot: the tourist list
 * (name and nationality), the travel plan, and the declared company, guide and vehicle
 * licences with their numbers to look up (Vily, 6 December 2026, UX test finding 11). Every
 * licence stays DECLARED_UNVERIFIED. Traveller document numbers and birth dates stay out.
 */
export function reviewerProjection(p: Application) {
  const declared = (l: { number: string; expiresOn: string } | undefined) =>
    l ? { number: l.number, expiresOn: l.expiresOn, provenance: 'DECLARED_UNVERIFIED' } : null;
  return {
    ...p,
    travellers: p.travellers.map(({ name, nationality }) => ({ name, nationality })),
    companyLicence: declared(p.companyLicence),
    guideLicence: declared(p.guideLicence),
    vehicleLicence: p.vehicleLicence
      ? { ...declared(p.vehicleLicence)!, capacity: p.vehicleLicence.capacity }
      : null,
    vehicles:
      p.vehicles?.map((vehicle) => ({
        number: vehicle.number,
        expiresOn: vehicle.expiresOn,
        capacity: vehicle.capacity,
        travellerIndexes: vehicle.travellerIds.map((id) =>
          p.travellers.findIndex((row) => row.membershipId === id),
        ),
        provenance: 'DECLARED_UNVERIFIED',
      })) ?? null,
  };
}

// Keyset cursor for (created_at, id) DESC pages. The token is base64url so clients treat it
// as opaque; it carries only a microsecond UTC timestamp and a row UUID, never personal data.
const cursorPattern =
  /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
export const encodeCursor = (at: string, id: string) => {
  if (!cursorPattern.test(`${at}|${id}`)) throw new Error('Cursor position is malformed.');
  return Buffer.from(`${at}|${id}`, 'utf8').toString('base64url');
};
/** Returns the position, or null for anything that is not a token from encodeCursor. */
export function decodeCursor(token: string): { at: string; id: string } | null {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(token)) return null;
  const match = Buffer.from(token, 'base64url').toString('utf8').match(cursorPattern);
  if (!match || match[1].startsWith('0000-')) return null;
  const date = new Date(match[1]);
  // Rejects impossible calendar values such as 30 February, which Date would roll over.
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 19) !== match[1].slice(0, 19))
    return null;
  return { at: match[1], id: match[2] };
}
