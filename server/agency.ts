import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  agencyApplyInput,
  agencyRosterCopyInput,
  agencyStages,
  agencyWorkspaceQuery,
  commissionEstimate,
  type AgencyApplyResult,
  type AgencyCaseItem,
  type AgencyCommissionLine,
  type AgencyEndorsement,
  type AgencyEndorsements,
  type AgencyStage,
  type AgencyWorkspace,
  type EndorsementRequestStatus,
  type RosterStatus,
} from '../shared/agency.js';
import type { Application, Context, Traveller } from '../shared/contracts.js';
import { productCatalog } from './catalog.js';
import { fail } from './auth.js';
import { contentHash, decrypt, encrypt, insuredHash, parseManifest } from './domain.js';

// Agency workspace (ADR-035, migration 029). Routes answer 404 while `agency.workspace` is
// off for the actor. Reads are for the agency roles of the selected tenant (RLS on cases,
// migration 002, decides which cases); changes are for submitters, checked here and again
// by RLS. Every stage, decision and figure is a SYNTHETIC demonstration: nothing here binds
// cover, approves a trip, verifies a licence or moves money.

export const agencyWorkspaceFlag = 'agency.workspace';

const uuid = z.uuid();

export function assertAgency(ctx: Context) {
  if (ctx.role !== 'preparer' && ctx.role !== 'submitter')
    fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
}
function assertSubmitter(ctx: Context) {
  if (ctx.role !== 'submitter') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
}

type CaseRow = {
  id: string;
  tenant_id: string;
  reference: string;
  kind: 'individual' | 'group';
  status: string;
  version: number;
  roster_version: number;
  payload: string;
  current_snapshot: string | null;
  updated_at: Date;
};
const casePayload = (row: CaseRow, key: string) =>
  decrypt<Application>(row.payload, `${row.tenant_id}:${row.id}`, key);
/** Who a roster row is, for diffs: the same identity rule as group memberships. */
const identity = (row: Pick<Traveller, 'nationality' | 'birthDate' | 'documentNumber'>) =>
  contentHash([row.nationality, row.birthDate, row.documentNumber]);

/** Serialises endorsement requests, decisions and applies on one task (as server/insurer.ts). */
const lockTask = (db: PoolClient, taskId: string) =>
  db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['insurer-task:' + taskId]);

function stageOf(row: Record<string, unknown>): AgencyStage {
  if (row.status === 'DRAFT') return 'draft';
  if (row.insurer_decided || row.bind_recorded) return 'insurer_decision';
  if (row.paid) return 'paid';
  if (row.quote_accepted || row.payment_pending) return 'awaiting_payment';
  return 'submitted';
}

function rosterStatusOf(row: Record<string, unknown>): RosterStatus {
  if (row.status === 'DRAFT') return 'editable';
  if (row.amended && (!row.tour_hash || row.tour_hash !== row.snapshot_hash))
    return 'review_needed';
  const latest = row.latest_endorsement as { outcome: string | null; applied: boolean } | null;
  if (latest && !latest.applied) {
    if (latest.outcome === 'ACCEPTED_DEMO') return 'endorsement_ready';
    if (latest.outcome !== 'DECLINED_DEMO') return 'endorsement_pending';
  }
  return 'locked';
}

/** One row per visible case of the selected tenant, with the facts its stage needs. */
const caseFacts = `
 SELECT c.id,c.tenant_id,c.reference,c.kind,c.status,c.version,c.roster_version,c.payload,
  c.current_snapshot,c.updated_at,s.insured_hash AS snapshot_hash,ts.insured_hash AS tour_hash,
  t.id AS task_id,
  EXISTS(SELECT 1 FROM payments p JOIN quotes q ON q.id=p.quote_id
   WHERE q.snapshot_id=c.current_snapshot AND p.status='SIMULATED_SUCCEEDED') AS paid,
  EXISTS(SELECT 1 FROM payments p JOIN quotes q ON q.id=p.quote_id
   WHERE q.snapshot_id=c.current_snapshot AND p.status='PENDING') AS payment_pending,
  EXISTS(SELECT 1 FROM quotes q WHERE q.snapshot_id=c.current_snapshot
   AND q.accepted_at IS NOT NULL) AS quote_accepted,
  EXISTS(SELECT 1 FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id
   WHERE q.snapshot_id=c.current_snapshot) AS bind_recorded,
  EXISTS(SELECT 1 FROM insurer_decisions d WHERE d.task_id=t.id AND d.set_version=1
   AND d.outcome<>'REFERRED_DEMO') AS insurer_decided,
  EXISTS(SELECT 1 FROM agency_endorsement_applications a
   WHERE a.to_snapshot=c.current_snapshot) AS amended,
  (SELECT json_build_object('outcome',(SELECT d.outcome FROM insurer_decisions d
     WHERE d.task_id=e.task_id AND d.set_version=e.set_version
     ORDER BY (d.outcome<>'REFERRED_DEMO') DESC,d.created_at DESC LIMIT 1),
    'applied',EXISTS(SELECT 1 FROM agency_endorsement_applications a WHERE a.endorsement_id=e.id))
   FROM insurer_endorsements e WHERE e.task_id=t.id ORDER BY e.set_version DESC LIMIT 1)
   AS latest_endorsement
 FROM cases c
 LEFT JOIN snapshots s ON s.id=c.current_snapshot
 LEFT JOIN LATERAL (SELECT it.id FROM insurer_tasks it WHERE it.case_id=c.id
  AND it.snapshot_id=c.current_snapshot ORDER BY it.created_at DESC LIMIT 1) t ON true
 LEFT JOIN LATERAL (SELECT st.insured_hash FROM snapshots st WHERE st.case_id=c.id
  AND st.purpose='teletour' ORDER BY st.version DESC LIMIT 1) ts ON true`;

export async function workspace(
  db: PoolClient,
  ctx: Context,
  key: string,
  input: unknown,
): Promise<AgencyWorkspace> {
  assertAgency(ctx);
  const query = agencyWorkspaceQuery.parse(input);
  // Commission rate from the approved products version (ADR-063).
  const rateBps = (await productCatalog(db)).commissionRateBps;
  const rows = (await db.query(`${caseFacts} ORDER BY c.updated_at DESC,c.id DESC LIMIT 500`))
    .rows as (CaseRow & Record<string, unknown>)[];
  const counts = Object.fromEntries(agencyStages.map((s) => [s, 0])) as Record<AgencyStage, number>;
  const all: AgencyCaseItem[] = [];
  let licenceCase: Application | null = null;
  for (const row of rows) {
    const p = casePayload(row, key);
    if (!licenceCase && row.kind === 'group' && p.companyLicence) licenceCase = p;
    const stage = stageOf(row);
    counts[stage] += 1;
    all.push({
      id: row.id,
      reference: row.reference,
      kind: row.kind,
      stage,
      version: Number(row.version),
      rosterVersion: Number(row.roster_version),
      destination: p.destination,
      startDate: p.startDate,
      endDate: p.endDate,
      travellerCount: p.travellers.length,
      rosterStatus: row.kind === 'group' ? rosterStatusOf(row) : null,
      insurerTask: Boolean(row.task_id),
      updatedAt: new Date(row.updated_at).toISOString(),
    });
  }
  const needle = query.q.toUpperCase();
  const items = all
    .filter(
      (item) =>
        (query.stage === 'all' || item.stage === query.stage) &&
        (query.kind === 'all' || item.kind === query.kind) &&
        (!needle || item.reference.includes(needle)),
    )
    .slice(0, 100);
  // Every successful synthetic payment on a visible case, earlier versions included, at the
  // cash it took: a re-paid version charged only the difference after credit (ADR-103).
  const paid = (
    await db.query(
      `SELECT c.id,c.reference,p.currency,sum(p.amount_minor-p.credit_minor)::bigint AS amount
       FROM payments p JOIN quotes q ON q.id=p.quote_id JOIN cases c ON c.id=q.case_id
       WHERE p.status='SIMULATED_SUCCEEDED'
       GROUP BY c.id,c.reference,p.currency ORDER BY c.reference LIMIT 200`,
    )
  ).rows;
  const lines: AgencyCommissionLine[] = paid.map((row) => ({
    caseId: String(row.id),
    reference: String(row.reference),
    paidAmountMinor: Number(row.amount),
    currency: String(row.currency),
    estimateMinor: commissionEstimate(Number(row.amount), rateBps),
  }));
  const currencies = [...new Set(lines.map((l) => l.currency))];
  const uploaded = Number(
    (
      await db.query(
        "SELECT count(*) FROM uploads WHERE tenant_id=$1 AND purpose='licence' AND deleted_at IS NULL",
        [ctx.tenantId],
      )
    ).rows[0].count,
  );
  const number = licenceCase?.companyLicence?.number ?? null;
  return {
    counts,
    total: all.length,
    items,
    commission: {
      rateBps,
      currency: currencies.length === 1 ? currencies[0] : null,
      totalEstimateMinor:
        currencies.length === 1 ? lines.reduce((sum, l) => sum + l.estimateMinor, 0) : 0,
      lines,
      synthetic: true,
      noMoneyMoves: true,
    },
    licence: {
      status: uploaded ? 'UPLOADED_UNVERIFIED' : number ? 'RECORDED_UNVERIFIED' : 'MISSING',
      companyLicenceEnding: number ? number.slice(-3) : null,
      companyLicenceExpiresOn: licenceCase?.companyLicence?.expiresOn ?? null,
      uploadedFiles: uploaded,
    },
    canSubmit: ctx.role === 'submitter',
  };
}

async function caseRow(db: PoolClient, id: string, lock = false): Promise<CaseRow> {
  uuid.parse(id);
  const row = (await db.query(`SELECT * FROM cases WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id]))
    .rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Application was not found.');
  return row;
}

/** Endorsement requests of one group case, with the insurer's answers, for the agency. */
export async function endorsements(
  db: PoolClient,
  ctx: Context,
  key: string,
  caseId: string,
): Promise<AgencyEndorsements> {
  assertAgency(ctx);
  const row = await caseRow(db, caseId);
  if (row.kind !== 'group')
    fail(409, 'GROUP_REQUIRED', 'Roster changes are available only for group trips.');
  const roster = casePayload(row, key).travellers;
  const task = (
    await db.query(
      'SELECT id FROM insurer_tasks WHERE case_id=$1 AND snapshot_id=$2 ORDER BY created_at DESC LIMIT 1',
      [caseId, row.current_snapshot],
    )
  ).rows[0] as { id: string } | undefined;
  const requests = (
    await db.query(
      `SELECT e.*,t.snapshot_id AS task_snapshot,
        (SELECT max(x.set_version) FROM insurer_endorsements x WHERE x.task_id=e.task_id) AS latest,
        a.created_at AS applied_at
       FROM insurer_endorsements e JOIN insurer_tasks t ON t.id=e.task_id
       LEFT JOIN agency_endorsement_applications a ON a.endorsement_id=e.id
       WHERE e.case_id=$1 ORDER BY e.created_at DESC,e.set_version DESC LIMIT 50`,
      [caseId],
    )
  ).rows;
  const decisions = (
    await db.query(
      `SELECT d.task_id,d.set_version,d.outcome,d.reason,d.created_at FROM insurer_decisions d
       JOIN insurer_tasks t ON t.id=d.task_id WHERE t.case_id=$1 ORDER BY d.created_at`,
      [caseId],
    )
  ).rows;
  const decisionFor = (taskId: string, version: number) => {
    const all = decisions.filter(
      (d) => String(d.task_id) === taskId && Number(d.set_version) === version,
    );
    return all.find((d) => d.outcome !== 'REFERRED_DEMO') ?? all.at(-1) ?? null;
  };
  const current = new Map(roster.map((r) => [identity(r), r.name]));
  const items: AgencyEndorsement[] = requests.map((e) => {
    const decision = decisionFor(String(e.task_id), Number(e.set_version));
    const live = e.task_snapshot === row.current_snapshot && Number(e.latest) === e.set_version;
    const status: EndorsementRequestStatus = e.applied_at
      ? 'applied'
      : decision?.outcome === 'ACCEPTED_DEMO'
        ? 'accepted'
        : decision?.outcome === 'DECLINED_DEMO'
          ? 'declined'
          : !live
            ? 'superseded'
            : decision?.outcome === 'REFERRED_DEMO'
              ? 'referred'
              : 'pending';
    let added: string[] = [],
      removed: string[] = [];
    if (live && status !== 'applied') {
      const proposed = decrypt<Traveller[]>(e.payload, `${e.tenant_id}:${e.id}`, key);
      const ids = new Set(proposed.map(identity));
      added = proposed.filter((r) => !current.has(identity(r))).map((r) => r.name);
      removed = roster.filter((r) => !ids.has(identity(r))).map((r) => r.name);
    }
    return {
      id: String(e.id),
      setVersion: Number(e.set_version),
      travellerCount: Number(e.traveller_count),
      previousTravellerCount: Number(e.previous_count),
      insuredHash: String(e.insured_hash),
      createdAt: new Date(e.created_at).toISOString(),
      status,
      reason: decision && decision.outcome !== 'ACCEPTED_DEMO' ? String(decision.reason) : '',
      decidedAt: decision ? new Date(decision.created_at).toISOString() : null,
      added,
      removed,
      appliedAt: e.applied_at ? new Date(e.applied_at).toISOString() : null,
      canApply: status === 'accepted' && live && ctx.role === 'submitter',
    };
  });
  const accepted = task
    ? (
        await db.query(
          "SELECT 1 FROM insurer_decisions WHERE task_id=$1 AND outcome='ACCEPTED_DEMO' LIMIT 1",
          [task.id],
        )
      ).rowCount
    : 0;
  const applied = (
    await db.query(
      'SELECT endorsement_id,to_case_version,to_snapshot,created_at FROM agency_endorsement_applications WHERE case_id=$1 ORDER BY created_at DESC',
      [caseId],
    )
  ).rows;
  const tour = (
    await db.query(
      "SELECT insured_hash FROM snapshots WHERE case_id=$1 AND purpose='teletour' ORDER BY version DESC LIMIT 1",
      [caseId],
    )
  ).rows[0];
  const snapshot = row.current_snapshot
    ? (await db.query('SELECT insured_hash FROM snapshots WHERE id=$1', [row.current_snapshot]))
        .rows[0]
    : null;
  return {
    caseId,
    reference: row.reference,
    caseVersion: Number(row.version),
    rosterVersion: Number(row.roster_version),
    travellers: roster.map(({ name, nationality, birthDate, documentNumber, gender }) => ({
      name,
      nationality,
      birthDate,
      documentNumber,
      ...(gender ? { gender } : {}),
    })),
    blocked:
      ctx.role !== 'submitter'
        ? 'ROLE'
        : !task
          ? 'NOT_BOUND'
          : !accepted
            ? 'BIND_NOT_ACCEPTED'
            : null,
    requests: items,
    applied: applied.map((a) => ({
      endorsementId: String(a.endorsement_id),
      toCaseVersion: Number(a.to_case_version),
      appliedAt: new Date(a.created_at).toISOString(),
    })),
    reviewRequired: Boolean(
      applied.some((a) => a.to_snapshot === row.current_snapshot) &&
      (!tour || tour.insured_hash !== snapshot?.insured_hash),
    ),
  };
}

/** Membership reuse for a changed roster (Platform.groupTravellers); injected by the caller. */
export type RosterMerge = (
  previous: Traveller[],
  incoming: Traveller[],
) => { rows: Traveller[]; created: string[] };

/**
 * Applies an insurer-accepted endorsement as a NEW immutable case version: the accepted
 * roster becomes the case roster, a new insurance snapshot carries its insured-set hash and
 * the next roster version, and the case points at it. Quotes, payments, binds and TeleTour
 * approvals of the earlier version stay with that version and are never carried forward,
 * so the group needs a new TeleTour review and a new demonstration quote before any bind.
 * Idempotent per request key; refused for a stale case version, a superseded or undecided
 * request, a request already applied, and a legacy review snapshot.
 */
export async function applyEndorsement(
  db: PoolClient,
  ctx: Context,
  key: string,
  merge: RosterMerge,
  endorsementId: string,
  input: unknown,
): Promise<AgencyApplyResult> {
  assertSubmitter(ctx);
  uuid.parse(endorsementId);
  const body = agencyApplyInput.parse(input);
  const requestHash = contentHash({ endorsementId, expectedCaseVersion: body.expectedCaseVersion });
  const e = (await db.query('SELECT * FROM insurer_endorsements WHERE id=$1', [endorsementId]))
    .rows[0];
  if (!e) fail(404, 'NOT_FOUND', 'Change request was not found.');
  // Lock order as in requestEndorsement: the case row, then the task.
  const row = await caseRow(db, e.case_id, true);
  await lockTask(db, e.task_id);
  const result = (a: Record<string, unknown>): AgencyApplyResult => ({
    caseId: String(a.case_id),
    caseVersion: Number(a.to_case_version),
    rosterVersion: Number(a.roster_version),
    snapshotId: String(a.to_snapshot),
    insuredHash: String(a.insured_hash),
    reviewRequired: true,
    synthetic: true,
    noCoverage: true,
  });
  const prior = (
    await db.query(
      `SELECT a.*,s.roster_version FROM agency_endorsement_applications a
       JOIN snapshots s ON s.id=a.to_snapshot WHERE a.tenant_id=$1 AND a.idempotency_key=$2`,
      [ctx.tenantId, body.idempotencyKey],
    )
  ).rows[0];
  if (prior) {
    if (prior.request_hash !== requestHash)
      fail(409, 'IDEMPOTENCY_CONFLICT', 'This request key was already used for different input.');
    return result(prior);
  }
  if (
    (
      await db.query('SELECT 1 FROM agency_endorsement_applications WHERE endorsement_id=$1', [
        e.id,
      ])
    ).rowCount
  )
    fail(409, 'ALREADY_APPLIED', 'This change was already applied to the case.');
  if (row.status !== 'SUBMITTED' || row.version !== body.expectedCaseVersion)
    fail(409, 'VERSION_CONFLICT', 'This case changed. Refresh before applying the change.');
  const task = (await db.query('SELECT snapshot_id FROM insurer_tasks WHERE id=$1', [e.task_id]))
    .rows[0];
  const latest = Number(
    (await db.query('SELECT insurer_task_latest_version($1) AS v', [e.task_id])).rows[0].v,
  );
  if (task?.snapshot_id !== row.current_snapshot || latest !== Number(e.set_version))
    fail(409, 'STALE_VERSION', 'A newer version of this case or request exists. Refresh first.');
  const accepted = (
    await db.query(
      "SELECT 1 FROM insurer_decisions WHERE task_id=$1 AND set_version=$2 AND endorsement_id=$3 AND outcome='ACCEPTED_DEMO' AND insured_hash=$4",
      [e.task_id, e.set_version, e.id, e.insured_hash],
    )
  ).rowCount;
  if (!accepted)
    fail(
      409,
      'ENDORSEMENT_NOT_ACCEPTED',
      'Only a change the insurer accepted (demonstration) can be applied.',
    );
  const from = (
    await db.query(
      'SELECT id,payload,legacy_review_required,purpose FROM snapshots WHERE id=$1 AND case_id=$2',
      [row.current_snapshot, row.id],
    )
  ).rows[0];
  if (!from || from.purpose !== 'insurance')
    fail(409, 'INSURANCE_SNAPSHOT_MISSING', 'Insurance snapshot is missing.');
  if (from.legacy_review_required)
    fail(
      409,
      'LEGACY_AMENDMENT_UNSUPPORTED',
      'A legacy review version cannot take a roster change. Revise it through the travel desk.',
    );
  const proposed = decrypt<Traveller[]>(e.payload, `${e.tenant_id}:${e.id}`, key);
  if (insuredHash(proposed) !== e.insured_hash)
    fail(409, 'VERSION_MISMATCH', 'The stored change does not match its insured-set hash.');
  const previous = casePayload(row, key);
  const members = merge(previous.travellers, proposed);
  const setHash = insuredHash(members.rows);
  const toVersion = row.version + 1,
    rosterVersion = row.roster_version + 1,
    snapshotId = randomUUID();
  const fromSnapshot = decrypt<{ application: Application } & Record<string, unknown>>(
    from.payload,
    `${row.tenant_id}:${from.id}`,
    key,
  );
  const {
    insuranceAtSubmission: _stage,
    application: _application,
    ...kept
  } = fromSnapshot as Record<string, unknown>;
  const snapshot = {
    ...kept,
    application: { ...fromSnapshot.application, travellers: members.rows },
    reference: row.reference,
    version: toVersion,
    amendment: { endorsementId: e.id, fromSnapshot: from.id, synthetic: true },
  };
  if (members.created.length)
    await db.query(
      "INSERT INTO trip_memberships(id,case_id,tenant_id,source) SELECT unnest($1::uuid[]),$2,$3,'case'",
      [members.created, row.id, row.tenant_id],
    );
  await db.query(
    "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,purpose,roster_version) VALUES($1,$2,$3,$4,$5,$6,$7,'insurance',$8)",
    [
      snapshotId,
      row.id,
      row.tenant_id,
      toVersion,
      encrypt(snapshot, `${row.tenant_id}:${snapshotId}`, key),
      contentHash(snapshot),
      setHash,
      rosterVersion,
    ],
  );
  await db.query(
    'UPDATE cases SET payload=$1,version=$2,roster_version=$3,current_snapshot=$4,updated_at=now() WHERE id=$5',
    [
      encrypt({ ...previous, travellers: members.rows }, `${row.tenant_id}:${row.id}`, key),
      toVersion,
      rosterVersion,
      snapshotId,
      row.id,
    ],
  );
  // The new roster needs a new TeleTour approval: the group's border rows are withdrawn until
  // that approval feeds them again (ADR-081).
  if (row.kind === 'group') await db.query("SELECT border_feed_sync($1,'[]'::jsonb)", [row.id]);
  const applied = (
    await db.query(
      `INSERT INTO agency_endorsement_applications(id,endorsement_id,task_id,case_id,tenant_id,
        from_snapshot,to_snapshot,from_case_version,to_case_version,insured_hash,idempotency_key,
        request_hash,applied_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [
        randomUUID(),
        e.id,
        e.task_id,
        row.id,
        row.tenant_id,
        from.id,
        snapshotId,
        row.version,
        toVersion,
        setHash,
        body.idempotencyKey,
        requestHash,
        ctx.userId,
      ],
    )
  ).rows[0];
  await db.query(
    'INSERT INTO audit_events(id,tenant_id,case_id,snapshot_id,actor_id,action) VALUES($1,$2,$3,$4,$5,$6)',
    [
      randomUUID(),
      row.tenant_id,
      row.id,
      snapshotId,
      ctx.userId,
      'insurer.endorsement.applied.demo',
    ],
  );
  await db.query(
    'INSERT INTO outbox_events(id,tenant_id,case_id,event_type,payload) VALUES($1,$2,$3,$4,$5)',
    [
      randomUUID(),
      row.tenant_id,
      row.id,
      'insurer.endorsement.applied.demo',
      JSON.stringify({ resourceId: snapshotId, caseId: row.id, synthetic: true }),
    ],
  );
  return result({ ...applied, roster_version: rosterVersion });
}

/** The roster of an existing group case, for a new draft (new travel dates, no itinerary). */
export async function rosterSource(db: PoolClient, ctx: Context, key: string, input: unknown) {
  assertAgency(ctx);
  const body = agencyRosterCopyInput.parse(input);
  if (body.endDate < body.startDate)
    fail(400, 'VALIDATION_ERROR', 'The end date must be on or after the start date.');
  const row = await caseRow(db, body.sourceCaseId);
  if (row.kind !== 'group') fail(409, 'GROUP_REQUIRED', 'Copy a roster from a group trip.');
  const source = casePayload(row, key);
  if (!source.travellers.length) fail(409, 'ROSTER_EMPTY', 'That group has no travellers.');
  const application: Application = {
    kind: 'group',
    startDate: body.startDate,
    endDate: body.endDate,
    destination: source.destination,
    ...(source.destinationPlace ? { destinationPlace: source.destinationPlace } : {}),
    travellers: source.travellers.map(({ membershipId: _m, ...traveller }) => traveller),
    itinerary: [],
    ...(source.companyLicence ? { companyLicence: source.companyLicence } : {}),
  };
  return { application, sourceReference: row.reference };
}

/** Parses a CSV manifest with the travel desk's import rules; nothing is stored. */
export function parseRoster(ctx: Context, input: unknown) {
  assertAgency(ctx);
  const { csv } = z
    .object({ csv: z.string().max(512000) })
    .strict()
    .parse(input);
  const { rows, errors } = parseManifest(csv);
  return { rows, errors: errors.slice(0, 50), errorCount: errors.length };
}
