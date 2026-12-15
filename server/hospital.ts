import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Context } from '../shared/contracts.js';
import { insurers, products } from '../shared/products.js';
import {
  coverCheckPurposes,
  noteProblem,
  noticeLimits,
  noticeReasons,
  tokenFromReference,
  type CoverCard,
  type CoverCheckResult,
  type CoverStatus,
  type HospitalFacility,
  type HospitalHome,
  type HospitalNotice,
} from '../shared/hospital.js';
import { fail } from './auth.js';
import { contentHash, decrypt, encrypt, hash } from './domain.js';
import { maskName, vientianeDate } from './support.js';
import {
  DELEGATED_DECLINED,
  DELEGATED_REVIEW_PENDING,
  insurerStatusCode,
  type DelegatedReview,
} from '../shared/insurerStatus.js';

export { hospitalPortalFlag } from '../shared/hospital.js';

// Hospital/clinic portal v1 (ADR-038, migration 032). Synthetic demonstration only: a cover
// check never proves coverage, and a notice never guarantees payment or opens a claim.

export function assertHospital(ctx: Pick<Context, 'role'>) {
  if (ctx.role !== 'hospital') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
}

const uuid = z.string().uuid();

export const coverCheckInput = z
  .object({
    facilityId: uuid,
    // The QR token, the verify link a camera app reads from the QR, or the 8-character short
    // reference printed under it (ADR-077). Bounded so a pasted page of text is refused
    // before any parsing.
    reference: z.string().trim().min(1).max(300),
    purpose: z.enum(coverCheckPurposes),
    // Required with a short reference only: compared with the traveller's birth date, never
    // stored or logged.
    birthDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 1990-01-31.')
      .optional(),
  })
  .strict();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-12-05.');
export const noticeInput = z
  .object({
    checkId: uuid,
    visitDate: isoDate,
    reason: z.enum(noticeReasons),
    note: z.string().trim().max(noticeLimits.noteMax).optional(),
    idempotencyKey: uuid,
  })
  .strict();

/** The facilities the actor acts for (RLS and actor_facility_ids decide). */
export async function actorFacilities(db: PoolClient): Promise<HospitalFacility[]> {
  return (
    await db.query(
      `SELECT f.id,f.name_en AS "nameEn",f.name_lo AS "nameLo",f.kind FROM facilities f
        WHERE f.active AND f.id IN (SELECT actor_facility_ids()) ORDER BY f.name_en,f.id`,
    )
  ).rows;
}

async function assertFacility(db: PoolClient, facilityId: string) {
  const ok = (
    await db.query(
      'SELECT 1 FROM facilities f WHERE f.id=$1 AND f.active AND f.id IN (SELECT actor_facility_ids())',
      [facilityId],
    )
  ).rowCount;
  if (!ok) fail(403, 'FACILITY_DENIED', 'Your account does not act for this facility.');
}

/**
 * Records the lookup (always, found or not) and returns the holder's scope when found. The
 * definer function repeats the facility check, so a missed check here cannot widen access.
 */
export async function recordLookup(
  db: PoolClient,
  input: z.infer<typeof coverCheckInput>,
  // A short reference resolved by the birth date check (ADR-077), or null when it matched no
  // traveller; undefined for a QR token or link.
  resolvedHash?: string | null,
) {
  await assertFacility(db, input.facilityId);
  const token = resolvedHash === undefined ? tokenFromReference(input.reference) : null;
  const known = resolvedHash ?? (token ? hash(token) : null);
  // Hash something even for a malformed reference so every path records one lookup.
  const tokenHash = known ?? hash('malformed-hospital-reference');
  const row = (
    await db.query<{
      check_id: string;
      outcome: 'FOUND' | 'NOT_FOUND';
      case_tenant_id: string | null;
      owner_id: string | null;
      created_at: Date;
    }>(
      // checked_at is the transaction time, the same value as the row's created_at.
      'SELECT check_id,outcome,case_tenant_id,owner_id,checked_at AS created_at FROM hospital_cover_lookup($1,$2,$3)',
      [input.facilityId, tokenHash, input.purpose],
    )
  ).rows[0];
  return { ...row, tokenHash: known ? tokenHash : null };
}

/**
 * The handles a short reference may stand for, for an actor acting for the facility
 * (migration 066). At most five; the caller keeps only the one whose traveller's birth date
 * matches, so a typed reference alone never finds anyone.
 */
export async function shortRefCandidates(db: PoolClient, facilityId: string, prefix: string) {
  return (
    await db.query<{ token_hash: string; case_tenant_id: string; owner_id: string }>(
      'SELECT token_hash,case_tenant_id,owner_id FROM hospital_short_ref_candidates($1,$2)',
      [facilityId, prefix],
    )
  ).rows;
}

/**
 * Keeps the trip dates a found check showed the desk, so a guarantee request made from that
 * check can be held to them (migration 046). RLS allows it only for the actor's own recent
 * FOUND check; the primary key keeps the first copy.
 */
export async function recordCheckTrip(
  db: PoolClient,
  checkId: string,
  trip: { startDate: string; endDate: string },
  facts: CoverFacts | null = null,
) {
  await db.query(
    `INSERT INTO hospital_cover_check_trips(check_id,tenant_id,start_date,end_date,product_id,insurer_id,in_network)
     VALUES($1,current_setting('app.tenant_id',true)::uuid,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
    [
      checkId,
      trip.startDate,
      trip.endDate,
      facts?.productId ?? null,
      facts?.insurerId ?? null,
      facts?.inNetwork ?? null,
    ],
  );
}
type CoverFacts = { productId: string; insurerId: string; inNetwork: boolean };

/** Package benefits and network for the desk: proposed product terms, no traveller data. */
export function coverPackage(facts: CoverFacts | null): CoverCard['package'] {
  if (!facts) return null;
  const product = products.find((p) => p.id === facts.productId);
  const insurer = insurers.find((i) => i.id === facts.insurerId);
  return {
    name: product?.name ?? facts.productId,
    benefits: product?.features ?? [],
    note: product?.exclusions ?? null,
    insurerName: insurer?.name ?? facts.insurerId,
    inNetwork: facts.inNetwork,
  };
}

type Verification = {
  traveller: { name: string } | null;
  trip: { startDate: string; endDate: string } | null;
  matching: boolean;
  cancelled?: boolean;
  statuses: { insurance: { status: string } };
  paymentStatus: string | null;
  bindStatus: string | null;
  bindAuthority?: string | null;
  review?: DelegatedReview | null;
  issue?: { by: string; onBehalfOf: string } | null;
};

// A delegated issue reads "insurer review pending" until the insurer accepts (D1, 12 Dec 2026).
const insurerStatus = (v: Verification): CoverStatus => {
  const code = insurerStatusCode(v.bindStatus, v.bindAuthority, v.review);
  return code === 'SIMULATED_CONFIRMED' ||
    code === 'SIMULATED_DECLINED' ||
    code === 'SIMULATED_UNKNOWN' ||
    code === DELEGATED_REVIEW_PENDING ||
    code === DELEGATED_DECLINED
    ? code
    : 'AWAITING_INSURER';
};
const paymentStatus = (payment: string | null): CoverStatus =>
  payment === 'SIMULATED_SUCCEEDED' || payment === 'SIMULATED_FAILED' || payment === 'PENDING'
    ? payment
    : 'NOT_STARTED';

/**
 * The minimal card: masked name, trip dates and three separate synthetic statuses. Never a
 * document number, birth date, nationality, full name, case reference, destination or id.
 */
export function coverCard(v: Verification | null, today: string): CoverCard {
  if (!v || !v.traveller || !v.trip)
    return {
      validity: 'CANNOT_CONFIRM',
      maskedName: null,
      trip: null,
      insurer: { status: 'CANNOT_CONFIRM' },
      payment: { status: 'CANNOT_CONFIRM' },
      ePolicy: { status: 'CANNOT_CONFIRM' },
    };
  // A traveller matched only on a TeleTour version has no insurance version to report on.
  const insured = v.matching;
  const issue = insured ? (v.issue ?? null) : null;
  return {
    // A trip that has not started is not "found" for care: the desk says when cover starts.
    validity: v.cancelled
      ? 'CANCELLED'
      : v.trip.endDate < today
        ? 'EXPIRED'
        : v.trip.startDate > today
          ? 'NOT_STARTED'
          : 'VALID',
    maskedName: maskName(v.traveller.name),
    trip: { startDate: v.trip.startDate, endDate: v.trip.endDate },
    insurer: { status: insured ? insurerStatus(v) : 'NOT_STARTED' },
    payment: { status: insured ? paymentStatus(v.paymentStatus) : 'NOT_STARTED' },
    // Only the delegated demo issue (ADR-034 amendment) publishes a demo ePolicy; it is
    // still synthetic and never coverage (ADR-011).
    ePolicy: {
      status: v.cancelled
        ? 'CANCELLED'
        : issue
          ? 'EPOLICY_ISSUED_DEMO'
          : insured && v.review === 'DECLINED'
            ? 'EPOLICY_CANCELLED_DEMO'
            : 'EPOLICY_NOT_ISSUED',
    },
    ...(issue ? { issue: { by: issue.by, onBehalfOf: issue.onBehalfOf } } : {}),
  };
}

export function coverResult(
  input: z.infer<typeof coverCheckInput>,
  lookup: { check_id: string; outcome: 'FOUND' | 'NOT_FOUND'; created_at: Date },
  verification: Verification | null,
  now: Date,
  facts: CoverFacts | null = null,
): CoverCheckResult {
  return {
    checkId: lookup.check_id,
    facilityId: input.facilityId,
    purpose: input.purpose,
    outcome: lookup.outcome,
    card:
      lookup.outcome === 'FOUND'
        ? { ...coverCard(verification, vientianeDate(now)), package: coverPackage(facts) }
        : null,
    checkedAt: new Date(lookup.created_at).toISOString(),
    demonstration: true,
    noCoverage: true,
  };
}

type NoticeRow = {
  id: string;
  tenant_id: string;
  facility_id: string;
  name_en: string;
  name_lo: string;
  visit_date: string;
  reason: HospitalNotice['reason'];
  note_cipher: string | null;
  created_at: Date;
};
const noticeColumns = `n.id,n.tenant_id,n.facility_id,f.name_en,f.name_lo,
  to_char(n.visit_date,'YYYY-MM-DD') AS visit_date,n.reason,n.note_cipher,n.created_at`;
const noticeView = (row: NoticeRow, key: string): HospitalNotice => ({
  id: row.id,
  facility: { id: row.facility_id, nameEn: row.name_en, nameLo: row.name_lo },
  visitDate: row.visit_date,
  reason: row.reason,
  note: row.note_cipher
    ? decrypt<string>(row.note_cipher, `${row.tenant_id}:${row.id}`, key)
    : null,
  createdAt: new Date(row.created_at).toISOString(),
  demonstration: true,
});

const addDays = (day: string, days: number) => {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Records one append-only notice for a traveller a recent lookup by this actor found at this
 * facility, then fans it out (case audit event, traveller and insurer inboxes). Idempotent per
 * author and key: the same input returns the first notice; different input is a conflict.
 */
export async function createNotice(
  db: PoolClient,
  ctx: Context,
  key: string,
  input: unknown,
  now: Date,
): Promise<{ notice: HospitalNotice; created: boolean }> {
  const body = noticeInput.parse(input);
  const note = body.note ? body.note : undefined;
  if (note) {
    const problem = noteProblem(note);
    if (problem)
      fail(
        400,
        problem,
        problem === 'NOTE_IDENTITY'
          ? 'Remove names, document numbers, dates of birth and contact details from the note.'
          : 'Remove medical details from the note. Record only the visit and its reason category.',
      );
  }
  const today = vientianeDate(now);
  if (body.visitDate > today || body.visitDate < addDays(today, -noticeLimits.pastDays))
    fail(400, 'VISIT_DATE', 'Choose a visit date from the last 30 days, not in the future.');
  const requestHash = contentHash({ ...body, note: note ?? null, idempotencyKey: undefined });
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,38))', [
    `hospital-notice:${ctx.tenantId}:${ctx.userId}:${body.idempotencyKey}`,
  ]);
  const prior = (
    await db.query(
      'SELECT id,request_hash FROM hospital_notices WHERE tenant_id=$1 AND author_id=$2 AND idempotency_key=$3',
      [ctx.tenantId, ctx.userId, body.idempotencyKey],
    )
  ).rows[0];
  if (prior) {
    if (prior.request_hash !== requestHash)
      fail(409, 'IDEMPOTENCY_CONFLICT', 'This request key was already used for different input.');
    return { notice: await readNotice(db, prior.id, key), created: false };
  }
  // The lookup this notice follows: the actor's own, found, at a facility they act for, recent.
  const check = (
    await db.query(
      `SELECT k.id,k.facility_id,k.case_id,k.case_tenant_id,k.membership_id FROM hospital_cover_checks k
        WHERE k.id=$1 AND k.actor_id=$2 AND k.outcome='FOUND'
          AND k.created_at > now()-interval '30 minutes'`,
      [body.checkId, ctx.userId],
    )
  ).rows[0];
  if (!check)
    fail(
      409,
      'CHECK_REQUIRED',
      'Check the traveller QR again before recording a notice (a check is valid for 30 minutes).',
    );
  await assertFacility(db, check.facility_id);
  const id = randomUUID();
  await db.query(
    `INSERT INTO hospital_notices(id,tenant_id,facility_id,author_id,check_id,case_id,case_tenant_id,
      membership_id,visit_date,reason,note_cipher,idempotency_key,request_hash)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      id,
      ctx.tenantId,
      check.facility_id,
      ctx.userId,
      check.id,
      check.case_id,
      check.case_tenant_id,
      check.membership_id,
      body.visitDate,
      body.reason,
      note ? encrypt(note, `${ctx.tenantId}:${id}`, key) : null,
      body.idempotencyKey,
      requestHash,
    ],
  );
  await db.query('SELECT hospital_notice_fanout($1)', [id]);
  return { notice: await readNotice(db, id, key), created: true };
}

async function readNotice(db: PoolClient, id: string, key: string) {
  const row = (
    await db.query<NoticeRow>(
      `SELECT ${noticeColumns} FROM hospital_notices n JOIN facilities f ON f.id=n.facility_id WHERE n.id=$1`,
      [id],
    )
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Notice was not found.');
  return noticeView(row, key);
}

/** The staff home: own facilities, recent notices there and today's lookup count. */
export async function hospitalHome(db: PoolClient, key: string): Promise<HospitalHome> {
  const facilities = await actorFacilities(db);
  const notices = (
    await db.query<NoticeRow>(
      `SELECT ${noticeColumns} FROM hospital_notices n JOIN facilities f ON f.id=n.facility_id
        WHERE n.tenant_id::text=current_setting('app.tenant_id',true)
          AND n.facility_id IN (SELECT actor_facility_ids())
        ORDER BY n.created_at DESC,n.id DESC LIMIT 20`,
    )
  ).rows;
  const checksToday = Number(
    (
      await db.query(
        `SELECT count(*) AS n FROM hospital_cover_checks
          WHERE tenant_id::text=current_setting('app.tenant_id',true)
            AND (created_at AT TIME ZONE 'Asia/Vientiane')::date=(now() AT TIME ZONE 'Asia/Vientiane')::date`,
      )
    ).rows[0].n,
  );
  return {
    facilities,
    notices: notices.map((row) => noticeView(row, key)),
    checksToday,
    demonstration: true,
  };
}

/**
 * Notices for one case, as the traveller side or an insurer sees them. RLS decides: the case
 * policy for the traveller side, insurer_tasks for an insurer.
 */
export async function caseNotices(db: PoolClient, caseId: string, key: string) {
  uuid.parse(caseId);
  const rows = (
    await db.query<NoticeRow>(
      `SELECT ${noticeColumns} FROM hospital_notices n JOIN facilities f ON f.id=n.facility_id
        WHERE n.case_id=$1 ORDER BY n.created_at DESC,n.id DESC LIMIT 50`,
      [caseId],
    )
  ).rows;
  return { items: rows.map((row) => noticeView(row, key)), demonstration: true };
}
