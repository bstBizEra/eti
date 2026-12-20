import { randomUUID } from 'node:crypto';
import { notifyEvent } from './notifications.js';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  insurerDecisionInput,
  travellerSchema,
  type Context,
  type InsurerDecision,
  type InsurerAgeBands,
  type InsurerDecisionOutcome,
  type InsurerTeletourState,
  type InsurerTripFacts,
  type InsurerNetwork,
  type InsurerWorkItem,
  type InsurerPortfolio,
  type InsurerWorkspace,
} from '../shared/contracts.js';
import { fail } from './auth.js';
import { contentHash, encrypt, insuredHash } from './domain.js';
import { brandOfTenant, insurerDirectory, insurerName } from './insurerDirectory.js';
import { provinceDistrict } from './references.js';

// Insurer workspace (ADR-034, migration 028). Every decision here is a SYNTHETIC
// demonstration: it never writes bind_attempts, never issues an ePolicy and never moves the
// ADR-011 issuance guard. Routes answer 404 while `insurer.workspace` is off for the actor.
// The role checks below are repeated by RLS, so a missed check cannot widen access.

export const insurerWorkspaceFlag = 'insurer.workspace';

const uuid = z.string().uuid();
const outcomeCode: Record<'accept' | 'decline' | 'refer', InsurerDecisionOutcome> = {
  accept: 'ACCEPTED_DEMO',
  decline: 'DECLINED_DEMO',
  refer: 'REFERRED_DEMO',
};

export function assertInsurer(ctx: Context) {
  if (ctx.role !== 'insurer') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
}

/** The brand served by the actor's insurer tenant (insurer directory), never client input. */
async function brandOf(db: PoolClient, ctx: Context) {
  const id = brandOfTenant(await insurerDirectory(db), ctx.tenantId);
  if (!id) fail(403, 'ROLE_DENIED', 'This workspace serves no insurer brand.');
  return id!;
}

/** Serialises decisions and endorsement requests on one task across tenants. */
const lockTask = (db: PoolClient, taskId: string) =>
  db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['insurer-task:' + taskId]);

const decisionView = (row: Record<string, unknown>): InsurerDecision => ({
  id: String(row.id),
  outcome: row.outcome as InsurerDecisionOutcome,
  reason: String(row.reason),
  setVersion: Number(row.set_version),
  insuredHash: String(row.insured_hash),
  decidedAt: new Date(row.created_at as string).toISOString(),
  synthetic: true,
});

export async function workspace(
  db: PoolClient,
  ctx: Context,
  slaMinutes: number,
): Promise<InsurerWorkspace> {
  assertInsurer(ctx);
  const rows = (
    await db.query(
      `SELECT * FROM (
        SELECT t.id AS item_id,t.id AS task_id,1 AS set_version,t.insured_hash,t.traveller_count,
          NULL::integer AS previous_count,t.created_at AS received_at,t.case_reference,t.insurer_id,
          t.product_name,t.amount_minor,t.currency,t.case_kind,
          (SELECT count(*)::int FROM insurer_tasks p WHERE p.case_id=t.case_id AND (p.created_at,p.id)<=(t.created_at,t.id)) AS policy_version
         FROM insurer_tasks t WHERE t.insurer_tenant_id=$1
        UNION ALL
        SELECT e.id,t.id,e.set_version,e.insured_hash,e.traveller_count,e.previous_count,
          e.created_at,t.case_reference,t.insurer_id,t.product_name,t.amount_minor,t.currency,
          t.case_kind,(SELECT count(*)::int FROM insurer_tasks p WHERE p.case_id=t.case_id AND (p.created_at,p.id)<=(t.created_at,t.id)) AS policy_version
         FROM insurer_endorsements e JOIN insurer_tasks t ON t.id=e.task_id
         WHERE e.insurer_tenant_id=$1
       ) item ORDER BY received_at DESC, item_id LIMIT 200`,
      [ctx.tenantId],
    )
  ).rows;
  const taskIds = [...new Set(rows.map((row) => String(row.task_id)))];
  const latest = new Map<string, number>(
    (
      await db.query(
        'SELECT task_id,max(set_version) AS latest FROM insurer_endorsements WHERE task_id=ANY($1::uuid[]) GROUP BY task_id',
        [taskIds],
      )
    ).rows.map((row) => [String(row.task_id), Number(row.latest)]),
  );
  const decisions = (
    await db.query(
      'SELECT * FROM insurer_decisions WHERE insurer_tenant_id=$1 AND task_id=ANY($2::uuid[]) ORDER BY created_at,id',
      [ctx.tenantId, taskIds],
    )
  ).rows;
  const trips = new Map<string, InsurerTripFacts>(
    (
      await db.query(
        `SELECT task_id,to_char(start_date,'YYYY-MM-DD') AS start_date,
                to_char(end_date,'YYYY-MM-DD') AS end_date,destination,age_bands
           FROM insurer_task_trips WHERE task_id=ANY($1::uuid[])`,
        [taskIds],
      )
    ).rows.map((row) => [
      String(row.task_id),
      {
        startDate: String(row.start_date),
        endDate: String(row.end_date),
        destination: String(row.destination),
        ageBands: row.age_bands as InsurerAgeBands,
      },
    ]),
  );
  const tours = new Map<string, InsurerWorkItem['teletour']>(
    (await db.query('SELECT * FROM insurer_task_teletour($1::uuid[])', [taskIds])).rows.map(
      (row) => [
        String(row.task_id),
        {
          state: row.state as InsurerTeletourState,
          version: row.tour_version === null ? null : Number(row.tour_version),
          approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
        },
      ],
    ),
  );
  // Already issued under delegated authority (migration 064): the insurer reviews after issue.
  const delegated = new Set(
    (await db.query('SELECT task_id FROM insurer_task_delegated($1::uuid[])', [taskIds])).rows.map(
      (row) => String(row.task_id),
    ),
  );
  const items: InsurerWorkItem[] = rows.map((row) => {
    const taskId = String(row.task_id),
      setVersion = Number(row.set_version);
    const history = decisions
      .filter((d) => String(d.task_id) === taskId && Number(d.set_version) === setVersion)
      .map(decisionView);
    const final = history.find((d) => d.outcome !== 'REFERRED_DEMO');
    const receivedAt = new Date(row.received_at as string).toISOString();
    const teletour = tours.get(taskId) ?? {
      state: 'NOT_SUBMITTED',
      version: null,
      approvedAt: null,
    };
    const tripKind = row.case_kind === 'individual' ? 'individual' : 'group';
    // A group bind is decidable once TeleTour approved the trip: the clock starts at the later
    // of arrival and approval. An endorsement follows an accepted bind, and an individual trip
    // has no TeleTour (migration 084), so both start on arrival.
    const clockStartsAt =
      setVersion !== 1 || tripKind === 'individual'
        ? receivedAt
        : teletour.approvedAt
          ? teletour.approvedAt > receivedAt
            ? teletour.approvedAt
            : receivedAt
          : null;
    return {
      id: String(row.item_id),
      taskId,
      kind: setVersion === 1 ? 'bind' : 'endorse',
      tripKind,
      caseReference: String(row.case_reference),
      insurerId: String(row.insurer_id),
      productName: String(row.product_name),
      travellerCount: Number(row.traveller_count),
      previousTravellerCount: row.previous_count === null ? null : Number(row.previous_count),
      amountMinor: Number(row.amount_minor),
      currency: String(row.currency),
      setVersion,
      policyVersion: Math.max(1, Number(row.policy_version)),
      insuredHash: String(row.insured_hash),
      receivedAt,
      clockStartsAt,
      trip: trips.get(taskId) ?? null,
      teletour,
      delegatedIssue: setVersion === 1 && delegated.has(taskId),
      current: setVersion === (latest.get(taskId) ?? 1),
      decision: final ?? history.at(-1) ?? null,
      history,
    };
  });
  return { slaMinutes, serverTime: new Date().toISOString(), items };
}

/**
 * Records one synthetic decision on the task's latest insured-set version. The confirm
 * screen sends the version and hash it showed; anything older is refused (STALE_VERSION),
 * a hash that does not match is refused (VERSION_MISMATCH), and a repeated request key
 * returns the first decision instead of recording a second one.
 */
export async function decide(db: PoolClient, ctx: Context, input: unknown) {
  assertInsurer(ctx);
  const body = insurerDecisionInput.parse(input);
  const requestHash = contentHash({
    taskId: body.taskId,
    setVersion: body.setVersion,
    insuredHash: body.insuredHash,
    outcome: body.outcome,
    reason: body.reason,
  });
  await lockTask(db, body.taskId);
  const prior = (
    await db.query(
      'SELECT * FROM insurer_decisions WHERE insurer_tenant_id=$1 AND idempotency_key=$2',
      [ctx.tenantId, body.idempotencyKey],
    )
  ).rows[0];
  if (prior) {
    if (prior.request_hash !== requestHash)
      fail(409, 'IDEMPOTENCY_CONFLICT', 'This request key was already used for different input.');
    return { decision: decisionView(prior), synthetic: true, noCoverage: true };
  }
  const task = (
    await db.query('SELECT * FROM insurer_tasks WHERE id=$1 AND insurer_tenant_id=$2', [
      body.taskId,
      ctx.tenantId,
    ])
  ).rows[0];
  if (!task) fail(404, 'NOT_FOUND', 'Insurer task was not found.');
  const latest = Number(
    (await db.query('SELECT insurer_task_latest_version($1) AS v', [body.taskId])).rows[0].v,
  );
  if (body.setVersion > latest) fail(404, 'NOT_FOUND', 'This version was not found.');
  if (body.setVersion < latest)
    fail(
      409,
      'STALE_VERSION',
      'A newer version of this case reached the queue. Review the current version instead.',
    );
  const version =
    body.setVersion === 1
      ? { id: null, hash: String(task.insured_hash) }
      : await db
          .query(
            'SELECT id,insured_hash AS hash FROM insurer_endorsements WHERE task_id=$1 AND set_version=$2',
            [body.taskId, body.setVersion],
          )
          .then((r) => r.rows[0] as { id: string; hash: string });
  if (version.hash !== body.insuredHash)
    fail(
      409,
      'VERSION_MISMATCH',
      'The insured set changed since you checked it. Review the current version.',
    );
  const decided = (
    await db.query(
      "SELECT 1 FROM insurer_decisions WHERE task_id=$1 AND set_version=$2 AND outcome<>'REFERRED_DEMO'",
      [body.taskId, body.setVersion],
    )
  ).rowCount;
  if (decided) fail(409, 'ALREADY_DECIDED', 'This version already has a final decision.');
  const row = (
    await db.query(
      `INSERT INTO insurer_decisions(id,task_id,insurer_tenant_id,set_version,endorsement_id,kind,
        outcome,reason,insured_hash,idempotency_key,request_hash,decided_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [
        randomUUID(),
        body.taskId,
        ctx.tenantId,
        body.setVersion,
        version.id,
        body.setVersion === 1 ? 'bind' : 'endorse',
        outcomeCode[body.outcome],
        body.reason,
        version.hash,
        body.idempotencyKey,
        requestHash,
        ctx.userId,
      ],
    )
  ).rows[0];
  // The case owner hears of a final answer; a referral is internal to the insurer.
  if (body.outcome !== 'refer')
    await notifyEvent(
      db,
      body.outcome === 'accept' ? 'bind.accepted' : 'bind.declined',
      body.taskId,
      String(row.id),
    );
  return { decision: decisionView(row), synthetic: true, noCoverage: true };
}

const endorsementInput = z
  .object({
    travellers: z.array(travellerSchema).min(1).max(1000),
    idempotencyKey: uuid,
  })
  .strict();

/**
 * Agency side: asks the case's insurer to endorse a changed roster on a paid group case
 * whose bind the insurer accepted (demonstration). Creates the next insured-set version of
 * the task, which supersedes any undecided older request. The case itself is unchanged.
 */
export async function requestEndorsement(
  db: PoolClient,
  ctx: Context,
  key: string,
  caseId: string,
  input: unknown,
) {
  if (ctx.role !== 'submitter') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
  uuid.parse(caseId);
  const body = endorsementInput.parse(input);
  return proposeEndorsement(db, ctx, key, caseId, body.travellers, body.idempotencyKey);
}

/**
 * The endorsement request itself, shared with a partial roster cancellation (ADR-040), which
 * asks for the paid roster without the cancelled people through this same mechanism.
 */
export async function proposeEndorsement(
  db: PoolClient,
  ctx: Context,
  key: string,
  caseId: string,
  roster: z.infer<typeof travellerSchema>[],
  idempotencyKey: string,
) {
  if (ctx.role !== 'submitter') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
  const body = { idempotencyKey };
  const travellers = roster.map(({ membershipId: _m, ...row }) => row);
  const setHash = insuredHash(travellers);
  const requestHash = contentHash({ caseId, setHash });
  const row = (
    await db.query('SELECT id,tenant_id,kind,current_snapshot FROM cases WHERE id=$1 FOR UPDATE', [
      caseId,
    ])
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Application was not found.');
  const task = (
    await db.query(
      'SELECT * FROM insurer_tasks WHERE case_id=$1 AND snapshot_id=$2 ORDER BY created_at DESC LIMIT 1',
      [caseId, row.current_snapshot],
    )
  ).rows[0];
  if (!task)
    fail(409, 'NOT_BOUND', 'Only a paid group case with an insurer task can request a change.');
  await lockTask(db, task.id);
  const prior = (
    await db.query('SELECT * FROM insurer_endorsements WHERE tenant_id=$1 AND idempotency_key=$2', [
      ctx.tenantId,
      body.idempotencyKey,
    ])
  ).rows[0];
  const view = (e: Record<string, unknown>) => ({
    id: String(e.id),
    taskId: String(e.task_id),
    setVersion: Number(e.set_version),
    travellerCount: Number(e.traveller_count),
    previousTravellerCount: Number(e.previous_count),
    insuredHash: String(e.insured_hash),
    synthetic: true,
    noCoverage: true,
  });
  if (prior) {
    if (prior.request_hash !== requestHash)
      fail(409, 'IDEMPOTENCY_CONFLICT', 'This request key was already used for different input.');
    return view(prior);
  }
  const accepted = (
    await db.query(
      "SELECT set_version FROM insurer_decisions WHERE task_id=$1 AND outcome='ACCEPTED_DEMO' ORDER BY set_version DESC LIMIT 1",
      [task.id],
    )
  ).rows[0];
  if (!accepted || !(Number(accepted.set_version) >= 1))
    fail(409, 'BIND_NOT_ACCEPTED', 'The insurer has not accepted this case in the demonstration.');
  const versions = (
    await db.query(
      'SELECT set_version,insured_hash,traveller_count FROM insurer_endorsements WHERE task_id=$1 ORDER BY set_version',
      [task.id],
    )
  ).rows;
  const all = [
    { set_version: 1, insured_hash: task.insured_hash, traveller_count: task.traveller_count },
    ...versions,
  ];
  const base = all.find((v) => Number(v.set_version) === Number(accepted.set_version))!;
  const newest = all.at(-1)!;
  if (newest.insured_hash === setHash || base.insured_hash === setHash)
    fail(409, 'NO_CHANGE', 'The roster is the same as the version the insurer already has.');
  const id = randomUUID();
  const created = (
    await db.query(
      `INSERT INTO insurer_endorsements(id,task_id,case_id,tenant_id,insurer_tenant_id,set_version,
        insured_hash,traveller_count,previous_count,payload,idempotency_key,request_hash,requested_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [
        id,
        task.id,
        caseId,
        row.tenant_id,
        task.insurer_tenant_id,
        Number(newest.set_version) + 1,
        setHash,
        travellers.length,
        Number(base.traveller_count),
        encrypt(travellers, `${row.tenant_id}:${id}`, key),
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
      caseId,
      row.current_snapshot,
      ctx.userId,
      'insurer.endorsement.requested.demo',
    ],
  );
  return view(created);
}

/** Active directory hospitals and clinics, each marked when it is in this insurer's network. */
export async function network(db: PoolClient, ctx: Context): Promise<InsurerNetwork> {
  assertInsurer(ctx);
  const insurerId = await brandOf(db, ctx);
  const rows = (
    await db.query(
      `SELECT f.id,f.name_en,f.name_lo,f.kind,f.province_id,f.district_id,
        EXISTS(SELECT 1 FROM insurer_network_facilities n
         WHERE n.facility_id=f.id AND n.insurer_tenant_id=$1) AS in_network
       FROM facilities f WHERE f.active ORDER BY f.province_id,f.name_en,f.id LIMIT 500`,
      [ctx.tenantId],
    )
  ).rows;
  const fallback = (id: unknown) => ({ id: String(id), en: String(id), lo: String(id) });
  return {
    insurerId,
    items: rows.map((row) => {
      const place = provinceDistrict(String(row.province_id), String(row.district_id));
      return {
        facilityId: String(row.id),
        nameEn: String(row.name_en),
        nameLo: String(row.name_lo),
        kind: row.kind,
        province: place?.province ?? fallback(row.province_id),
        district: place?.district ?? fallback(row.district_id),
        inNetwork: Boolean(row.in_network),
      };
    }),
  };
}

export async function setNetwork(db: PoolClient, ctx: Context, facilityId: string, input: unknown) {
  assertInsurer(ctx);
  const insurerId = await brandOf(db, ctx);
  uuid.parse(facilityId);
  const body = z.object({ inNetwork: z.boolean() }).strict().parse(input);
  const facility = (
    await db.query('SELECT id FROM facilities WHERE id=$1 AND active', [facilityId])
  ).rows[0];
  if (!facility) fail(404, 'NOT_FOUND', 'Facility was not found.');
  if (body.inNetwork)
    await db.query(
      'INSERT INTO insurer_network_facilities(insurer_tenant_id,insurer_id,facility_id,added_by) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [ctx.tenantId, insurerId, facilityId, ctx.userId],
    );
  else
    await db.query(
      'DELETE FROM insurer_network_facilities WHERE insurer_tenant_id=$1 AND facility_id=$2',
      [ctx.tenantId, facilityId],
    );
  return { facilityId, inNetwork: body.inNetwork, synthetic: true };
}

/**
 * Finder side: for each listed facility, the names of the actor's trip insurers (a paid
 * synthetic quote on a case the actor can see) that marked it in their demo network.
 */
export async function demoNetworksFor(db: PoolClient, facilityIds: string[]) {
  const result = new Map<string, string[]>();
  if (!facilityIds.length) return result;
  const rows = (
    await db.query(
      `SELECT DISTINCT n.facility_id,n.insurer_id FROM insurer_network_facilities n
       WHERE n.facility_id=ANY($1::uuid[]) AND EXISTS(SELECT 1 FROM quotes q
        JOIN payments p ON p.quote_id=q.id
        WHERE q.insurer_id=n.insurer_id AND p.status='SIMULATED_SUCCEEDED')
       ORDER BY n.insurer_id`,
      [facilityIds],
    )
  ).rows;
  const directory = await insurerDirectory(db);
  for (const row of rows) {
    const name = insurerName(directory, String(row.insurer_id));
    const id = String(row.facility_id);
    result.set(id, [...(result.get(id) ?? []), name]);
  }
  return result;
}

/**
 * Portfolio KPIs for the insurer workspace (audit G7). Aggregates over every bind task, claim
 * and refund of the caller's insurer tenant (no row limit, no traveller data). A bind counts by
 * its latest final decision on the bound version (set version 1); a referral is not final.
 */
export async function portfolio(
  db: PoolClient,
  ctx: Context,
  now = new Date(),
): Promise<InsurerPortfolio> {
  assertInsurer(ctx);
  const month = new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 8) + '01';
  const b = (
    await db.query(
      `WITH fin AS (
         SELECT DISTINCT ON (d.task_id) d.task_id, d.outcome, d.created_at FROM insurer_decisions d
          WHERE d.insurer_tenant_id=$1 AND d.set_version=1 AND d.outcome<>'REFERRED_DEMO'
          ORDER BY d.task_id, d.created_at DESC, d.id DESC),
       first AS (
         SELECT task_id, min(created_at) AS at FROM insurer_decisions
          WHERE insurer_tenant_id=$1 AND set_version=1 AND outcome<>'REFERRED_DEMO'
          GROUP BY task_id)
       SELECT count(*)::int AS total,
         count(*) FILTER (WHERE fin.outcome='ACCEPTED_DEMO')::int AS accepted,
         count(*) FILTER (WHERE fin.outcome='DECLINED_DEMO')::int AS declined,
         count(*) FILTER (WHERE fin.task_id IS NULL)::int AS waiting,
         coalesce(sum(t.amount_minor) FILTER (WHERE fin.outcome='ACCEPTED_DEMO' AND t.currency='LAK'),0)::bigint AS premium,
         coalesce(sum(t.amount_minor) FILTER (WHERE fin.outcome='ACCEPTED_DEMO' AND t.currency='LAK'
           AND fin.created_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Vientiane')),0)::bigint AS premium_month,
         coalesce(sum(t.traveller_count) FILTER (WHERE fin.outcome='ACCEPTED_DEMO'),0)::int AS travellers,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first.at - t.created_at) / 60)
           AS median_minutes
        FROM insurer_tasks t LEFT JOIN fin ON fin.task_id=t.id LEFT JOIN first ON first.task_id=t.id
       WHERE t.insurer_tenant_id=$1`,
      [ctx.tenantId, month],
    )
  ).rows[0];
  const c = (
    await db.query(
      `SELECT count(*) FILTER (WHERE decision_status='pending'
           AND request_status IN ('submitted','needs_info','resubmitted'))::int AS open,
         coalesce(sum(approved_amount_minor) FILTER (WHERE decision_status IN
           ('approved','partially_approved')),0)::bigint AS approved,
         coalesce(sum(approved_amount_minor) FILTER (WHERE money_status='paid_synthetic'),0)::bigint
           AS paid
        FROM claims WHERE insurer_tenant_id=$1 AND currency='LAK'`,
      [ctx.tenantId],
    )
  ).rows[0];
  const r = (
    await db.query(
      `SELECT count(*) FILTER (WHERE decision_status='pending' AND request_status='submitted')::int
           AS waiting,
         coalesce(sum(approved_minor) FILTER (WHERE decision_status IN
           ('approved','partially_approved')),0)::bigint AS approved
        FROM refund_requests WHERE insurer_tenant_id=$1 AND currency='LAK'`,
      [ctx.tenantId],
    )
  ).rows[0];
  const premium = Number(b.premium),
    paid = Number(c.paid);
  return {
    binds: {
      total: Number(b.total),
      accepted: Number(b.accepted),
      declined: Number(b.declined),
      waiting: Number(b.waiting),
    },
    premiumMinor: premium,
    premiumMonthMinor: Number(b.premium_month),
    insuredTravellers: Number(b.travellers),
    medianDecisionMinutes: b.median_minutes === null ? null : Math.round(Number(b.median_minutes)),
    claims: { open: Number(c.open), approvedMinor: Number(c.approved), paidMinor: paid },
    refunds: { awaitingDecision: Number(r.waiting), approvedMinor: Number(r.approved) },
    lossRatioPercent: premium > 0 ? Math.round((paid / premium) * 1000) / 10 : null,
    currency: 'LAK',
    computedAt: now.toISOString(),
    synthetic: true,
  };
}
