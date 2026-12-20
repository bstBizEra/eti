// Hospital/clinic portal v1 contract (ADR-038, migration 032). Shared by the API and the lazy
// portal screen. No runtime dependencies, so the web chunk does not pull in zod.
//
// Everything here is synthetic demonstration data. A cover check never proves coverage, a
// payment or an ePolicy; a visit notice never guarantees payment, opens a claim or bills.

export const hospitalPortalFlag = 'portal.hospital';

/** Why staff looked a traveller up. Recorded with every lookup (audit). */
export const coverCheckPurposes = [
  'admission',
  'outpatient_visit',
  'emergency_attendance',
  'follow_up',
] as const;
export type CoverCheckPurpose = (typeof coverCheckPurposes)[number];

/** Fixed reason category of a visit notice. No diagnosis or treatment detail. */
export const noticeReasons = [
  'outpatient_visit',
  'emergency_attendance',
  'admission',
  'transfer',
] as const;
export type NoticeReason = (typeof noticeReasons)[number];

export const noticeLimits = { noteMax: 140, pastDays: 30 } as const;

/**
 * A QR reference is the 43-character token a traveller QR carries, or the full verify link
 * (`…/#verify/<token>`) a camera app reads from it. Anything else is not a reference.
 */
export function tokenFromReference(input: string): string | null {
  const text = input.trim();
  const match = text.match(/(?:^|#verify\/)([A-Za-z0-9_-]{43})$/);
  return match ? match[1] : null;
}

/**
 * A note must not carry identity or medical detail. Like the border step (ADR-037) it refuses
 * runs of digits and document-number shapes; it also refuses e-mail addresses, calendar dates
 * (birth dates) and common clinical words in English and Lao. A refusal is a prompt to rewrite
 * the note, not proof that an accepted note is free of personal data.
 */
/**
 * Same test as `/\S+@\S+\.\S+/` (an e-mail-like word) without a backtracking regular
 * expression, so a long note cannot make it slow (CodeQL js/polynomial-redos).
 */
const emailLike = (note: string) =>
  note.split(/\s/).some((word) => {
    const at = word.indexOf('@', 1);
    return at > 0 && word.lastIndexOf('.', word.length - 2) >= at + 2;
  });
const identityLike = (note: string) =>
  /\d{6,}/.test(note.replace(/[\s./-]/g, '')) ||
  /\b[A-Za-z]{1,2}\d{5,}\b/.test(note) ||
  emailLike(note) ||
  /\b\d{1,4}[./-]\d{1,2}[./-]\d{1,4}\b/.test(note) ||
  /\b(passport|birth|born|dob|id card|identity)\b/i.test(note);
const medicalWords =
  /\b(diagnos\w*|fractur\w*|surgery|surgical|operat(?:ion|ed)|injur\w*|wound\w*|bleed\w*|blood|cancer|tumou?r|hiv|aids|hepatitis|malaria|dengue|covid|pregnan\w*|stroke|heart|cardiac|infection|disease|symptom\w*|medication\w*|medicine\w*|dose|mg|x-?ray|mri|ct|allerg\w*|psychiatr\w*|mental|overdose|poison\w*|burn\w*|pain|fever|vomit\w*)\b/i;
const medicalLao = /(ພະຍາດ|ຜ່າຕັດ|ກະດູກຫັກ|ບາດແຜ|ເລືອດ|ຢາ|ຖືພາ|ມະເຮັງ|ໄຂ້|ເຈັບ|ຕິດເຊື້ອ)/;
export type NoteProblem = 'NOTE_IDENTITY' | 'NOTE_MEDICAL' | null;
export function noteProblem(note: string): NoteProblem {
  if (identityLike(note)) return 'NOTE_IDENTITY';
  if (medicalWords.test(note) || medicalLao.test(note)) return 'NOTE_MEDICAL';
  return null;
}

export type HospitalFacility = {
  id: string;
  nameEn: string;
  nameLo: string;
  kind: 'hospital' | 'clinic';
};

/** Insurer outcome, payment and ePolicy are separate authorities and stay separate here. */
export type CoverStatus =
  | 'SIMULATED_CONFIRMED'
  | 'SIMULATED_DECLINED'
  | 'SIMULATED_UNKNOWN'
  | 'DELEGATED_REVIEW_PENDING'
  | 'DELEGATED_DECLINED'
  | 'AWAITING_INSURER'
  | 'SIMULATED_SUCCEEDED'
  | 'SIMULATED_FAILED'
  | 'PENDING'
  | 'NOT_STARTED'
  | 'EPOLICY_NOT_ISSUED'
  | 'EPOLICY_ISSUED_DEMO'
  | 'EPOLICY_CANCELLED_DEMO'
  | 'CANCELLED'
  | 'CANNOT_CONFIRM';

/** The only traveller data a hospital sees: a masked name and trip dates. */
export type CoverCard = {
  /**
   * NOT_STARTED: the trip's first day (Vientiane calendar) is still ahead, so no cover yet.
   * CANCELLED: an approved refund cancelled the whole trip or this traveller.
   */
  validity: 'VALID' | 'NOT_STARTED' | 'EXPIRED' | 'CANCELLED' | 'CANNOT_CONFIRM';
  maskedName: string | null;
  trip: { startDate: string; endDate: string } | null;
  insurer: { status: CoverStatus };
  payment: { status: CoverStatus };
  ePolicy: {
    status:
      | 'EPOLICY_NOT_ISSUED'
      | 'EPOLICY_ISSUED_DEMO'
      | 'EPOLICY_CANCELLED_DEMO'
      | 'CANCELLED'
      | 'CANNOT_CONFIRM';
  };
  /**
   * Present only for a demo ePolicy issued under delegated insurer authority: the publisher
   * (the tour agency, or eTravel for an individual trip) and the risk-bearing insurer, by
   * display name. The desk reads "Valid, issued by <by> on behalf of <onBehalfOf>".
   */
  issue?: { by: string; onBehalfOf: string };
  /**
   * The paid package's proposed benefits and whether this facility is in the trip insurer's
   * demonstration network (ADR-042 amendment). A guarantee of payment is offered only in
   * network; elsewhere the traveller pays and claims later. Null while nothing is paid.
   */
  package?: {
    name: string;
    benefits: string[];
    note: string | null;
    insurerName: string;
    inNetwork: boolean;
  } | null;
};

export type CoverCheckResult = {
  checkId: string;
  facilityId: string;
  purpose: CoverCheckPurpose;
  outcome: 'FOUND' | 'NOT_FOUND';
  card: CoverCard | null;
  checkedAt: string;
  demonstration: true;
  noCoverage: true;
};

export type HospitalNotice = {
  id: string;
  facility: { id: string; nameEn: string; nameLo: string };
  visitDate: string;
  reason: NoticeReason;
  note: string | null;
  createdAt: string;
  demonstration: true;
};

export type HospitalHome = {
  facilities: HospitalFacility[];
  /** Notices recorded at the actor's facilities, newest first. No traveller data. */
  notices: HospitalNotice[];
  /** Lookups at the actor's facilities today (audit summary, counts only). */
  checksToday: number;
  demonstration: true;
};
