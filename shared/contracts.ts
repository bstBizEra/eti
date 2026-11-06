import { z } from 'zod';

export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, 'Use a valid calendar date');
export const travellerSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    nationality: z
      .string()
      .trim()
      .regex(/^[a-zA-Z]{2}$/, 'Use a two-letter nationality code')
      .transform((v) => v.toUpperCase()),
    birthDate: date,
    documentNumber: z.string().trim().min(3).max(40),
    gender: z.enum(['F', 'M', 'X']).optional(),
    membershipId: z.uuid().optional(),
  })
  .strict();
const licence = z.object({ number: z.string().trim().min(2).max(80), expiresOn: date }).strict();
const vehicle = licence.extend({
  capacity: z.number().int().min(1).max(1000),
  travellerIds: z.array(z.uuid()).min(1).max(1000),
});
const referenceLabel = z
  .object({ id: z.string().min(1).max(40), lo: z.string().max(160), en: z.string().max(160) })
  .strict();
const placeReference = z
  .object({
    catalogVersion: z.string().min(1).max(80),
    province: referenceLabel,
    district: referenceLabel,
    village: referenceLabel,
  })
  .strict();
const borderReference = z
  .object({
    catalogVersion: z.string().min(1).max(80),
    id: z.string().min(1).max(40),
    lo: z.string().max(160),
    en: z.string().max(160),
    crossingType: z.string().max(40),
    province: z.string().max(160),
  })
  .strict();
export const applicationSchema = z
  .object({
    kind: z.enum(['individual', 'group']),
    startDate: date,
    endDate: date,
    destination: z.string().trim().min(2).max(160),
    destinationPlace: placeReference.optional(),
    travelPlaces: z.array(placeReference).max(30).optional(),
    entryPoint: z.string().trim().min(2).max(160).optional(),
    exitPoint: z.string().trim().min(2).max(160).optional(),
    entryBorder: borderReference.optional(),
    exitBorder: borderReference.optional(),
    travellers: z.array(travellerSchema).max(10000),
    companyLicence: licence.optional(),
    guideLicence: licence.optional(),
    vehicleLicence: licence.extend({ capacity: z.number().int().min(1).max(1000) }).optional(),
    vehicles: z.array(vehicle).min(1).max(1000).optional(),
    itinerary: z
      .array(
        z
          .object({
            date,
            route: z.string().trim().max(300),
            meals: z.string().trim().max(300),
            stay: z.string().trim().max(300),
            stayPlace: placeReference.optional(),
            shopping: z.string().trim().max(300),
          })
          .strict(),
      )
      .max(90),
  })
  .strict();
export type Application = z.infer<typeof applicationSchema>;
export type PlaceReference = z.infer<typeof placeReference>;
export type BorderReference = z.infer<typeof borderReference>;
export type Traveller = z.infer<typeof travellerSchema>;
export type FieldError = { path: string; message: string };
export type Role = 'customer' | 'preparer' | 'submitter' | 'tourism' | 'security' | 'insurer';
export type Context = { userId: string; tenantId: string; role: Role; name: string };
export const personalProfileSchema = z
  .object({
    displayName: z.string().trim().min(2).max(160),
    contactEmail: z.email().max(254).or(z.literal('')),
    contactPhone: z.string().trim().max(40),
    nationality: z.string().trim().length(2).or(z.literal('')),
    fullNameLao: z.string().trim().max(160).optional(),
    fullNameEnglish: z.string().trim().max(160).optional(),
    address: z.string().trim().max(500).optional(),
    location: z.string().trim().max(160).optional(),
  })
  .strict();
export const companyProfileSchema = z
  .object({
    legalName: z.string().trim().min(2).max(160),
    contactEmail: z.email().max(254).or(z.literal('')),
    contactPhone: z.string().trim().max(40),
    registrationReference: z.string().trim().max(80),
    travelAgentName: z.string().trim().max(160).optional(),
    address: z.string().trim().max(500).optional(),
    location: z.string().trim().max(160).optional(),
    licenceNumber: z.string().trim().max(80).optional(),
    licenceEndDate: z.iso.date().or(z.literal('')).optional(),
  })
  .strict();
export type Profile = {
  kind: 'personal' | 'company';
  version: number;
  details: z.infer<typeof personalProfileSchema> | z.infer<typeof companyProfileSchema> | null;
  updatedAt: string | null;
};
export type CaseSummary = {
  id: string;
  reference: string;
  kind: Application['kind'];
  status: string;
  version: number;
  destination: string;
  startDate: string;
  endDate: string;
  travellerCount: number;
  updatedAt: string;
};
export type CaseDetail = CaseSummary & {
  payload: Application;
  rosterVersion: number;
  snapshotId: string | null;
  snapshotHash: string | null;
  demoBindReady: boolean;
  decisions: { stage: string; outcome: string; reason: string; createdAt: string }[];
  tour: {
    snapshotId: string;
    snapshotHash: string;
    version: number;
    rosterVersion: number | null;
    status: string;
    payload: Application;
    decisions: { stage: string; outcome: string; reason: string; createdAt: string }[];
    endorsements: { stage: 'tourism' | 'security'; createdAt: string }[];
    sample: { number: string; feeCode: 'DEMO_FREE'; createdAt: string; noPermit: true } | null;
  } | null;
  insuranceEntry: Pick<Application, 'entryPoint' | 'entryBorder'> | null;
  verification: { token: string; travellerIndex: number; membershipId: string }[];
  quotes: Quote[];
  payments: Payment[];
  bind: { status: string } | null;
  provisional: { status: string; createdAt: string } | null;
  insurerTask: { status: string } | null;
  samplePolicy: { number: string; token: string; createdAt: string; noCoverage: true } | null;
  audit: { action: string; createdAt: string; actor: string }[];
  errors: FieldError[];
  imports: ImportBatch[];
  importsNextCursor: string | null;
};
export type ImportBatch = {
  id: string;
  sourceKind: string;
  acceptedCount: number;
  errorCount: number;
  appliedVersion: number | null;
  selectedSourceRows: number[] | null;
  createdAt: string;
};
export type ImportPage = { items: ImportBatch[]; nextCursor: string | null };
export type Quote = {
  id: string;
  insurerId: string;
  productId: string;
  productName: string;
  amountMinor: number;
  currency: string;
  expiresAt: string;
  acceptedAt: string | null;
  termsVersion: string;
  synthetic: boolean;
};
export type Payment = {
  id: string;
  quoteId: string;
  status: string;
  method:
    'card' | 'lao_qr' | 'visa' | 'mastercard' | 'alipay' | 'wechat' | 'lapnet' | 'legacy_demo';
  amountMinor: number;
  currency: string;
  synthetic: boolean;
};
export type InsurerTask = {
  id: string;
  caseReference: string;
  insurerId: string;
  productName: string;
  travellerCount: number;
  amountMinor: number;
  currency: string;
  status: 'PRE_REVIEW_DEMO';
  createdAt: string;
};
