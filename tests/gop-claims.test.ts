// Hospital-billed claims linked to a guarantee of payment (migration 040, ADR-041/ADR-042).
// Only the hospital of the GOP, only after an approval and an uploaded invoice, at most the
// approved limit, one claim per GOP; the insured person and policy come from the GOP. The
// traveller sees it without billed amounts; the hospital sees status and decision only.
// Travellers and hospitals are made per run; insurers are the seeded synthetic accounts
// (no membership is added to a seeded user). Everything is synthetic.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { createApp } from '../server/app.js';
import { onStartDay } from './fixtureClock.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { vientianeDate } from '../server/support.js';
import {
  decideClaim,
  insurerClaimDetail,
  insurerQueue,
  moveMoney,
  requestInformation,
} from '../server/claims.js';
import { decideGop } from '../server/gop.js';
import type { Context } from '../shared/contracts.js';
import type {
  ClaimDetail,
  ClaimSummary,
  GopClaimView,
  InsurerClaimQueue,
} from '../shared/claims.js';
import type { GopRequest } from '../shared/gop.js';

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const seeded = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const insurerTenantA = seeded(201),
  insurerTenantB = seeded(202);
const ids = {
  travellerTenant: randomUUID(),
  traveller: randomUUID(),
  hospitalTenant: randomUUID(),
  hospital: randomUUID(),
  otherHospitalTenant: randomUUID(),
  otherHospital: randomUUID(),
};
const ruleIds: string[] = [];

type Actor = Awaited<ReturnType<typeof actor>>;
async function actor(userId: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf as string, tenant: body.tenantId as string, userId };
}
const send = (a: Actor, path: string, body: unknown = {}) =>
  a.agent
    .post('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body as object);
const get = (a: Actor, path: string) => a.agent.get('/api/v1' + path);

async function flagOn(flag: string, tenant: string, role: string | null = null) {
  const row = (
    await db.pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,role,enabled) VALUES($1,$2,$3,$4,true) ON CONFLICT DO NOTHING RETURNING id',
      [randomUUID(), flag, tenant, role],
    )
  ).rows[0];
  if (row) ruleIds.push(row.id);
}

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  for (const [tenant, name, kind] of [
    [ids.travellerTenant, 'GOP claim test traveller', 'individual'],
    [ids.hospitalTenant, 'GOP claim test desk A (sample)', 'hospital'],
    [ids.otherHospitalTenant, 'GOP claim test desk B (sample)', 'hospital'],
  ])
    await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
      tenant,
      name,
      kind,
    ]);
  for (const [user, tenant, role, facility] of [
    [ids.traveller, ids.travellerTenant, 'customer', null],
    [ids.hospital, ids.hospitalTenant, 'hospital', seeded(2101)],
    [ids.otherHospital, ids.otherHospitalTenant, 'hospital', seeded(2103)],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'GOP claim test user')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
    if (facility)
      await db.pool.query(
        'INSERT INTO facility_staff(user_id,tenant_id,facility_id) VALUES($1,$2,$3)',
        [user, tenant, facility],
      );
  }
  for (const tenant of [ids.hospitalTenant, ids.otherHospitalTenant]) {
    await flagOn('portal.hospital', tenant);
    await flagOn('gop', tenant);
  }
  await flagOn('claims', ids.otherHospitalTenant);
  await flagOn('claims', ids.travellerTenant);
  await flagOn('gop', ids.travellerTenant);
  // Seeded insurer tenants get no flag rule here: other files test them dark in parallel.
  // Their steps call the same API functions in a runtime-role transaction instead (RLS and
  // triggers apply); the flag gate itself is covered by tests/claims.test.ts and gop.test.ts.
});

const insurerCtx = (userId: string, tenantId: string): Context => ({
  userId,
  tenantId,
  role: 'insurer',
  name: 'Seeded synthetic insurer',
});
const handler = insurerCtx(seeded(8), insurerTenantA),
  reviewer = insurerCtx(seeded(3502), insurerTenantA),
  insurerB = insurerCtx(seeded(9), insurerTenantB);
/** Runs an insurer API function as `ctx`; resolves to its result or the refusal code. */
async function asInsurer<T>(ctx: Context, run: (c: PoolClient, key: string) => Promise<T>) {
  try {
    return await db.tx(ctx, (c) => run(c, db.config.key));
  } catch (error) {
    const response = (error as { getResponse?: () => { code: string } }).getResponse?.();
    if (response) return { refused: response.code, status: (error as any).getStatus() };
    throw error;
  }
}
after(async () => {
  if (ruleIds.length)
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [ruleIds]);
  await app?.close();
});

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** A paid (synthetic) individual trip with Demo Insurer A and its traveller QR token. */
async function paidTrip(owner: Actor) {
  const created = (
    await send(owner, '/cases', {
      kind: 'individual',
      destination: 'Luang Prabang',
      startDate: day(-3),
      endDate: day(5),
      travellers: [
        {
          name: 'Synthetic Billed Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-' + randomUUID().slice(0, 8).toUpperCase(),
        },
      ],
      itinerary: [],
    }).expect(201)
  ).body;
  // Bought on the start day: cover cannot start in the past (H1).
  const c = (
    await onStartDay(app, created.startDate, () =>
      send(owner, `/cases/${created.id}/submit`, {
        expectedVersion: created.version,
        idempotencyKey: randomUUID(),
        attested: true,
      }).expect(201),
    )
  ).body;
  const q = (
    await send(owner, `/cases/${c.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body.quotes[0];
  await send(owner, `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(201);
  const p = (
    await send(owner, `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await send(owner, `/payments/${p.id}/simulate`, { outcome: 'success' }).expect(201);
  await send(owner, `/cases/${c.id}/simulate-bind`, {
    quoteId: q.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(201);
  const token = (await get(owner, `/cases/${c.id}`).expect(200)).body.verification[0]
    .token as string;
  return { caseId: c.id as string, reference: c.reference as string, token };
}

async function submittedGop(h: Actor, token: string) {
  const checkId = (
    await send(h, '/hospital/cover-checks', {
      facilityId: seeded(2101),
      reference: token,
      purpose: 'admission',
    }).expect(201)
  ).body.checkId as string;
  const gop = (
    await send(h, '/hospital/gop', {
      checkId,
      admissionDate: vientianeDate(new Date()),
      urgency: 'planned',
      category: 'acute_illness',
      estimatedCostMinor: 120_000,
      documents: [{ kind: 'admission_note', referenceLabel: 'ADM-SAMPLE-9' }],
      submit: true,
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body as GopRequest;
  return gop;
}

const billable = (h: Actor, id: string) => get(h, `/hospital/gop/${id}/claim`);
const bill = (h: Actor, id: string, body: unknown) => send(h, `/hospital/gop/${id}/claim`, body);

test('migration 040: CHECK ties source to gop_id, FK and one claim per GOP exist', async () => {
  const constraints = (
    await db.pool.query(
      "SELECT conname FROM pg_constraint WHERE conrelid='claims'::regclass AND conname IN ('claims_gop_fk','claims_source_gop_check')",
    )
  ).rows.map((r) => r.conname);
  assert.deepEqual(constraints.sort(), ['claims_gop_fk', 'claims_source_gop_check']);
  const unique = (
    await db.pool.query("SELECT indexdef FROM pg_indexes WHERE indexname='claims_one_per_gop'")
  ).rows[0];
  assert.match(unique.indexdef, /UNIQUE/);
  // The CHECK refuses either half on its own (checked as the table owner, before RLS).
  const row = (source: string, gopId: string | null) =>
    db.pool.query(
      `INSERT INTO claims(id,reference,tenant_id,insurer_tenant_id,insurer_id,traveller_index,
        insured_label,case_reference,claim_type,claim_type_label,required_documents,medical,
        incident_date,incident_place,amount_claimed_minor,currency,payout_bank,payout_last4,
        source,gop_id)
       VALUES($1,'CLM-0000FFFF',$2,$2,'demo-a',0,'S***','SAMPLE-1','medical','Medical','["x"]',
        true,current_date,'Sample',1,'USD','Sample bank','0000',$3,$4)`,
      [randomUUID(), insurerTenantA, source, gopId],
    );
  await assert.rejects(row('hospital_billed', null), /claims_source_gop_check/);
  await assert.rejects(row('traveller', randomUUID()), /check constraint/);
  const def = (
    await db.pool.query(
      "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname='claims_source_gop_check'",
    )
  ).rows[0].def as string;
  assert.match(def, /source = 'hospital_billed'.*gop_id IS NOT NULL/);
});

test('hospital bills its own approved GOP once; field, role and RLS limits hold', async () => {
  const traveller = await actor(ids.traveller),
    hospital = await actor(ids.hospital),
    otherHospital = await actor(ids.otherHospital),
    handlerWeb = await actor(seeded(8));
  const trip = await paidTrip(traveller);
  const gop = await submittedGop(hospital, trip.token);

  // `claims` is still off for this hospital: the route does not exist for it.
  await billable(hospital, gop.id).expect(404);
  await flagOn('claims', ids.hospitalTenant);

  // Not billable before a decision, nor after an approval without the invoice.
  let view = (await billable(hospital, gop.id).expect(200)).body as GopClaimView;
  assert.deepEqual(view, {
    claim: null,
    canBill: false,
    maxAmountMinor: null,
    currency: 'LAK',
    suggestedAmountMinor: null,
    synthetic: true,
  });
  await bill(hospital, gop.id, { amountMinor: 50_000 })
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'GOP_NOT_BILLABLE'));
  await asInsurer(handler, (c, key) =>
    decideGop(
      c,
      handler,
      key,
      gop.id,
      {
        outcome: 'partially_approved',
        approvedLimitMinor: 100_000,
        reason: 'Room upgrade is outside the package',
      },
      new Date(),
    ),
  );
  await bill(hospital, gop.id, { amountMinor: 50_000 })
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'GOP_NOT_BILLABLE'));
  await send(hospital, `/hospital/gop/${gop.id}/invoice`, {
    dischargeDate: vientianeDate(new Date()),
    invoiceAmountMinor: 150_000,
    document: { kind: 'invoice', referenceLabel: 'INV-SAMPLE-9' },
  }).expect(201);

  view = (await billable(hospital, gop.id).expect(200)).body;
  assert.equal(view.canBill, true);
  assert.equal(view.maxAmountMinor, 100_000);
  assert.equal(view.suggestedAmountMinor, 100_000, 'lower of invoice and limit');

  // Another hospital, other roles and invalid input are refused.
  await billable(otherHospital, gop.id).expect(404);
  await bill(otherHospital, gop.id, { amountMinor: 50_000 }).expect(404);
  for (const other of [traveller, handlerWeb]) {
    const res = await bill(other, gop.id, { amountMinor: 50_000 });
    assert.ok([403, 404].includes(res.status), `${res.status} for a ${other.userId} bill`);
  }
  await bill(hospital, gop.id, { amountMinor: 100_001 })
    .expect(422)
    .expect(({ body }) => assert.equal(body.error.code, 'AMOUNT_OVER_LIMIT'));
  // The insured person and policy are never the hospital's input.
  await bill(hospital, gop.id, { amountMinor: 90_000, travellerIndex: 1 })
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, 'VALIDATION_ERROR'));

  view = (await bill(hospital, gop.id, { amountMinor: 90_000 }).expect(201)).body;
  assert.equal(view.canBill, false);
  assert.ok(view.claim);
  assert.equal(view.claim.requestStatus, 'submitted');
  assert.equal(view.claim.decisionStatus, 'pending');
  assert.equal(view.claim.amountClaimed, 90_000);
  const reference = view.claim.reference;
  await bill(hospital, gop.id, { amountMinor: 10_000 })
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'CLAIM_EXISTS'));

  // Traveller: on the claims list, marked hospital-billed, no billed amounts, no actions.
  const mine = (await get(traveller, '/claims').expect(200)).body.items as ClaimSummary[];
  const item = mine.find((c) => c.reference === reference)!;
  assert.ok(item, 'traveller sees the hospital-billed claim');
  assert.equal(item.source, 'hospital_billed');
  assert.equal(item.amountClaimed, null);
  assert.equal(item.gopReference, null);
  assert.equal(item.caseReference, trip.reference);
  let mineDetail = (await get(traveller, `/claims/${item.id}`).expect(200)).body as ClaimDetail;
  assert.equal(mineDetail.claimType, 'medical');
  assert.deepEqual(mineDetail.missingDocuments, []);
  assert.equal(mineDetail.medicalSummary, null);
  assert.equal(mineDetail.approvedAmount, null);
  assert.ok(!JSON.stringify(mineDetail).includes('acute_illness'), 'no GOP category');
  for (const [path, body] of [
    ['withdraw', {}],
    ['appeal', { reason: 'Please look at this claim again.' }],
    ['reply', { message: 'Sample answer' }],
    ['documents', { document: 'Receipts', mediaType: 'image/jpeg', byteSize: 1000 }],
  ] as const)
    await send(traveller, `/claims/${item.id}/${path}`, body)
      .expect(409)
      .expect(({ body: b }) => assert.equal(b.error.code, 'HOSPITAL_BILLED'));

  // Insurer A: in the queue with its source and GOP; medical, so a handler cannot decide.
  const queue = (await asInsurer(handler, (c) =>
    insurerQueue(c, handler, { queue: 'all' }),
  )) as InsurerClaimQueue;
  const queued = queue.items.find((c) => c.reference === reference)!;
  assert.equal(queued.source, 'hospital_billed');
  assert.equal(queued.gopReference, gop.reference);
  assert.equal(queued.amountClaimed, 90_000);
  assert.equal(queued.insuredLabel, 'S***');
  assert.equal(queued.medical, true);
  assert.deepEqual(
    await asInsurer(handler, (c, key) =>
      requestInformation(c, handler, key, item.id, { message: 'Please send the itemised bill.' }),
    ),
    { refused: 'HOSPITAL_BILLED', status: 409 },
  );
  const decision = { outcome: 'approved', reason: 'Covered under the package' };
  assert.deepEqual(
    await asInsurer(handler, (c, key) => decideClaim(c, handler, key, item.id, decision)),
    { refused: 'MEDICAL_REVIEWER_REQUIRED', status: 403 },
  );
  assert.deepEqual(
    await asInsurer(insurerB, (c, key) => insurerClaimDetail(c, insurerB, key, item.id)),
    { refused: 'NOT_FOUND', status: 404 },
  );
  assert.ok(
    !(
      (await asInsurer(insurerB, (c) =>
        insurerQueue(c, insurerB, { queue: 'all' }),
      )) as InsurerClaimQueue
    ).items.some((c) => c.id === item.id),
  );
  const decided = (await asInsurer(reviewer, (c, key) =>
    decideClaim(c, reviewer, key, item.id, decision),
  )) as ClaimDetail;
  assert.equal(decided.decisionStatus, 'approved');
  assert.equal(decided.decisions[0].deciderKind, 'medical_reviewer');
  for (const action of ['queue', 'paid'])
    await asInsurer(handler, (c, key) => moveMoney(c, handler, key, item.id, { action }));

  // Hospital: status and decision only, never the reason, medical text or reviewer.
  view = (await billable(hospital, gop.id).expect(200)).body;
  assert.deepEqual(Object.keys(view.claim!).sort(), [
    'amountClaimed',
    'approvedAmount',
    'createdAt',
    'currency',
    'decisionStatus',
    'moneyStatus',
    'reference',
    'requestStatus',
    'updatedAt',
  ]);
  assert.equal(view.claim!.decisionStatus, 'approved');
  assert.equal(view.claim!.approvedAmount, 90_000);
  assert.equal(view.claim!.moneyStatus, 'paid_synthetic');
  assert.equal(view.claim!.requestStatus, 'closed');
  assert.ok(!JSON.stringify(view).includes('Covered under the package'));

  // Traveller sees the decision and its reason (ADR-041) but still no amounts.
  mineDetail = (await get(traveller, `/claims/${item.id}`).expect(200)).body;
  assert.equal(mineDetail.decisionStatus, 'approved');
  assert.equal(mineDetail.decisions[0].reason, 'Covered under the package');
  assert.equal(mineDetail.decisions[0].approvedAmount, null);
  assert.equal(mineDetail.amountClaimed, null);

  // Runtime role (RLS): the hospital reads no claim row or event, and inserts only the
  // GOP's own values; another hospital and the traveller cannot insert one at all.
  const basis = await db.tx({ userId: ids.hospital, tenantId: hospital.tenant }, async (c) => {
    for (const table of ['claims', 'claim_events', 'claim_decisions'])
      assert.equal(
        (
          await c.query(
            `SELECT 1 FROM ${table} WHERE ${table === 'claims' ? 'id' : 'claim_id'}=$1`,
            [item.id],
          )
        ).rowCount,
        0,
        `hospital reads ${table}`,
      );
    return (
      await c.query(
        "SELECT *,to_char(admission_date,'YYYY-MM-DD') AS admission_day FROM gop_claim_basis($1)",
        [gop.id],
      )
    ).rows[0];
  });
  assert.ok(basis);
  const forged = (
    c: { query: (s: string, v: unknown[]) => Promise<unknown> },
    index: number,
    currency = 'LAK',
  ) =>
    c.query(
      `INSERT INTO claims(id,reference,tenant_id,case_id,owner_id,traveller_index,insured_label,
        insurer_tenant_id,insurer_id,case_reference,claim_type,claim_type_label,required_documents,
        medical,incident_date,incident_place,amount_claimed_minor,currency,payout_bank,
        payout_last4,source,gop_id)
       VALUES($1,'CLM-0000EEEE',$2,$3,$4,$5,'S***',$6,$7,$8,'medical','Medical',
        '["Hospital invoice (guarantee of payment)"]',true,$9,$10,1000,$12,
        'Paid to the hospital (synthetic)','0000','hospital_billed',$11)`,
      [
        randomUUID(),
        basis.case_tenant_id,
        basis.case_id,
        basis.owner_id,
        index,
        basis.insurer_tenant_id,
        basis.insurer_id,
        basis.case_reference,
        basis.admission_day,
        basis.place,
        gop.id,
        currency,
      ],
    );
  await assert.rejects(
    db.tx({ userId: ids.hospital, tenantId: hospital.tenant }, (c) => forged(c, 1)),
    /row-level security/,
  );
  // The claim carries its GOP's currency (kip since ADR-071), never another one.
  await assert.rejects(
    db.tx({ userId: ids.hospital, tenantId: hospital.tenant }, (c) => forged(c, 0, 'USD')),
    /row-level security/,
  );
  await assert.rejects(
    db.tx({ userId: ids.hospital, tenantId: hospital.tenant }, (c) => forged(c, 0)),
    /claims_one_per_gop/,
  );
  for (const [userId, tenantId] of [
    [ids.otherHospital, otherHospital.tenant],
    [ids.traveller, traveller.tenant],
  ])
    await assert.rejects(
      db.tx({ userId, tenantId }, (c) => forged(c, 0)),
      /row-level security/,
    );
  // Another hospital learns nothing through the definer functions.
  await db.tx({ userId: ids.otherHospital, tenantId: otherHospital.tenant }, async (c) => {
    assert.equal((await c.query('SELECT * FROM gop_claim_basis($1)', [gop.id])).rowCount, 0);
    assert.equal((await c.query('SELECT * FROM gop_claim_for_hospital($1)', [gop.id])).rowCount, 0);
  });
  // The traveller cannot reopen it at the database either.
  await assert.rejects(
    db.tx({ userId: ids.traveller, tenantId: traveller.tenant }, (c) =>
      c.query("UPDATE claims SET request_status='withdrawn' WHERE id=$1", [item.id]),
    ),
  );
});
