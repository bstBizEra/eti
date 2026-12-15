import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { useFixtureClock } from './fixtureClock.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import type { ClaimDetail, ClaimOptions, InsurerClaimQueue } from '../shared/claims.js';
import { dataUrlBytes, fitWithin, maskName, missingDocuments } from '../shared/claims.js';
import { syntheticRuleDefaults } from '../shared/rules.js';

// Claims (ADR-041, migration 035): behind `claims`; travellers read only their own claims;
// insurer members of the claim's insurer read submitted claims, and only medical reviewers
// read medical detail; every other role reads nothing. Negatives run at the API and at the
// runtime database role. Everything is synthetic: no payout rail, no signed terms.

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const traveller = 1,
  otherTraveller = 6,
  agency = 2,
  gov = 13,
  border = 14,
  handler = 8, // Demo Insurer A member without the medical capability
  insurerB = 9,
  reviewer = 3502,
  secondReviewer = 3503,
  admin = 2901,
  hospital = 3211;
const insurerA = user(201);
const tenants = [101, 102, 106, 201, 202, 301, 302, 2900, 3210].map(user);
const ruleIds: string[] = [];
const medicalText = 'Synthetic sprained ankle treated at a clinic, sample text';

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  useFixtureClock(app);
  db = app.get(Database);
});
after(async () => {
  if (ruleIds.length)
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [ruleIds]);
  await app?.close();
});
async function flagOn(tenantId: string, flag = 'claims') {
  const id = randomUUID();
  ruleIds.push(id);
  await db.pool.query(
    'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING',
    [id, flag, tenantId],
  );
}
async function actor(n: number) {
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: user(n) })
    .expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return {
    agent,
    csrf: body.csrf as string,
    tenant: body.tenantId as string,
    userId: body.userId as string,
    flags: body.flags as Record<string, boolean>,
  };
}
type Actor = Awaited<ReturnType<typeof actor>>;
const post = (a: Actor, path: string, body: unknown = {}) =>
  a.agent
    .post('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);
const get = (a: Actor, path: string) => a.agent.get('/api/v1' + path);

/** A runtime-role query as `a` (RLS applies), rolled back. */
async function asActor(a: Actor, sql: string, params: unknown[] = []) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE etravel_runtime');
    await client.query(
      "SELECT set_config('app.user_id',$1,true),set_config('app.tenant_id',$2,true)",
      [a.userId, a.tenant],
    );
    return (await client.query(sql, params)).rows;
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

const iso = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** A submitted individual trip of `a` paid (synthetic) with `insurerId`; returns the case. */
async function paidTrip(a: Actor, insurerId = 'demo-a', pay = true) {
  const created = (
    await post(a, '/cases', {
      kind: 'individual',
      destination: 'Luang Prabang',
      startDate: iso(-3),
      endDate: iso(3),
      travellers: [
        {
          name: 'Synthetic Claim Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-' + randomUUID().slice(0, 8).toUpperCase(),
        },
      ],
      itinerary: [],
    }).expect(201)
  ).body;
  const c = (
    await post(a, `/cases/${created.id}/submit`, {
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body;
  const q = (
    await post(a, `/cases/${c.id}/quotes`, { productId: 'gold-demo', insurerId }).expect(201)
  ).body.quotes[0];
  await post(a, `/quotes/${q.id}/accept`, { termsVersion: q.termsVersion, accepted: true }).expect(
    201,
  );
  const p = (
    await post(a, `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  if (pay) await post(a, `/payments/${p.id}/simulate`, { outcome: 'success' }).expect(201);
  return c as { id: string; reference: string };
}

const claimBody = (caseId: string, extra: Record<string, unknown> = {}) => ({
  caseId,
  travellerIndex: 0,
  claimType: 'medical',
  incidentDate: iso(-1),
  incidentPlace: 'Luang Prabang',
  amountClaimed: 2_500_000,
  payoutBank: 'Sample Bank (synthetic)',
  payoutLast4: '4321',
  medicalSummary: medicalText,
  ...extra,
});

async function withDocuments(a: Actor, claim: ClaimDetail, skip = 0) {
  let current = claim;
  for (const document of claim.requiredDocuments.slice(skip))
    current = (
      await post(a, `/claims/${claim.id}/documents`, {
        document,
        mediaType: 'image/jpeg',
        byteSize: 180_000,
      }).expect(201)
    ).body;
  return current;
}

test('pure helpers: photo fit, data URL size, masking and missing documents', () => {
  assert.deepEqual(fitWithin(4000, 3000), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(1200, 3200), { width: 600, height: 1600 });
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 }, 'never enlarged');
  assert.deepEqual(fitWithin(0, 600), { width: 0, height: 0 });
  assert.equal(dataUrlBytes('data:image/jpeg;base64,AAAA'), 3);
  assert.equal(dataUrlBytes('data:image/jpeg;base64,AAA='), 2);
  assert.equal(dataUrlBytes('nonsense'), 0);
  assert.equal(maskName(' synthetic person'), 'S***');
  assert.deepEqual(missingDocuments(['A', 'B', 'C'], ['B']), ['A', 'C']);
});

test('ADR-041: claims ship dark; every claims route answers 404 while off', async () => {
  const t = await actor(traveller);
  assert.equal(t.flags.claims, false);
  await get(t, '/claims').expect(404);
  await get(t, '/claims/options').expect(404);
  await post(t, '/claims', {}).expect(404);
  const i = await actor(handler);
  await get(i, '/insurer/claims').expect(404);
  // The migration adds the flag off and the medical capability only for seeded reviewers.
  const flag = await db.pool.query("SELECT default_enabled FROM feature_flags WHERE key='claims'");
  assert.equal(flag.rows[0].default_enabled, false);
  for (const tenant of tenants) await flagOn(tenant);
});

test('ADR-041: full claim journey with field, role, tenant and transition negatives', async () => {
  const a = await actor(traveller),
    b = await actor(otherTraveller),
    h = await actor(handler),
    r1 = await actor(reviewer),
    r2 = await actor(secondReviewer),
    other = await actor(insurerB);
  const trip = await paidTrip(a);

  // Options: the paid trip, its travellers and the claim types in force (synthetic default).
  const options = (await get(a, '/claims/options').expect(200)).body as ClaimOptions;
  const policy = options.policies.find((p) => p.caseId === trip.id)!;
  assert.ok(policy);
  assert.equal(policy.travellers[0].name, 'Synthetic Claim Traveller');
  assert.equal(options.claimTypes.source, 'synthetic_default');
  assert.equal(options.synthetic, true);
  assert.ok(!JSON.stringify(options).includes('TEST-'), 'no document numbers');
  assert.ok(
    !(await get(b, '/claims/options').expect(200)).body.policies.some(
      (p: { caseId: string }) => p.caseId === trip.id,
    ),
  );

  // Other travellers cannot file on this trip; unknown types and dates are refused.
  await post(b, '/claims', claimBody(trip.id)).expect(404);
  await post(a, '/claims', claimBody(trip.id, { claimType: 'unknown_type' })).expect(422);
  await post(a, '/claims', claimBody(trip.id, { incidentDate: iso(-30) })).expect(422);
  // Test finding 10 (15 Dec 2026): inside the trip but after today.
  await post(a, '/claims', claimBody(trip.id, { incidentDate: iso(2) }))
    .expect(422)
    .expect(({ body }) => assert.equal(body.error.code, 'INCIDENT_IN_FUTURE'));
  await post(a, '/claims', claimBody(trip.id, { incidentPlace: 'Passport P1234567' })).expect(422);
  await post(a, '/claims', claimBody(trip.id, { payoutLast4: '12345678' })).expect(400);

  let claim = (await post(a, '/claims', claimBody(trip.id)).expect(201)).body as ClaimDetail;
  assert.match(claim.reference, /^CLM-[0-9A-F]{8}$/);
  assert.equal(claim.requestStatus, 'draft');
  assert.equal(claim.decisionStatus, 'pending');
  assert.equal(claim.moneyStatus, 'not_started');
  assert.equal(claim.medicalSummary, medicalText);
  assert.equal(claim.payoutLast4, '4321');
  assert.deepEqual(
    claim.requiredDocuments,
    syntheticRuleDefaults.claim_types.types.find((t) => t.code === 'medical')!.requiredDocuments,
  );
  assert.equal(claim.claimTypesVersionId, null);

  // The insurer does not see a draft.
  await get(h, `/insurer/claims/${claim.id}`).expect(404);

  // Required documents are enforced on submit, by the API and by the database trigger.
  claim = await withDocuments(a, claim, 1);
  const missing = await post(a, `/claims/${claim.id}/submit`).expect(422);
  assert.equal(missing.body.error.code, 'DOCUMENTS_MISSING');
  await assert.rejects(
    asActor(a, "UPDATE claims SET request_status='submitted' WHERE id=$1", [claim.id]),
    /Required claim documents are missing/,
  );
  await post(a, `/claims/${claim.id}/documents`, {
    document: 'Not a listed document',
    mediaType: 'image/jpeg',
    byteSize: 10,
  }).expect(422);
  claim = (
    await post(a, `/claims/${claim.id}/documents`, {
      document: claim.requiredDocuments[0],
      mediaType: 'application/pdf',
      byteSize: 52_000,
    }).expect(201)
  ).body;
  assert.deepEqual(claim.missingDocuments, []);
  claim = (await post(a, `/claims/${claim.id}/submit`).expect(201)).body;
  assert.equal(claim.requestStatus, 'submitted');
  await post(a, `/claims/${claim.id}/submit`).expect(409);

  // Traveller only own; other roles and tenants read nothing.
  await get(b, `/claims/${claim.id}`).expect(404);
  assert.ok(
    !(await get(b, '/claims').expect(200)).body.items.some(
      (c: { id: string }) => c.id === claim.id,
    ),
  );
  await get(a, '/insurer/claims').expect(403);
  for (const n of [agency, gov, border, admin, hospital]) {
    const x = await actor(n);
    assert.equal(x.flags.claims, true, `flag on for ${n}`);
    await get(x, '/claims').expect(403);
    await get(x, `/claims/${claim.id}`).expect(403);
    await get(x, '/insurer/claims').expect(403);
    await get(x, `/insurer/claims/${claim.id}`).expect(403);
    for (const table of ['claims', 'claim_medical', 'claim_documents', 'claim_events'])
      assert.equal((await asActor(x, `SELECT 1 FROM ${table}`)).length, 0, `${n} ${table}`);
  }
  await get(h, '/claims').expect(403);
  await get(other, `/insurer/claims/${claim.id}`).expect(404);
  assert.ok(
    !(await get(other, '/insurer/claims?queue=all').expect(200)).body.items.some(
      (c: { id: string }) => c.id === claim.id,
    ),
  );
  assert.equal((await asActor(other, 'SELECT 1 FROM claims WHERE id=$1', [claim.id])).length, 0);

  // Claims handler: no medical fields, at the API and at the database.
  const queue = (await get(h, '/insurer/claims').expect(200)).body as InsurerClaimQueue;
  assert.equal(queue.viewer.medicalReviewer, false);
  assert.ok(queue.items.some((c) => c.id === claim.id));
  const forHandler = (await get(h, `/insurer/claims/${claim.id}`).expect(200)).body as ClaimDetail;
  assert.equal(forHandler.medicalSummary, null);
  assert.equal(forHandler.medicalHidden, true);
  assert.equal(forHandler.insuredLabel, 'S***');
  assert.equal(forHandler.caseId, null);
  assert.ok(!JSON.stringify(forHandler).includes('sprained'));
  assert.ok(!JSON.stringify(forHandler).includes('Synthetic Claim Traveller'));
  assert.equal((await asActor(h, 'SELECT 1 FROM claim_medical')).length, 0);
  const handlerDecides = await post(h, `/insurer/claims/${claim.id}/decision`, {
    outcome: 'approved',
    reason: 'Documents complete',
  }).expect(403);
  assert.equal(handlerDecides.body.error.code, 'MEDICAL_REVIEWER_REQUIRED');

  // Money before approval is refused (API, trigger and CHECK).
  const early = await post(h, `/insurer/claims/${claim.id}/payout`, { action: 'queue' }).expect(
    409,
  );
  assert.equal(early.body.error.code, 'NOT_APPROVED');
  await assert.rejects(
    asActor(h, "UPDATE claims SET money_status='payout_queued_synthetic' WHERE id=$1", [claim.id]),
  );

  // Medical reviewer reads the medical summary; needs-info loop with the traveller.
  const forReviewer = (await get(r1, `/insurer/claims/${claim.id}`).expect(200)).body;
  assert.equal(forReviewer.medicalSummary, medicalText);
  assert.equal((await get(r1, '/insurer/claims').expect(200)).body.viewer.medicalReviewer, true);
  await post(r1, `/insurer/claims/${claim.id}/needs-info`, {
    message: 'Passport number please',
  }).expect(422);
  await post(r1, `/insurer/claims/${claim.id}/needs-info`, {
    message: 'Please send a clearer copy of the invoice',
  }).expect(201);
  claim = (await get(a, `/claims/${claim.id}`).expect(200)).body;
  assert.equal(claim.requestStatus, 'needs_info');
  assert.equal(claim.messages[0].body, 'Please send a clearer copy of the invoice');
  await post(r1, `/insurer/claims/${claim.id}/decision`, {
    outcome: 'declined',
    reason: 'Waiting on the invoice',
  }).expect(409);
  await post(a, `/claims/${claim.id}/reply`, { message: 'My fever was high' }).expect(422);
  claim = (
    await post(a, `/claims/${claim.id}/reply`, {
      message: 'A clearer copy is attached now',
    }).expect(201)
  ).body;
  assert.equal(claim.requestStatus, 'resubmitted');

  // First decision: declined by reviewer 1; the request closes; money stays put.
  claim = (
    await post(r1, `/insurer/claims/${claim.id}/decision`, {
      outcome: 'declined',
      reason: 'The invoice is outside the trip dates',
    }).expect(201)
  ).body;
  assert.equal(claim.decisionStatus, 'declined');
  assert.equal(claim.requestStatus, 'closed');
  assert.equal(claim.decisions[0].deciderKind, 'medical_reviewer');
  await post(r1, `/insurer/claims/${claim.id}/payout`, { action: 'queue' }).expect(409);

  // Appeal: once per decision; reopens review; a different reviewer must decide it.
  await post(b, `/claims/${claim.id}/appeal`, { reason: 'Please look at it again' }).expect(404);
  claim = (
    await post(a, `/claims/${claim.id}/appeal`, {
      reason: 'The invoice date matches my trip, please check again',
    }).expect(201)
  ).body;
  assert.equal(claim.decisionStatus, 'pending');
  assert.equal(claim.requestStatus, 'resubmitted');
  assert.equal(claim.appealOpen, true);
  await post(a, `/claims/${claim.id}/appeal`, { reason: 'Second appeal on the same' }).expect(409);
  const appeals = (await get(r2, '/insurer/claims?queue=appeals').expect(200)).body;
  assert.ok(appeals.items.some((c: { id: string }) => c.id === claim.id));
  const same = await post(r1, `/insurer/claims/${claim.id}/decision`, {
    outcome: 'approved',
    reason: 'Accepted on appeal',
  }).expect(403);
  assert.equal(same.body.error.code, 'DIFFERENT_REVIEWER_REQUIRED');
  await assert.rejects(
    asActor(
      r1,
      "INSERT INTO claim_decisions(id,claim_id,insurer_tenant_id,round,outcome,approved_amount_minor,reason,decider_kind,decided_by) VALUES($1,$2,$3,2,'approved',2500000,'Same reviewer','medical_reviewer',$4)",
      [randomUUID(), claim.id, insurerA, user(reviewer)],
    ),
    /different reviewer/,
  );
  await post(r2, `/insurer/claims/${claim.id}/decision`, {
    outcome: 'partially_approved',
    approvedAmount: 2_500_000,
    reason: 'Part of the costs are covered',
  }).expect(422);
  claim = (
    await post(r2, `/insurer/claims/${claim.id}/decision`, {
      outcome: 'partially_approved',
      approvedAmount: 1_500_000,
      reason: 'Part of the costs are covered',
    }).expect(201)
  ).body;
  assert.equal(claim.decisionStatus, 'partially_approved');
  assert.equal(claim.approvedAmount, 1_500_000);
  assert.equal(
    (
      await post(a, `/claims/${claim.id}/appeal`, { reason: 'Appeal the appeal please' }).expect(
        409,
      )
    ).body.error.code,
    'APPEAL_USED',
  );

  // Synthetic money track, by the claims handler, after the approval.
  await post(h, `/insurer/claims/${claim.id}/payout`, { action: 'paid' }).expect(409);
  await post(h, `/insurer/claims/${claim.id}/payout`, { action: 'queue' }).expect(201);
  await post(h, `/insurer/claims/${claim.id}/payout`, { action: 'failed' }).expect(201);
  await post(h, `/insurer/claims/${claim.id}/payout`, { action: 'queue' }).expect(201);
  claim = (await post(h, `/insurer/claims/${claim.id}/payout`, { action: 'paid' }).expect(201))
    .body;
  assert.equal(claim.moneyStatus, 'paid_synthetic');
  assert.equal(claim.requestStatus, 'closed');
  await post(a, `/claims/${claim.id}/withdraw`).expect(409);

  // The timeline holds the three tracks and the appeal, with no text or amounts.
  claim = (await get(a, `/claims/${claim.id}`).expect(200)).body;
  const tracks = claim.events.map((e) => `${e.track}:${e.status}`);
  for (const expected of [
    'request:draft',
    'document:added',
    'request:submitted',
    'request:needs_info',
    'request:resubmitted',
    'decision:declined',
    'request:closed',
    'appeal:filed',
    'decision:pending',
    'decision:partially_approved',
    'money:payout_queued_synthetic',
    'money:failed_synthetic',
    'money:paid_synthetic',
  ])
    assert.ok(tracks.includes(expected), expected);
  const stored = await db.pool.query(
    'SELECT row_to_json(e)::text AS t FROM claim_events e WHERE claim_id=$1',
    [claim.id],
  );
  // Strip ids and timestamps first: a random UUID or time can contain the digits 4321.
  for (const r of stored.rows) {
    const text = r.t
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
      .replace(/\d{4}-\d{2}-\d{2}T[\d:.+-]+/g, '<time>');
    assert.ok(!/sprain|invoice|4321/i.test(text), text);
  }
  // Medical text and messages are sealed at rest.
  const sealed = await db.pool.query(
    "SELECT (SELECT summary_cipher FROM claim_medical WHERE claim_id=$1) || string_agg(body_cipher,'') AS t FROM claim_messages WHERE claim_id=$1",
    [claim.id],
  );
  assert.ok(!/sprain|invoice/i.test(sealed.rows[0].t));

  // ADR-094: the insurer's members hear of the new claim; the traveller hears each request
  // for information, each decision and the payout, in their own tenant. Only the reference.
  const notes = (
    await db.pool.query(
      "SELECT user_id,tenant_id,case_id,kind,params FROM notifications WHERE params->>'reference'=$1 ORDER BY kind",
      [claim.reference],
    )
  ).rows;
  const of = (kind: string) => notes.filter((n) => n.kind === kind);
  assert.ok(of('claim.submitted').some((n) => n.user_id === user(handler)));
  assert.ok(of('claim.submitted').every((n) => n.tenant_id === insurerA && n.case_id === null));
  for (const [kind, count] of [
    ['claim.info.requested', 1],
    ['claim.decided', 2],
    ['claim.paid', 1],
  ] as const) {
    assert.equal(of(kind).length, count, kind);
    assert.ok(of(kind).every((n) => n.user_id === user(traveller) && n.case_id === trip.id));
  }
  assert.ok(!notes.some((n) => n.user_id === user(otherTraveller) || n.user_id === user(insurerB)));
  assert.ok(notes.every((n) => Object.keys(n.params).join() === 'reference'));
  // Another insurer cannot write the traveller's inbox by naming the claim.
  const forged = await asActor(other, "SELECT notify_event('claim.decided',$1) AS n", [claim.id]);
  assert.equal(forged[0].n, 0);
});

test('ADR-041: a non-medical claim is decided by a claims handler; withdraw and drafts', async () => {
  const a = await actor(traveller),
    h = await actor(handler);
  const trip = await paidTrip(a);
  // Medical detail is refused on a non-medical type.
  await post(a, '/claims', claimBody(trip.id, { claimType: 'trip_delay' })).expect(422);
  const body = claimBody(trip.id, { claimType: 'trip_delay', amountClaimed: 300_000 });
  delete (body as Record<string, unknown>).medicalSummary;
  let claim = (await post(a, '/claims', body).expect(201)).body as ClaimDetail;
  assert.equal(claim.medical, false);
  await post(a, `/claims/${claim.id}/withdraw`).expect(409); // a draft is not withdrawn
  claim = await withDocuments(a, claim);
  claim = (await post(a, `/claims/${claim.id}/submit`).expect(201)).body;
  assert.equal((await get(h, `/insurer/claims/${claim.id}`).expect(200)).body.medicalHidden, false);
  claim = (
    await post(h, `/insurer/claims/${claim.id}/decision`, {
      outcome: 'approved',
      reason: 'Carrier letter confirms the delay',
    }).expect(201)
  ).body;
  assert.equal(claim.decisions[0].deciderKind, 'claims_handler');
  assert.equal(claim.approvedAmount, 300_000);
  // An approved claim is not appealable.
  await post(a, `/claims/${claim.id}/appeal`, { reason: 'Appeal an approval please' }).expect(409);

  const second = (await post(a, '/claims', body).expect(201)).body as ClaimDetail;
  await withDocuments(a, second);
  await post(a, `/claims/${second.id}/submit`).expect(201);
  const withdrawn = (await post(a, `/claims/${second.id}/withdraw`).expect(201)).body;
  assert.equal(withdrawn.requestStatus, 'withdrawn');
  await post(h, `/insurer/claims/${second.id}/decision`, {
    outcome: 'approved',
    reason: 'Too late for this one',
  }).expect(409);

  // An unpaid trip offers nothing to claim against.
  const unpaid = await paidTrip(a, 'demo-a', false);
  await post(a, '/claims', claimBody(unpaid.id)).expect(404);
  // Runtime role: a traveller cannot insert a claim on an unpaid trip either.
  await assert.rejects(
    asActor(
      a,
      `INSERT INTO claims(id,reference,tenant_id,case_id,owner_id,traveller_index,insured_label,
        insurer_tenant_id,insurer_id,case_reference,claim_type,claim_type_label,required_documents,
        medical,incident_date,incident_place,amount_claimed_minor,currency,payout_bank,payout_last4)
       VALUES($1,'CLM-0000ABCD',$2,$3,$2::uuid,0,'S***',$4,'demo-a',$5,'baggage','Baggage','["Claim form"]',
        false,current_date,'Pakse',100,'LAK','Sample Bank','1111')`.replace('$2::uuid', '$6'),
      [randomUUID(), a.tenant, unpaid.id, insurerA, unpaid.reference, a.userId],
    ),
    /row-level security/,
  );
});

test('ADR-041: an upload reference is refused while the ADR-023 boundary is off', async () => {
  const a = await actor(traveller);
  const trip = await paidTrip(a);
  const body = claimBody(trip.id, { claimType: 'baggage' });
  delete (body as Record<string, unknown>).medicalSummary;
  const claim = (await post(a, '/claims', body).expect(201)).body as ClaimDetail;
  // Off: references are refused and the options say metadata only.
  assert.equal((await get(a, '/claims/options').expect(200)).body.uploads, false);
  await post(a, `/claims/${claim.id}/documents`, {
    document: claim.requiredDocuments[0],
    uploadId: randomUUID(),
  }).expect(422);
  // Uploads on (real ADR-023 objects) are exercised in tests/browser/claims.spec.ts, so this
  // file never adds upload rows that the shared-database uploads test counts.
});
