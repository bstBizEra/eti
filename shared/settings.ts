// Admin Settings (ADR-060, migration 049). Contracts for versioned business settings that
// change without a code release. Step 1 ships the `contacts` section; later steps add
// sign-in providers (050), insurer partners (051) and products/rates (052) to the same
// lifecycle. Screens that only need a type import it with `import type`, so zod stays out
// of their bundle.
import { z } from 'zod';
import { defaultTripDays, maxTripDays, vientianeToday } from './tripDates.js';
import { diffRuleBodies, type RuleChange } from './rules.js';
import { products as defaultProducts, type Product } from './products.js';
import { govDataSources } from './govDashboard.js';
import { insuranceGates, stageOrders } from './teletour.js';
import { displayCurrencies, type DisplayCurrency, type LakRates } from './money.js';
import { supportReopenDays, supportSla, ticketCategories, type TicketCategory } from './support.js';
import { stuckAfterHours } from './admin.js';
import { claimLinkHours } from './contracts.js';
import { COMMON_COUNTRIES, COUNTRY_CODES } from './countries.js';
import {
  emergencyNumbers as defaultEmergencyNumbers,
  type EmergencyNumber,
} from './emergencyNumbers.js';
import { dialCodePattern } from './phone.js';

/** Feature flag for the Settings screen and every admin settings endpoint (default off). */
export const settingsFlag = 'admin.settings';

/** Every section the database accepts (migration 049 CHECK). */
export const settingSections = [
  'contacts',
  'signin_providers',
  'insurer_partners',
  'products',
  'emergency_numbers',
  'gov_dashboard_policy',
  'exchange_rates',
  'service_times',
  'teletour_review_policy',
  'reference_lists',
] as const;
export type SettingSection = (typeof settingSections)[number];
/** Sections the API serves today; the rest arrive in later steps and answer 404 until then. */
export const liveSettingSections = [
  'contacts',
  'signin_providers',
  'insurer_partners',
  'products',
  'emergency_numbers',
  'gov_dashboard_policy',
  'exchange_rates',
  'service_times',
  'teletour_review_policy',
  'reference_lists',
] as const satisfies readonly SettingSection[];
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
export const publicSettingSections = [
  'contacts',
  'insurer_partners',
  'products',
  'emergency_numbers',
  'exchange_rates',
  'service_times',
  'reference_lists',
] as const satisfies readonly SettingSection[];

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
    /**
     * Who answers for personal data at eTravel: a role (for example "Data protection
     * officer"), never a private person's details. Added in step 3 (ADR-062); older
     * versions without these keys read as not set.
     */
    dataProtectionOwner: optionalText(120).optional().default(null),
    dataProtectionEmail: email.optional().default(null),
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
  dataProtectionOwner: null,
  dataProtectionEmail: null,
};

/**
 * Traveller social sign-in providers (ADR-061). The release flags `traveller.signin.<id>` still
 * switch each provider on (ADR-046); these settings only carry its OAuth client registration.
 * The broker source slug equals the id (infra/identity/traveller-blueprints/eti-traveller.yaml).
 */
export const signinProviderIds = ['google', 'microsoft', 'facebook', 'line', 'wechat'] as const;
export type SigninProviderId = (typeof signinProviderIds)[number];
export const signinProviderNames: Record<SigninProviderId, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  facebook: 'Facebook',
  line: 'LINE',
  wechat: 'WeChat',
};
/** Where each provider's developer console issues the client ID and secret. */
export const signinProviderConsoles: Record<SigninProviderId, string> = {
  google: 'Google Cloud Console · APIs & Services · Credentials (OAuth client ID, Web)',
  microsoft: 'Microsoft Entra admin center · App registrations',
  facebook: 'Meta for Developers · App · Facebook Login',
  line: 'LINE Developers Console · LINE Login channel',
  wechat: 'WeChat Open Platform · Website Application (AppID / AppSecret)',
};
/** An OAuth client ID as providers issue them: no spaces, no quotes. */
const clientId = z
  .string()
  .trim()
  .max(200)
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .refine(
    (v) => v === null || /^[A-Za-z0-9._@:/+-]{3,200}$/.test(v),
    'A client ID has letters, digits and . _ @ : / + - only, without spaces.',
  );
const providerSchema = z.object({ clientId }).strict();
export const signinProvidersSchema = z
  .object({
    /**
     * Traveller self-registration with an email code (feature flag `traveller.signin`). Decision
     * D-B (15 Dec 2026): switched here with a second admin's approval, which applies it
     * (migration 083). Left out, approval leaves the flag as it is: `tests/signin.test.ts`
     * owns that flag while test files run in parallel.
     */
    travellerSignup: z.boolean().optional(),
    /**
     * One-time-code sign-in defaults (data-input review M5, ADR-101, migration 086): the channel
     * selected first and the dial code beside the phone field. Left out: email, +856.
     */
    otpDefaultChannel: z.enum(['email', 'sms']).optional(),
    phoneCountryCode: z
      .string()
      .regex(dialCodePattern, 'Use + and 1 to 4 digits, for example +856.')
      .optional(),
    providers: z
      .object({
        google: providerSchema,
        microsoft: providerSchema
          .extend({
            /** Entra sign-in audience: personal accounts (Hotmail/Outlook) use `consumers`. */
            audience: z.enum(['consumers', 'common', 'organizations']),
          })
          .strict(),
        facebook: providerSchema,
        line: providerSchema,
        wechat: providerSchema,
      })
      .strict(),
  })
  .strict();
export type SigninProviders = z.infer<typeof signinProvidersSchema>;
export const emptySigninProviders: SigninProviders = {
  providers: {
    google: { clientId: null },
    microsoft: { clientId: null, audience: 'consumers' },
    facebook: { clientId: null },
    line: { clientId: null },
    wechat: { clientId: null },
  },
};

/**
 * Insurer partners (ADR-062, migration 051). Replaces the placeholder insurers A-E: each entry
 * is a brand quotes carry (`id`), the insurer organisation that answers its tasks, claims,
 * refunds and settlements (`tenantId`), its public contacts and logo, the partner agreement
 * and refund/claim terms summaries. Only `active` partners can be quoted or paid; a
 * `suspended` partner still answers its existing policies. Four-eyes like every sensitive
 * section. Contact person details stay in the console; the public directory omits them.
 */
export const insurerStatuses = ['onboarding', 'active', 'suspended'] as const;
export type InsurerStatus = (typeof insurerStatuses)[number];
export const agreementStatuses = ['none', 'negotiating', 'signed', 'expired'] as const;
export type AgreementStatus = (typeof agreementStatuses)[number];
export const insurerLimit = 12;
/** sha256 of an uploaded logo (GET /api/v1/settings/assets/<sha>). */
export const assetShaSchema = z.string().regex(/^[0-9a-f]{64}$/, 'Upload the logo again.');
export const logoMaxBytes = 150 * 1024;
export const logoMimes = ['image/png', 'image/jpeg', 'image/webp'] as const;
const isoDate = z
  .string()
  .trim()
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .refine(
    (v) => v === null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))),
    'Use a date like 2026-12-31.',
  );
export const insurerPartnerSchema = z
  .object({
    /** Brand id stored on quotes: lowercase letters, digits and dashes. Never reused. */
    id: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9-]{1,39}$/, 'Use 2 to 40 lowercase letters, digits or dashes.'),
    name: z
      .object({
        en: z.string().trim().min(2, 'Enter the insurer name.').max(120),
        lo: optionalText(120),
      })
      .strict(),
    /** One to three letters shown where there is no logo. */
    mark: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{1,3}$/, 'Use one to three letters or digits.'),
    status: z.enum(insurerStatuses),
    /** The insurer organisation (portal) that answers this brand; required to be active. */
    tenantId: z.string().uuid().nullable(),
    logo: assetShaSchema.nullable(),
    hotline: phone,
    claimsEmail: email,
    website,
    address: bilingual(300),
    /** Partner account contact: console only, never in the public directory. */
    contactPerson: z.object({ name: optionalText(120), email, phone }).strict(),
    /** Data protection contact at the insurer (public: a role mailbox, not a person). */
    dataProtectionEmail: email,
    agreement: z
      .object({
        status: z.enum(agreementStatuses),
        reference: optionalText(80),
        signedOn: isoDate,
      })
      .strict(),
    /** Short summaries; the full wording lives at termsUrl. */
    refundTerms: bilingual(500),
    claimTerms: bilingual(500),
    termsUrl: website,
    /** True for the placeholder defaults: never real cover. */
    synthetic: z.boolean(),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.status === 'active' && !p.tenantId)
      ctx.addIssue({
        code: 'custom',
        path: ['tenantId'],
        message: 'An active insurer needs a portal. Create or choose one first.',
      });
  });
export type InsurerPartner = z.infer<typeof insurerPartnerSchema>;
export const insurerPartnersSchema = z
  .object({ insurers: z.array(insurerPartnerSchema).max(insurerLimit) })
  .strict()
  .superRefine((b, ctx) => {
    const seen = new Set<string>();
    b.insurers.forEach((p, i) => {
      if (seen.has(p.id))
        ctx.addIssue({
          code: 'custom',
          path: ['insurers', i, 'id'],
          message: 'Each insurer needs its own id.',
        });
      seen.add(p.id);
    });
    // One portal answers one brand: the insurer workspace finds its brand by its tenant.
    const portals = new Set<string>();
    b.insurers.forEach((p, i) => {
      if (!p.tenantId) return;
      if (portals.has(p.tenantId))
        ctx.addIssue({
          code: 'custom',
          path: ['insurers', i, 'tenantId'],
          message: 'Another insurer already uses this portal.',
        });
      portals.add(p.tenantId);
    });
    // The database keeps a version body under 60,000 bytes (migration 049).
    if (new TextEncoder().encode(JSON.stringify(b)).length > 58000)
      ctx.addIssue({
        code: 'custom',
        path: ['insurers'],
        message: 'Too much text. Shorten the terms summaries and link the full wording.',
      });
  });
export type InsurerPartners = z.infer<typeof insurerPartnersSchema>;

/** A new partner as the editor adds it: onboarding, no portal yet. */
export const newInsurerPartner = (id: string, name: string, mark: string): InsurerPartner => ({
  id,
  name: { en: name, lo: null },
  mark,
  status: 'onboarding',
  tenantId: null,
  logo: null,
  hotline: null,
  claimsEmail: null,
  website: null,
  address: { en: null, lo: null },
  contactPerson: { name: null, email: null, phone: null },
  dataProtectionEmail: null,
  agreement: { status: 'none', reference: null, signedOn: null },
  refundTerms: { en: null, lo: null },
  claimTerms: { en: null, lo: null },
  termsUrl: null,
  synthetic: false,
});
/** Seeded demonstration insurer tenants (scripts/database.ts): Insurer A is ...0201. */
export const demoInsurerTenantId = (index: number) =>
  `00000000-0000-4000-8000-${String(index + 201).padStart(12, '0')}`;
/**
 * Served until an insurer partners version is approved: the five placeholder insurers A-E
 * of ADR-013, routed to the seeded demonstration insurer tenants. Synthetic, not cover.
 */
export const defaultInsurerPartners: InsurerPartners = {
  insurers: ['A', 'B', 'C', 'D', 'E'].map((letter, index) => ({
    ...newInsurerPartner(`demo-${letter.toLowerCase()}`, `Placeholder insurer ${letter}`, letter),
    status: 'active' as const,
    tenantId: demoInsurerTenantId(index),
    synthetic: true,
  })),
};

/**
 * Public directory entry (GET /api/v1/insurers): what travellers, agencies, hospitals and the
 * ePolicy show. No contact person, agreement reference or portal id.
 */
export type PublicInsurer = Pick<
  InsurerPartner,
  | 'id'
  | 'name'
  | 'mark'
  | 'status'
  | 'logo'
  | 'hotline'
  | 'claimsEmail'
  | 'website'
  | 'address'
  | 'dataProtectionEmail'
  | 'refundTerms'
  | 'claimTerms'
  | 'termsUrl'
  | 'synthetic'
>;
export type PublicInsurers = { insurers: PublicInsurer[]; version: number | null };
export const publicInsurer = (p: InsurerPartner): PublicInsurer => ({
  id: p.id,
  name: p.name,
  mark: p.mark,
  status: p.status,
  logo: p.logo,
  hotline: p.hotline,
  claimsEmail: p.claimsEmail,
  website: p.website,
  address: p.address,
  dataProtectionEmail: p.dataProtectionEmail,
  refundTerms: p.refundTerms,
  claimTerms: p.claimTerms,
  termsUrl: p.termsUrl,
  synthetic: p.synthetic,
});
/** Insurer organisations (portals) an admin can route a brand to. */
export type InsurerPortal = { id: string; name: string; members: number };
export type InsurerPortalList = { items: InsurerPortal[] };
export type SettingAsset = { sha256: string; mime: string; bytes: number };

/**
 * Products, rates and commission (ADR-063, migration 052). Replaces the proposed workbook
 * packages and rate bands in shared/products.ts and the demonstration agency commission rate.
 * The server prices every quote from the approved version; a quote keeps the price, name and
 * terms version it was made with. Only `active` products can be quoted; a product already on
 * quotes cannot be removed (withdraw it instead). Four-eyes.
 */
export const productStatuses = ['active', 'withdrawn'] as const;
export const productLimit = 8;
const bandSchema = z
  .object({
    minDays: z.number().int().min(1).max(366),
    maxDays: z.number().int().min(1).max(366),
    /** Per traveller, in minor units (LAK has none: kip). */
    amountMinor: z.number().int().min(1).max(100_000_000_000),
  })
  .strict()
  .refine((b) => b.minDays <= b.maxDays, { message: 'The last day comes before the first.' });
const bilingualRequired = (max: number) =>
  z
    .object({
      en: z.string().trim().min(1, 'Enter the English text.').max(max),
      lo: optionalText(max),
    })
    .strict();
export const productSettingSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9-]{1,39}$/, 'Use 2 to 40 lowercase letters, digits or dashes.'),
    name: bilingualRequired(60),
    description: bilingualRequired(300),
    currency: z.literal('LAK'),
    bands: z.array(bandSchema).min(1, 'Add at least one price band.').max(12),
    features: z.array(bilingualRequired(300)).max(15),
    exclusions: bilingualRequired(1000),
    /** Names the approved wording; printed on quotes and the ePolicy. */
    termsVersion: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{3,60}$/, 'Use 3 to 60 letters, digits, dots, dashes or underscores.'),
    status: z.enum(productStatuses),
    synthetic: z.boolean(),
    /**
     * Suggested and selected by default for a new trip (ADR-085). At most one active product;
     * versions saved before it existed suggest the first active product.
     */
    suggested: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine((p, ctx) => {
    const sorted = [...p.bands].sort((a, b) => a.minDays - b.minDays);
    for (let i = 1; i < sorted.length; i++)
      if (sorted[i].minDays <= sorted[i - 1].maxDays)
        ctx.addIssue({
          code: 'custom',
          path: ['bands'],
          message: 'Price bands overlap. Each trip length needs exactly one price.',
        });
  });
export type ProductSetting = z.infer<typeof productSettingSchema>;
/**
 * Trip lengths a package has no price for, between its first and last band and from day 1
 * (M8). A gap is allowed, but a traveller whose trip falls in it sees "not offered", so the
 * Settings editor warns before the version is sent for approval.
 */
export function bandGaps(bands: readonly { minDays: number; maxDays: number }[]) {
  const sorted = [...bands].sort((a, b) => a.minDays - b.minDays),
    gaps: { from: number; to: number }[] = [];
  let next = 1;
  for (const b of sorted) {
    if (b.minDays > next) gaps.push({ from: next, to: b.minDays - 1 });
    next = Math.max(next, b.maxDays + 1);
  }
  return gaps;
}
export const productsSettingSchema = z
  .object({
    products: z.array(productSettingSchema).min(1).max(productLimit),
    /** Agency commission on paid premiums, in basis points (1000 = 10%). */
    commissionRateBps: z.number().int().min(0).max(3000),
  })
  .strict()
  .superRefine((b, ctx) => {
    const seen = new Set<string>();
    b.products.forEach((p, i) => {
      if (seen.has(p.id))
        ctx.addIssue({
          code: 'custom',
          path: ['products', i, 'id'],
          message: 'Each product needs its own id.',
        });
      seen.add(p.id);
    });
    if (b.products.filter((p) => p.suggested).length > 1)
      ctx.addIssue({
        code: 'custom',
        path: ['products'],
        message: 'Suggest one package only.',
      });
    b.products.forEach((p, i) => {
      if (p.suggested && p.status !== 'active')
        ctx.addIssue({
          code: 'custom',
          path: ['products', i, 'suggested'],
          message: 'A withdrawn package cannot be suggested.',
        });
    });
    if (!b.products.some((p) => p.status === 'active'))
      ctx.addIssue({
        code: 'custom',
        path: ['products'],
        message: 'Keep at least one active product.',
      });
    if (new TextEncoder().encode(JSON.stringify(b)).length > 58000)
      ctx.addIssue({ code: 'custom', path: ['products'], message: 'Too much text.' });
  });
export type ProductsSetting = z.infer<typeof productsSettingSchema>;
/** Demonstration agency commission (ADR-044) until a products version is approved. */
export const defaultCommissionRateBps = 1000;
export const defaultProductsSetting: ProductsSetting = {
  products: defaultProducts.map((p) => ({
    id: p.id,
    name: { en: p.name, lo: null },
    description: { en: p.description, lo: null },
    currency: 'LAK' as const,
    bands: p.bands.map((b) => ({ ...b })),
    features: p.features.map((f) => ({ en: f, lo: null })),
    exclusions: { en: p.exclusions, lo: null },
    termsVersion: p.termsVersion,
    status: 'active' as const,
    synthetic: p.synthetic,
    suggested: !!p.suggested,
  })),
  commissionRateBps: defaultCommissionRateBps,
};
/** A settings product in the shape pricing and screens use (shared/products.ts). */
export const productFromSetting = (p: ProductSetting): Product => ({
  id: p.id,
  name: p.name.en,
  description: p.description.en,
  currency: p.currency,
  // Trips last 1 to 60 days (maxTripDays): days past that are never priced, whatever a stored
  // version says.
  bands: p.bands
    .filter((b) => b.minDays <= maxTripDays)
    .map((b) => ({ ...b, maxDays: Math.min(b.maxDays, maxTripDays) }))
    .sort((a, b) => a.minDays - b.minDays),
  features: p.features.map((f) => f.en),
  exclusions: p.exclusions.en,
  termsVersion: p.termsVersion,
  synthetic: p.synthetic,
  ...(p.suggested ? { suggested: true } : {}),
  lo: {
    name: p.name.lo,
    description: p.description.lo,
    features: p.features.map((f) => f.lo),
    exclusions: p.exclusions.lo,
  },
});
/** Signed-out catalogue (GET /api/v1/products): active products only, and the commission. */
export type PublicCatalog = {
  version: number | null;
  products: Product[];
  commissionRateBps: number;
};

/**
 * Lao emergency numbers (ADR-063): the traveller app's offline wallet and SOS list. Four fixed
 * services; each number stays `unconfirmed` until the Ministry of Public Security confirms it,
 * and a `confirmed` number must name the confirming letter or notice. Four-eyes.
 */
export const emergencyIds = ['police', 'fire', 'ambulance', 'tourist_police'] as const;
const emergencyEntrySchema = z
  .object({
    id: z.enum(emergencyIds),
    number: z
      .string()
      .trim()
      .regex(/^[0-9]{3,6}$/, 'Use 3 to 6 digits, as dialled.'),
    /** Both languages: the SOS list is shown offline in either. */
    label: z
      .object({
        en: z.string().trim().min(1, 'Enter the English text.').max(60),
        lo: z.string().trim().min(1, 'Enter the Lao text.').max(60),
      })
      .strict(),
    status: z.enum(['unconfirmed', 'confirmed']),
    source: z.string().trim().min(3, 'Name the source.').max(200),
  })
  .strict()
  .superRefine((n, ctx) => {
    if (n.status === 'confirmed' && /pending/i.test(n.source))
      ctx.addIssue({
        code: 'custom',
        path: ['source'],
        message: 'A confirmed number names the Ministry letter or notice that confirms it.',
      });
  });
export const emergencyNumbersSchema = z
  .object({ numbers: z.array(emergencyEntrySchema).min(3).max(emergencyIds.length) })
  .strict()
  .superRefine((b, ctx) => {
    // Police, fire and ambulance are always listed; tourist police is optional.
    for (const id of ['police', 'fire', 'ambulance'] as const)
      if (!b.numbers.some((n) => n.id === id))
        ctx.addIssue({ code: 'custom', path: ['numbers'], message: `Add the ${id} number.` });
    if (new Set(b.numbers.map((n) => n.id)).size !== b.numbers.length)
      ctx.addIssue({ code: 'custom', path: ['numbers'], message: 'List each service once.' });
  });
export type EmergencyNumbersSetting = z.infer<typeof emergencyNumbersSchema>;
export const defaultEmergencyNumbersSetting: EmergencyNumbersSetting = {
  numbers: defaultEmergencyNumbers.map((n) => ({
    id: n.id,
    number: n.number,
    label: { en: n.label.en, lo: n.label.lo },
    status: n.status,
    source: n.source,
  })),
};
export type PublicEmergencyNumbers = { version: number | null; numbers: EmergencyNumber[] };

/**
 * Government dashboard disclosure policy (ADR-058, migration 053 table gov_dashboard_policy).
 * A count from 1 to minCell-1 is shown as "fewer than minCell"; the trend shows the latest
 * monthsShown months. dataSource picks the seeded sample or the counts the rollup job makes
 * from eTravel records (ADR-070, migration 060); a version saved before it existed means the
 * sample. Four-eyes; approving a version writes the one-row table (migration 057).
 * Bounds mirror the table CHECKs.
 */
export const govDashboardPolicySchema = z
  .object({
    minCell: z.number().int().min(3, 'Hide counts under 3 at least.').max(50),
    monthsShown: z.number().int().min(3).max(24),
    dataSource: z.enum(govDataSources).default('synthetic_seed'),
  })
  .strict();
export type GovDashboardPolicySetting = z.infer<typeof govDashboardPolicySchema>;
export const defaultGovDashboardPolicy: GovDashboardPolicySetting = {
  minCell: 5,
  monthsShown: 6,
  dataSource: 'synthetic_seed',
};

/**
 * Exchange rates (ADR-071, migration 062). LAK is the base currency of every stored amount;
 * these rates only show indicative USD, THB and CNY (RMB) figures beside kip, and convert a
 * legacy USD guarantee-of-payment threshold. Kip per one unit of each currency, as published
 * by the source named (for example the Bank of the Lao PDR reference rate). A rate left empty
 * hides that currency. Four-eyes: a second admin or finance member approves every change.
 */
const lakPerUnit = z
  .number()
  .positive('Enter a rate above 0.')
  .max(1_000_000, 'Enter kip for one unit, for example 21500.')
  .refine((v) => Math.abs(v * 10000 - Math.round(v * 10000)) < 1e-6, 'Use at most 4 decimals.')
  .nullable();
/**
 * How often the rates are refreshed (ADR-072, owner decision 7 December 2026: Bank of the Lao
 * PDR rates, updated daily). Drives the "out of date" warning only; nothing changes rates by
 * itself, and a version saved before ADR-072 reads as daily.
 */
export const rateCadences = ['daily', 'weekly', 'manual'] as const;
export type RateCadence = (typeof rateCadences)[number];
export const rateCadenceNames: Record<RateCadence, string> = {
  daily: 'Daily (each banking day)',
  weekly: 'Weekly',
  manual: 'Only when changed by hand',
};
/**
 * Default source (ADR-072): the Bank of the Lao PDR daily exchange rate page, taking the mid
 * point of its buy and sell rates (https://www.bol.gov.la/en/ExchangRate).
 */
export const bolRateSource = 'Bank of the Lao PDR (BOL) daily rate, mid of buy and sell';
export const bolRatePage = 'https://www.bol.gov.la/en/ExchangRate';
/**
 * Days a published rate may age before screens call it out of date. BOL publishes on banking
 * days only, so daily allows a long weekend or a public holiday (4 days); Pi Mai and other
 * longer closures show the warning, which is the point: an admin confirms the old rate stands.
 */
export const rateMaxAgeDays: Record<RateCadence, number | null> = {
  daily: 4,
  weekly: 10,
  manual: null,
};
/** Today's date in Vientiane (UTC+7), as YYYY-MM-DD. */
export { vientianeToday };
/** True when published rates are older than their cadence allows; false with no rates. */
export function exchangeRatesStale(
  body: { effectiveOn: string | null; cadence?: RateCadence; rates: LakRates },
  today = vientianeToday(),
) {
  const maxAge = rateMaxAgeDays[body.cadence ?? 'daily'];
  if (maxAge === null || !body.effectiveOn) return false;
  if (!displayCurrencies.some((c) => body.rates[c] !== null)) return false;
  const age = (Date.parse(today) - Date.parse(body.effectiveOn)) / 86_400_000;
  return age > maxAge;
}
export const exchangeRatesSchema = z
  .object({
    rates: z.object({ USD: lakPerUnit, THB: lakPerUnit, CNY: lakPerUnit }).strict(),
    /** Who publishes the rates, for example "Bank of the Lao PDR reference rate". */
    source: optionalText(120),
    /** The date the rates apply from (shown as "rate of ..."). */
    effectiveOn: isoDate,
    /** How often an admin refreshes them (ADR-072); older versions read as daily. */
    cadence: z.enum(rateCadences).optional().default('daily'),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (!displayCurrencies.some((c) => b.rates[c] !== null)) return;
    if (!b.source)
      ctx.addIssue({ code: 'custom', path: ['source'], message: 'Name the source of the rates.' });
    if (!b.effectiveOn)
      ctx.addIssue({
        code: 'custom',
        path: ['effectiveOn'],
        message: 'Give the date the rates apply from.',
      });
  });
export type ExchangeRatesSetting = z.infer<typeof exchangeRatesSchema>;
/**
 * No rates until an admin publishes them: screens show kip only. A new draft starts with the
 * owner's chosen source and cadence (ADR-072) filled in.
 */
export const defaultExchangeRates: ExchangeRatesSetting = {
  rates: { USD: null, THB: null, CNY: null },
  source: bolRateSource,
  effectiveOn: null,
  cadence: 'daily',
};
/** Signed-out view (GET /api/v1/settings/exchange-rates). */
export type PublicExchangeRates = {
  base: 'LAK';
  rates: LakRates;
  source: string | null;
  effectiveOn: string | null;
  /** How often the rates are meant to be refreshed (ADR-072). */
  cadence: RateCadence;
  /** True when the rates are older than the cadence allows: screens say so beside them. */
  stale: boolean;
  version: number | null;
  approvedAt: string | null;
};
export type { DisplayCurrency };

/**
 * Service times (ADR-083, migration 070; owner decision 12 December 2026: times and
 * schedules are Settings, not code). Each value is read where it is used, from the approved
 * version, or from these defaults (the values the code used before) until one is approved.
 * Values copied onto a record when it is made (a quote's expiry, a support ticket's targets
 * and reopen window, a claim link's expiry) keep the value they were made with.
 */
const wholeNumber = (min: number, max: number) =>
  z
    .number()
    .int('Use a whole number.')
    .min(min, `Use ${min} or more.`)
    .max(max, `Use ${max} or less.`);
export const serviceTimeLimits = {
  quoteValidMinutes: [5, 1440],
  insurerReviewMinutes: [15, 20160],
  claimLinkHours: [1, 168],
  stuckAfterHours: [1, 720],
  supportReopenDays: [1, 90],
  govRollupHour: [0, 23],
  defaultTripDays: [1, maxTripDays],
  firstResponseHours: [1, 720],
  resolutionHours: [1, 2160],
} as const;
const lim = (k: keyof typeof serviceTimeLimits) =>
  wholeNumber(serviceTimeLimits[k][0], serviceTimeLimits[k][1]);
const supportTarget = z
  .object({
    firstResponseHours: lim('firstResponseHours'),
    resolutionHours: lim('resolutionHours'),
  })
  .strict()
  .refine((t) => t.firstResponseHours <= t.resolutionHours, {
    path: ['resolutionHours'],
    message: 'Resolution cannot come before the first response.',
  });
export const serviceTimesSchema = z
  .object({
    /** How long a quote, and the payment QR made from it, can be paid. */
    quoteValidMinutes: lim('quoteValidMinutes'),
    /** Insurer response target for a bind or endorsement (was INSURER_SLA_MINUTES). */
    insurerReviewMinutes: lim('insurerReviewMinutes'),
    /** How long a hospital claim link stays usable. */
    claimLinkHours: lim('claimLinkHours'),
    /** When the operations console lists a case as stuck. */
    stuckAfterHours: lim('stuckAfterHours'),
    /** How long a resolved support ticket can be reopened by the requester. */
    supportReopenDays: lim('supportReopenDays'),
    /** Support targets per ticket category, copied onto each ticket when it opens. */
    supportTargets: z
      .object(
        Object.fromEntries(ticketCategories.map((c) => [c, supportTarget])) as Record<
          TicketCategory,
          typeof supportTarget
        >,
      )
      .strict(),
    /** Hour in Vientiane (0 to 23) the nightly government count job starts. */
    govRollupHour: lim('govRollupHour'),
    /**
     * Days a new trip covers until the person changes the end date (M7, ADR-101): one value for
     * individual and group trips. Versions approved before it read as the default.
     */
    defaultTripDays: lim('defaultTripDays').default(defaultTripDays),
  })
  .strict();
export type ServiceTimesSetting = z.infer<typeof serviceTimesSchema>;
export const defaultServiceTimes: ServiceTimesSetting = {
  quoteValidMinutes: 30,
  insurerReviewMinutes: 240,
  claimLinkHours,
  stuckAfterHours,
  supportReopenDays,
  supportTargets: Object.fromEntries(
    ticketCategories.map((c) => [c, { ...supportSla.targets[c] }]),
  ) as ServiceTimesSetting['supportTargets'],
  govRollupHour: 2,
  defaultTripDays,
};
/** Signed-out view (GET /api/v1/settings/service-times): the effective times. */
export type PublicServiceTimes = ServiceTimesSetting & {
  version: number | null;
  approvedAt: string | null;
};

/**
 * TeleTour review policy (ADR-084, migration 071; owner decision 12 December 2026). The
 * one-row table teletour_review_policies (migration 030) keeps the policy the TeleTour flow
 * reads; approving a version writes that row in the same transaction. Each submission copies
 * the stage order and response targets when it is sent, so a later change never moves an
 * open review. Bounds mirror the table CHECKs. Configuration only: the ministries' real
 * order, targets and gate are ADR-004 decisions and the row keeps its PENDING_ADR_004 mark.
 */
export const teletourReviewPolicySchema = z
  .object({
    stageOrder: z.enum(stageOrders),
    tourismSlaHours: z
      .number()
      .int('Use a whole number.')
      .min(1, 'Use 1 or more.')
      .max(2160, 'Use 2160 or less.'),
    securitySlaHours: z
      .number()
      .int('Use a whole number.')
      .min(1, 'Use 1 or more.')
      .max(2160, 'Use 2160 or less.'),
    passportMarginDays: z
      .number()
      .int('Use a whole number.')
      .min(0, 'Use 0 or more.')
      .max(366, 'Use 366 or less.'),
    insuranceGate: z.enum(insuranceGates),
    /**
     * Daily travel plan (ADR-100, migration 085): route and accommodation are always
     * required; these say whether meals and shopping are too. Older versions had neither
     * flag and mean optional.
     */
    requireMeals: z.boolean().default(false),
    requireShopping: z.boolean().default(false),
  })
  .strict();
export type TeletourReviewPolicySetting = z.infer<typeof teletourReviewPolicySchema>;
/** The values migration 030 seeded (today's behaviour). */
export const defaultTeletourReviewPolicy: TeletourReviewPolicySetting = {
  stageOrder: 'tourism_then_security',
  tourismSlaHours: 72,
  securitySlaHours: 72,
  passportMarginDays: 180,
  insuranceGate: 'advisory',
  requireMeals: false,
  requireShopping: false,
};

/**
 * Reference lists (data-input review L4, L7, L8; ADR-102, migration 087): the payout banks a
 * traveller picks for a claim, the nationalities shown first in every country list, and the
 * reasons an insurer picks when it declines or part-approves a claim. Public reference data
 * (no personal or secret value), four-eyes like the other sections. Lao is DRAFT, review PENDING.
 */
const listId = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9-]{1,39}$/, 'Use 2 to 40 lowercase letters, digits or dashes.');
const listItem = (max: number) => z.object({ id: listId, name: bilingualRequired(max) }).strict();
const uniqueIds = (items: readonly { id: string }[]) =>
  new Set(items.map((i) => i.id)).size === items.length;
export const referenceListsSchema = z
  .object({
    payoutBanks: z
      .array(listItem(80))
      .min(1, 'Add at least one bank.')
      .max(30)
      .refine(uniqueIds, { message: 'Each bank needs its own code.' }),
    topNationalities: z
      .array(
        z
          .string()
          .trim()
          .toUpperCase()
          .refine((c) => (COUNTRY_CODES as readonly string[]).includes(c), {
            message: 'Use a two-letter country code, for example LA or TH.',
          }),
      )
      .min(1, 'Add at least one country.')
      .max(12)
      .refine((codes) => new Set(codes).size === codes.length, {
        message: 'Each country once.',
      }),
    declineReasons: z
      .array(listItem(200))
      .max(20)
      .refine(uniqueIds, { message: 'Each reason needs its own code.' }),
    partialReasons: z
      .array(listItem(200))
      .max(20)
      .refine(uniqueIds, { message: 'Each reason needs its own code.' }),
  })
  .strict();
export type ReferenceListsSetting = z.infer<typeof referenceListsSchema>;
export type ReferenceListItem = ReferenceListsSetting['payoutBanks'][number];
export type PublicReferenceLists = ReferenceListsSetting & { version: number | null };
/** Until a version is approved: the banks most travellers use, today's countries, and reasons. */
export const defaultReferenceLists: ReferenceListsSetting = {
  payoutBanks: [
    {
      id: 'bcel',
      name: {
        en: 'BCEL (Banque pour le Commerce Extérieur Lao)',
        lo: 'ທະນາຄານການຄ້າຕ່າງປະເທດລາວ (BCEL)',
      },
    },
    { id: 'ldb', name: { en: 'Lao Development Bank (LDB)', lo: 'ທະນາຄານພັດທະນາລາວ (LDB)' } },
    {
      id: 'apb',
      name: { en: 'Agricultural Promotion Bank (APB)', lo: 'ທະນາຄານສົ່ງເສີມກະສິກຳ (APB)' },
    },
    { id: 'jdb', name: { en: 'Joint Development Bank (JDB)', lo: 'ທະນາຄານຮ່ວມພັດທະນາ (JDB)' } },
    { id: 'lvb', name: { en: 'Lao-Viet Bank', lo: 'ທະນາຄານຮ່ວມທຸລະກິດລາວ-ຫວຽດ' } },
    { id: 'psv', name: { en: 'Phongsavanh Bank', lo: 'ທະນາຄານ ພົ້ງສະຫວັນ' } },
    { id: 'acleda', name: { en: 'ACLEDA Bank Lao', lo: 'ທະນາຄານ ACLEDA ລາວ' } },
    { id: 'indochina', name: { en: 'Indochina Bank', lo: 'ທະນາຄານ ອິນໂດຈີນ' } },
  ],
  topNationalities: [...COMMON_COUNTRIES],
  declineReasons: [
    {
      id: 'not-covered',
      name: {
        en: 'This loss is not covered by the policy.',
        lo: 'ຄວາມເສຍຫາຍນີ້ບໍ່ຢູ່ໃນການຄຸ້ມຄອງຂອງສັນຍາ.',
      },
    },
    {
      id: 'outside-period',
      name: {
        en: 'The incident happened outside the cover period.',
        lo: 'ເຫດການເກີດຂຶ້ນນອກໄລຍະການຄຸ້ມຄອງ.',
      },
    },
    {
      id: 'no-documents',
      name: {
        en: 'The documents needed to assess the claim were not provided.',
        lo: 'ບໍ່ໄດ້ສົ່ງເອກະສານທີ່ຈຳເປັນເພື່ອປະເມີນການຮຽກຮ້ອງ.',
      },
    },
    {
      id: 'exclusion',
      name: {
        en: 'A policy exclusion applies to this claim.',
        lo: 'ຂໍ້ຍົກເວັ້ນຂອງສັນຍານຳໃຊ້ກັບການຮຽກຮ້ອງນີ້.',
      },
    },
  ],
  partialReasons: [
    {
      id: 'over-limit',
      name: {
        en: 'Part of the amount is above the policy limit.',
        lo: 'ບາງສ່ວນຂອງຈຳນວນເງິນເກີນວົງເງິນຂອງສັນຍາ.',
      },
    },
    {
      id: 'not-all-covered',
      name: {
        en: 'Some of the costs are not covered by the policy.',
        lo: 'ບາງຄ່າໃຊ້ຈ່າຍບໍ່ຢູ່ໃນການຄຸ້ມຄອງຂອງສັນຍາ.',
      },
    },
    {
      id: 'receipts-missing',
      name: {
        en: 'Receipts were provided for part of the amount only.',
        lo: 'ມີໃບບິນສຳລັບບາງສ່ວນຂອງຈຳນວນເງິນເທົ່ານັ້ນ.',
      },
    },
  ],
};

/**
 * Write-only secrets per section, by name `<provider>.<field>`. The API stores them encrypted
 * and only ever answers whether each is set (migration 050).
 */
export const settingSecretNames: Record<LiveSettingSection, readonly string[]> = {
  contacts: [],
  signin_providers: signinProviderIds.map((p) => `${p}.client_secret`),
  insurer_partners: [],
  products: [],
  emergency_numbers: [],
  gov_dashboard_policy: [],
  exchange_rates: [],
  service_times: [],
  teletour_review_policy: [],
  reference_lists: [],
};
/** A secret as typed: no whitespace, 8 to 512 characters. */
export const secretValueSchema = z
  .string()
  .regex(/^\S{8,512}$/, 'A secret has 8 to 512 characters and no spaces.');
/** Secret changes on a draft edit: a new value, or null to remove it. */
export const secretChangesSchema = z.record(z.string(), secretValueSchema.nullable());
/** Whether a secret is set, never its value. */
export type SecretStatus = { name: string; setAt: string; setByName: string };

export type SettingBodies = {
  contacts: Contacts;
  signin_providers: SigninProviders;
  insurer_partners: InsurerPartners;
  products: ProductsSetting;
  emergency_numbers: EmergencyNumbersSetting;
  gov_dashboard_policy: GovDashboardPolicySetting;
  exchange_rates: ExchangeRatesSetting;
  service_times: ServiceTimesSetting;
  teletour_review_policy: TeletourReviewPolicySetting;
  reference_lists: ReferenceListsSetting;
};
export type SettingBody = SettingBodies[LiveSettingSection];
export const settingBodySchemas = {
  contacts: contactsSchema,
  signin_providers: signinProvidersSchema,
  insurer_partners: insurerPartnersSchema,
  products: productsSettingSchema,
  emergency_numbers: emergencyNumbersSchema,
  gov_dashboard_policy: govDashboardPolicySchema,
  exchange_rates: exchangeRatesSchema,
  service_times: serviceTimesSchema,
  teletour_review_policy: teletourReviewPolicySchema,
  reference_lists: referenceListsSchema,
} as const;
export const settingDefaults: SettingBodies = {
  contacts: emptyContacts,
  signin_providers: emptySigninProviders,
  insurer_partners: defaultInsurerPartners,
  products: defaultProductsSetting,
  emergency_numbers: defaultEmergencyNumbersSetting,
  gov_dashboard_policy: defaultGovDashboardPolicy,
  exchange_rates: defaultExchangeRates,
  service_times: defaultServiceTimes,
  teletour_review_policy: defaultTeletourReviewPolicy,
  reference_lists: defaultReferenceLists,
};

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
  /** Which write-only secrets this version carries (never their values). */
  secrets: SecretStatus[];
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
