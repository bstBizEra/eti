// Admin Settings (ADR-060, migration 049). Contracts for versioned business settings that
// change without a code release. Step 1 ships the `contacts` section; later steps add
// sign-in providers (050), insurer partners (051) and products/rates (052) to the same
// lifecycle. Screens that only need a type import it with `import type`, so zod stays out
// of their bundle.
import { z } from 'zod';
import { diffRuleBodies, type RuleChange } from './rules.js';

/** Feature flag for the Settings screen and every admin settings endpoint (default off). */
export const settingsFlag = 'admin.settings';

/** Every section the database accepts (migration 049 CHECK). */
export const settingSections = [
  'contacts',
  'signin_providers',
  'insurer_partners',
  'products',
] as const;
export type SettingSection = (typeof settingSections)[number];
/** Sections the API serves today; the rest arrive in later steps and answer 404 until then. */
export const liveSettingSections = ['contacts'] as const satisfies readonly SettingSection[];
export type LiveSettingSection = (typeof liveSettingSections)[number];
export const isLiveSection = (s: string): s is LiveSettingSection =>
  (liveSettingSections as readonly string[]).includes(s);

/**
 * Sections their author may publish alone (submit and approve in one step), still with a
 * full audit record. Every other section needs a second admin or finance member
 * (four-eyes). Mirrors `setting_section_self_publish` in migration 049.
 */
export const selfPublishSections = ['contacts'] as const satisfies readonly SettingSection[];
export const needsSecondApprover = (s: SettingSection) =>
  !(selfPublishSections as readonly string[]).includes(s);

/** Sections served signed-out by GET /api/v1/settings/<section>. Mirrors settings_public. */
export const publicSettingSections = ['contacts'] as const satisfies readonly SettingSection[];

export const settingStatuses = ['draft', 'submitted', 'approved', 'rejected', 'retired'] as const;
export type SettingStatus = (typeof settingStatuses)[number];

/** Operations admins write drafts; admins or finance decide. Staff and finance read. */
export const settingAuthorRoles = ['admin'] as const;
export const settingApproverRoles = ['admin', 'finance'] as const;
export const settingReaderRoles = ['admin', 'staff', 'finance'] as const;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable();
/** A phone number as printed: digits, spaces, +, -, ( and ), with 3 to 20 digits. */
const phone = z
  .string()
  .trim()
  .max(30)
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .refine(
    (v) => v === null || (/^\+?[0-9 ()-]+$/.test(v) && /^(?:\D*\d){3,20}\D*$/.test(v)),
    'Use digits, spaces, +, - and brackets only, for example +856 21 000 000.',
  );
const email = z
  .string()
  .trim()
  .max(120)
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .refine((v) => v === null || z.email().safeParse(v).success, 'Enter a valid email address.');
const website = z
  .string()
  .trim()
  .max(200)
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .refine(
    (v) => v === null || /^https:\/\/[^\s/$.?#].[^\s]*$/i.test(v),
    'Start the website with https://',
  );
/** English and Lao text; either may be empty. */
const bilingual = (max: number) =>
  z.object({ en: optionalText(max), lo: optionalText(max) }).strict();

/**
 * Public contact details of eTravel operations. Shown on the ePolicy, the traveller help
 * pages and the public verification page. Public data only: no personal phone numbers.
 */
export const contactsSchema = z
  .object({
    /** 24/7 assistance hotline printed on the ePolicy and traveller screens. */
    supportHotline: phone,
    /** Hours the hotline is staffed, for example "24 hours, 7 days". */
    hotlineHours: bilingual(80),
    supportEmail: email,
    /** WhatsApp, LINE or another messaging number, if any. */
    messagingNumber: phone,
    website,
    officeAddress: bilingual(300),
    /** Where complaints go when a traveller is unhappy with a decision. */
    complaintsEmail: email,
  })
  .strict();
export type Contacts = z.infer<typeof contactsSchema>;

/** Version 1 when nothing is set: every field empty, so screens show nothing in its place. */
export const emptyContacts: Contacts = {
  supportHotline: null,
  hotlineHours: { en: null, lo: null },
  supportEmail: null,
  messagingNumber: null,
  website: null,
  officeAddress: { en: null, lo: null },
  complaintsEmail: null,
};

export type SettingBodies = { contacts: Contacts };
export type SettingBody = SettingBodies[LiveSettingSection];
export const settingBodySchemas = { contacts: contactsSchema } as const;
export const settingDefaults: SettingBodies = { contacts: emptyContacts };

/** Validates a body for its section; throws a ZodError (400 VALIDATION_ERROR at the API). */
export function parseSettingBody<S extends LiveSettingSection>(
  section: S,
  body: unknown,
): SettingBodies[S] {
  return settingBodySchemas[section].parse(body) as SettingBodies[S];
}

/** One version as the console shows it. */
export type SettingVersion = {
  id: string;
  section: LiveSettingSection;
  version: number;
  status: SettingStatus;
  body: SettingBody;
  note: string | null;
  revision: number;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  submittedById: string | null;
  submittedByName: string | null;
  submittedAt: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  retiredAt: string | null;
};
export type SettingVersionList = { items: SettingVersion[] };

export type SettingChange = RuleChange;
export type SettingDiff = {
  from: Pick<SettingVersion, 'id' | 'section' | 'version' | 'status'>;
  to: Pick<SettingVersion, 'id' | 'section' | 'version' | 'status'>;
  changes: SettingChange[];
};
export const diffSettingBodies = (before: unknown, after: unknown): SettingChange[] =>
  diffRuleBodies(before, after);

/**
 * Signed-out view of the contacts section (GET /api/v1/settings/contacts). Every field is
 * null until an approved version sets it; consumers print nothing in place of a null.
 */
export type PublicContacts = Contacts & {
  version: number | null;
  approvedAt: string | null;
};

/** Read-only System section: feature flags (release tool only) and fixed safety limits. */
export type SettingsSystem = {
  flags: { key: string; description: string; defaultEnabled: boolean; enabledForYou: boolean }[];
  limits: { id: string; label: string; value: string; source: string }[];
  changedBy: string;
};
