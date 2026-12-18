import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { estimateFor } from '../server/refunds.js';
import type { Application, CaseDetail, InsurerWorkspace, WalletCard } from '../shared/contracts.js';
import type { RefundCaseView, RefundItem, RefundList } from '../shared/refunds.js';
import { syntheticRuleDefaults, type RefundTable } from '../shared/rules.js';

// Refund and cancel (ADR-040, migration 034). Travellers, agencies and their users are made
// per run; insurers, operations staff and officers are the seeded synthetic accounts. Every
// estimate, decision and money state is synthetic: no payment provider is ever called.
let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const flag = 'refund.cancel';
const seeded = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const insurerTenantA = seeded(201);
const ids = {
  traveller: randomUUID(),
  otherTraveller: randomUUID(),
  agency: randomUUID(),
  otherAgency: randomUUID(),
  darkAgency: randomUUID(),
  customer: randomUUID(),
  otherCustomer: randomUUID(),
  submitter: randomUUID(),
  preparer: randomUUID(),
  otherSubmitter: randomUUID(),
  darkSubmitter: randomUUID(),
};
const ruleIds: string[] = [];
type Actor = {
  agent: ReturnType<typeof request.agent>;
  csrf: string;
  tenant: string;
  userId: string;
};
let customer: Actor, otherCustomer: Actor, submitter: Actor, preparer: Actor;
let otherSubmitter: Actor, darkSubmitter: Actor, insurerA: Actor, insurerB: Actor;
let staff: Actor, finance: Actor, admin: Actor, tourism: Actor, security: Actor;
let hospital: Actor, border: Actor, province: Actor;

async function signIn(userId: string): Promise<Actor> {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId, userId: body.userId };
}
const call = (a: Actor, method: 'get' | 'post', path: string, body?: unknown) => {
  const r = a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .set('X-Tenant-ID', a.tenant);
  return body === undefined ? r : r.send(body as object);
};
async function flagOn(key: string, tenant: string) {
  const id = randomUUID();
  const row = (
    await db.pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING RETURNING id',
      [id, key, tenant],
    )
  ).rows[0];
  if (row) ruleIds.push(row.id);
}
const runtime = <T>(a: Actor, run: Parameters<Database['tx']>[1]) =>
  db.tx({ userId: a.userId, tenantId: a.tenant }, run) as Promise<T>;

// Sixty days ahead, so the cancellation band (not after-start) applies whenever this runs.
const start = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const person = (n: number) => ({
  name: `Specimen Refund Traveller ${n}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-RFD-${n}-${randomUUID().slice(0, 6)}`,
});
const individual = (): Application => ({
  kind: 'individual',
  destination: 'Luang Prabang',
  startDate: start,
  endDate: start,
  travellers: [person(1), person(2)],
  itinerary: [],
});
const group = (count = 3): Application => ({
  kind: 'group',
  destination: 'Luang Prabang',
  startDate: start,
  endDate: start,
  travellers: Array.from({ length: count }, (_, i) => person(i + 10)),
  itinerary: [
    {
      date: start,
      route: 'Vientiane to Luang Prabang',
      meals: 'Lunch',
      stay: 'Guesthouse',
      shopping: 'None',
    },
  ],
  companyLicence: { number: 'TEST-COMPANY', expiresOn: '2028-01-01' },
  guideLicence: { number: 'TEST-GUIDE', expiresOn: '2028-01-01' },
});
const tourPayload = (c: { payload: Application }): Application => ({
  ...c.payload,
  entryPoint: 'Wattay airport',
  exitPoint: 'Friendship Bridge',
  vehicleLicence: undefined,
  vehicles: [
    {
      number: 'TEST-CAR',
      expiresOn: '2028-01-01',
      capacity: 20,
      travellerIds: c.payload.travellers.map((row) => row.membershipId!),
    },
  ],
});
async function submitInsurance(a: Actor, c: { id: string; version: number }) {
  return (
    await call(a, 'post', `/cases/${c.id}/submit`, {
      expectedVersion: c.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body as CaseDetail;
}
async function pay(a: Actor, caseId: string) {
  const quote = (
    await call(a, 'post', `/cases/${caseId}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body.quotes[0];
  await call(a, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await call(a, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await call(a, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(201);
  return quote as { id: string; amountMinor: number };
}
async function paidCase(a: Actor, payload: Application) {
  const created = (await call(a, 'post', '/cases', payload).expect(201)).body as CaseDetail;
  const submitted = await submitInsurance(a, created);
  const quote = await pay(a, created.id);
  return { ...submitted, quote };
}
const view = async (a: Actor, caseId: string) =>
  (await call(a, 'get', `/refunds/cases/${caseId}`).expect(200)).body as RefundCaseView;
const estimate = (a: Actor, caseId: string, body: Record<string, unknown> = {}) =>
  call(a, 'post', `/refunds/cases/${caseId}`, {
    scope: 'trip',
    reason: 'traveller_cancel',
    idempotencyKey: randomUUID(),
    ...body,
  });
async function submitted(a: Actor, caseId: string, body: Record<string, unknown> = {}) {
  const draft = (await estimate(a, caseId, body).expect(201)).body as RefundItem;
  return (await call(a, 'post', `/refunds/${draft.id}/submit`).expect(201)).body as RefundItem;
}
const insurerQueue = async (a: Actor) =>
  ((await call(a, 'get', '/insurer/refunds').expect(200)).body as RefundList).items;
const decide = (a: Actor, id: string, body: Record<string, unknown>) =>
  call(a, 'post', `/insurer/refunds/${id}/decision`, body);
const money = (a: Actor, id: string, action: string) =>
  call(a, 'post', `/admin/refunds/${id}/money`, { action });

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  for (const [id, name, kind] of [
    [ids.traveller, 'Refund test traveller', 'individual'],
    [ids.otherTraveller, 'Refund test other traveller', 'individual'],
    [ids.agency, 'Refund test agency', 'operator'],
    [ids.otherAgency, 'Refund test other agency', 'operator'],
    [ids.darkAgency, 'Refund test dark agency', 'operator'],
  ])
    await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
      id,
      name,
      kind,
    ]);
  for (const [user, tenant, role] of [
    [ids.customer, ids.traveller, 'customer'],
    [ids.otherCustomer, ids.otherTraveller, 'customer'],
    [ids.submitter, ids.agency, 'submitter'],
    [ids.preparer, ids.agency, 'preparer'],
    [ids.otherSubmitter, ids.otherAgency, 'submitter'],
    [ids.darkSubmitter, ids.darkAgency, 'submitter'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Refund test user')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
  }
  [customer, otherCustomer, submitter, preparer, otherSubmitter, darkSubmitter] = await Promise.all(
    [
      ids.customer,
      ids.otherCustomer,
      ids.submitter,
      ids.preparer,
      ids.otherSubmitter,
      ids.darkSubmitter,
    ].map(signIn),
  );
  [insurerA, insurerB, staff, finance, admin, tourism, security, hospital, border, province] =
    await Promise.all([8, 9, 2902, 2904, 2901, 3, 4, 3201, 14, 13].map((n) => signIn(seeded(n))));
  // On for everyone in this file except the dark agency; officers get it too, so their
  // refusal below is the role check (403), not the rollout switch (404).
  for (const a of [
    customer,
    otherCustomer,
    submitter,
    otherSubmitter,
    insurerA,
    insurerB,
    staff,
    tourism,
    security,
    hospital,
    border,
    province,
  ])
    await flagOn(flag, a.tenant);
  await flagOn('insurer.workspace', insurerTenantA);
});
after(async () => {
  if (db) await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [ruleIds]);
  await app?.close();
});

test('ADR-040: refund.cancel ships dark; every refund route answers 404 while off', async () => {
  const me = (await call(darkSubmitter, 'get', '/me').expect(200)).body;
  assert.equal(me.flags[flag], false);
  const paid = await paidCase(darkSubmitter, group());
  await call(darkSubmitter, 'get', `/refunds/cases/${paid.id}`).expect(404);
  await estimate(darkSubmitter, paid.id).expect(404);
  await call(darkSubmitter, 'post', `/refunds/${randomUUID()}/submit`).expect(404);
  await call(darkSubmitter, 'post', `/refunds/${randomUUID()}/withdraw`).expect(404);
  await call(darkSubmitter, 'get', '/insurer/refunds').expect(404);
  await call(darkSubmitter, 'get', '/admin/refunds').expect(404);
});

test('traveller: estimate before confirm records the rule version, then three separate tracks', async () => {
  const paid = await paidCase(customer, individual());
  const before = await view(customer, paid.id);
  assert.equal(before.blocked, null);
  assert.equal(before.policy?.travellers.length, 2);
  assert.equal(before.synthetic, true);
  const draft = (await estimate(customer, paid.id).expect(201)).body as RefundItem;
  assert.deepEqual(
    [draft.request, draft.decision, draft.money],
    ['draft', 'pending', 'not_started'],
  );
  assert.equal(draft.openedVia, 'traveller');
  // The estimate matches the refund table of the rule version it records.
  const table: RefundTable = draft.ruleVersionId
    ? (await db.pool.query('SELECT body FROM rule_set_versions WHERE id=$1', [draft.ruleVersionId]))
        .rows[0].body
    : syntheticRuleDefaults.refund_table;
  assert.equal(draft.ruleSource, draft.ruleVersionId ? 'approved' : 'synthetic_default');
  assert.deepEqual(draft.estimate.table, table);
  const expected = estimateFor(table, {
    premium: paid.quote.amountMinor,
    travelStart: start,
    cancelledOn: draft.estimate.cancelledOn,
    reason: 'traveller_cancel',
    travellers: 2,
    selected: 2,
  });
  assert.deepEqual(draft.estimate, expected);
  assert.equal(draft.estimateMinor, expected.amount);
  assert.equal(draft.estimatePercent, expected.percent);
  // The insurer does not see a draft; one open request per trip.
  assert.ok(!(await insurerQueue(insurerA)).some((i) => i.id === draft.id));
  await estimate(customer, paid.id).expect(409);
  const sent = (await call(customer, 'post', `/refunds/${draft.id}/submit`).expect(201))
    .body as RefundItem;
  assert.equal(sent.request, 'submitted');
  // Repeating the confirm is a no-op.
  await call(customer, 'post', `/refunds/${draft.id}/submit`).expect(201);
  const queued = (await insurerQueue(insurerA)).find((i) => i.id === draft.id)!;
  assert.ok(queued, 'insurer A sees the submitted request');
  assert.equal(queued.selectedPeople, null, 'insurer never receives membership ids');
  // Money cannot move before an insurer approval.
  await money(finance, draft.id, 'queue').expect(409);
  const approved = (await decide(insurerA, draft.id, { outcome: 'approve' }).expect(201))
    .body as RefundItem;
  assert.equal(approved.decision, 'approved');
  assert.equal(approved.approvedMinor, draft.estimateMinor);
  assert.equal(approved.request, 'submitted');
  await decide(insurerA, draft.id, { outcome: 'decline', reason: 'Changed mind later' }).expect(
    409,
  );
  // Now the simulator may run: queued, then refunded (synthetic) closes the request.
  if (approved.approvedMinor! > 0) {
    await money(finance, draft.id, 'succeed').expect(409);
    const q = (await money(finance, draft.id, 'queue').expect(201)).body as RefundItem;
    assert.equal(q.money, 'refund_queued_synthetic');
    assert.match(q.moneyReference!, /^SIM-RFD-[0-9A-F]{8}$/);
    const done = (await money(staff, draft.id, 'succeed').expect(201)).body as RefundItem;
    assert.deepEqual(
      [done.request, done.decision, done.money],
      ['closed', 'approved', 'refunded_synthetic'],
    );
    const list = ((await call(admin, 'get', '/admin/refunds').expect(200)).body as RefundList)
      .items;
    assert.equal(list.find((i) => i.id === draft.id)?.money, 'refunded_synthetic');
    // A refunded trip cannot be refunded again (retest R5: one trip refunded twice).
    assert.equal((await view(customer, paid.id)).blocked, 'REFUNDED');
    const again = await estimate(customer, paid.id).expect(409);
    assert.equal(again.body.error.code, 'ALREADY_REFUNDED');
  }
  const events = (
    await db.pool.query(
      'SELECT track,to_status FROM refund_events WHERE refund_id=$1 ORDER BY id',
      [draft.id],
    )
  ).rows.map((r) => `${r.track}:${r.to_status}`);
  assert.deepEqual(events.slice(0, 3), ['request:draft', 'request:submitted', 'decision:approved']);
  // ADR-094: the insurer heard of the confirmed request once (the repeat added nothing); the
  // traveller heard of the decision and of the synthetic refund, in their own tenant.
  const notes = (
    await db.pool.query(
      'SELECT user_id,tenant_id,case_id,kind FROM notifications WHERE source_id=$1',
      [draft.id],
    )
  ).rows;
  const submittedRows = notes.filter((n) => n.kind === 'refund.submitted');
  assert.ok(
    submittedRows.length >= 1 && submittedRows.every((n) => n.tenant_id === insurerA.tenant),
  );
  assert.ok(submittedRows.some((n) => n.user_id === insurerA.userId));
  for (const kind of ['refund.decided', ...(approved.approvedMinor! > 0 ? ['refund.paid'] : [])]) {
    const rows = notes.filter((n) => n.kind === kind);
    assert.equal(rows.length, 1, kind);
    assert.equal(rows[0].user_id, customer.userId);
    assert.equal(rows[0].case_id, paid.id);
  }
  assert.ok(!notes.some((n) => n.user_id === otherCustomer.userId));
});

test('an approved whole-trip refund cancels the wallet QR and every check (retest R1)', async () => {
  const paid = await paidCase(customer, individual());
  // The QR exists once the (simulated) insurer bind is recorded.
  await call(customer, 'post', `/cases/${paid.id}/simulate-bind`, {
    quoteId: paid.quote.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(201);
  const card = async () =>
    (
      (await call(customer, 'get', '/wallet').expect(200)).body as { cards: WalletCard[] }
    ).cards.find((c) => c.caseId === paid.id)!;
  const before = await card();
  assert.equal(before.cancelled, false);
  const token = before.travellers[0].verificationToken!;
  assert.ok(token, 'the paid trip has a QR before the refund');
  const check = async () =>
    (await call(customer, 'post', '/verification/check', { token }).expect(201)).body as {
      insurance: { status: string };
    };
  assert.notEqual((await check()).insurance.status, 'CANCELLED');
  const sent = await submitted(customer, paid.id);
  // A refund that is only requested cancels nothing yet.
  assert.equal((await card()).cancelled, false);
  const approval = (await decide(insurerA, sent.id, { outcome: 'approve' }).expect(201))
    .body as RefundItem;
  const after = await card();
  assert.equal(after.cancelled, true);
  assert.ok(after.travellers.every((t) => t.cancelled && t.verificationToken === null));
  assert.equal((await check()).insurance.status, 'CANCELLED');
  // G4 (ADR-104): the trip page, the trip list and evidence agree with the wallet.
  const detail = (await call(customer, 'get', `/cases/${paid.id}`).expect(200)).body as CaseDetail;
  assert.equal(detail.status, 'CANCELLED');
  assert.deepEqual(detail.verification, []);
  const listed = (await call(customer, 'get', '/cases').expect(200)).body as {
    id: string;
    status: string;
  }[];
  assert.equal(listed.find((c) => c.id === paid.id)?.status, 'CANCELLED');
  await call(customer, 'get', `/cases/${paid.id}/evidence`).expect(409);
  // A cancelled trip cannot be changed (ADR-103 replacement refused).
  await call(customer, 'post', `/cases/${paid.id}/revise`, {
    expectedVersion: detail.version,
  }).expect(409);
  // The insurer decision and the simulator money steps are on the case's own trail, under
  // the role name only (never the insurer's or finance officer's name).
  const moneyMoved = approval.approvedMinor! > 0;
  if (moneyMoved) {
    await money(finance, sent.id, 'queue').expect(201);
    await money(finance, sent.id, 'succeed').expect(201);
  }
  const trail = (
    (await call(customer, 'get', `/cases/${paid.id}/audit?group=insurance`).expect(200)).body as {
      items: { action: string; actor: string }[];
    }
  ).items;
  const byAction = new Map(trail.map((e) => [e.action, e.actor]));
  assert.equal(byAction.get('refund.insurer_approved.demo'), 'Insurer');
  if (moneyMoved) {
    assert.equal(byAction.get('refund.money_queued.demo'), 'eTravel finance');
    assert.equal(byAction.get('refund.money_paid.demo'), 'eTravel finance');
  }
  assert.ok(byAction.has('refund.submitted.demo'));
});

test('traveller sees only own policy; cross-tenant reads and writes are refused', async () => {
  const paid = await paidCase(customer, individual());
  const insured = (await view(customer, paid.id)).policy!.travellers;
  // Decision D-A (test finding N3): an individual trip is cancelled as a whole; dropping one
  // person is refused, because nothing would remove them from the insured set.
  await estimate(customer, paid.id, {
    scope: 'people',
    people: [insured[0].membershipId],
  })
    .expect(422)
    .expect(({ body }) => assert.equal(body.error.code, 'WHOLE_TRIP_ONLY'));
  const mine = await submitted(customer, paid.id, {
    reason: 'illness_or_injury',
    proofKind: 'medical_certificate',
  });
  assert.equal(mine.selectedCount, insured.length);
  await call(otherCustomer, 'get', `/refunds/cases/${paid.id}`).expect(404);
  await estimate(otherCustomer, paid.id).expect(404);
  await call(otherCustomer, 'post', `/refunds/${mine.id}/withdraw`).expect(404);
  await call(otherSubmitter, 'get', `/refunds/cases/${paid.id}`).expect(404);
  await call(insurerB, 'get', `/refunds/cases/${paid.id}`).expect(403);
  // Another insurer neither lists nor decides it.
  assert.ok(!(await insurerQueue(insurerB)).some((i) => i.id === mine.id));
  await decide(insurerB, mine.id, { outcome: 'approve' }).expect(404);
  // Runtime role: other tenants read nothing.
  for (const a of [otherCustomer, otherSubmitter, insurerB, hospital, border, province, tourism])
    assert.equal(
      (
        await runtime<{ rowCount: number }>(a, (c) =>
          c.query('SELECT 1 FROM refund_requests WHERE id=$1', [mine.id]),
        )
      ).rowCount,
      0,
    );
  // A traveller cannot decide or move money even with a direct runtime update.
  await assert.rejects(
    runtime(customer, (c) =>
      c.query(
        "UPDATE refund_requests SET decision_status='approved',approved_minor=estimate_minor,decided_by=$2 WHERE id=$1",
        [mine.id, customer.userId],
      ),
    ),
  );
  // People not on the policy and a selection of everyone are refused.
  const other = await paidCase(customer, individual());
  await estimate(customer, other.id, { scope: 'people', people: [randomUUID()] }).expect(422);
  await estimate(customer, other.id, {
    scope: 'people',
    people: (await view(customer, other.id)).policy!.travellers.map((t) => t.membershipId),
  }).expect(422);
  // Withdraw before a decision; the insurer then cannot decide it.
  const withdrawn = (await call(customer, 'post', `/refunds/${mine.id}/withdraw`).expect(201)).body;
  assert.equal(withdrawn.request, 'withdrawn');
  await decide(insurerA, mine.id, { outcome: 'approve' }).expect(409);
});

test('money before approval is refused by the database too; insurer cannot move money', async () => {
  const paid = await paidCase(customer, individual());
  const item = await submitted(customer, paid.id);
  await assert.rejects(
    runtime(finance, (c) =>
      c.query(
        "UPDATE refund_requests SET money_status='refund_queued_synthetic',money_by=$2,money_reference='SIM-RFD-00000000' WHERE id=$1",
        [item.id, finance.userId],
      ),
    ),
  );
  await decide(insurerA, item.id, { outcome: 'partial' }).expect(422);
  if (item.estimateMinor > 1) {
    await decide(insurerA, item.id, {
      outcome: 'partial',
      amountMinor: item.estimateMinor,
      reason: 'Too much',
    }).expect(422);
    const part = (
      await decide(insurerA, item.id, {
        outcome: 'partial',
        amountMinor: 1,
        reason: 'Synthetic partial approval',
      }).expect(201)
    ).body as RefundItem;
    assert.equal(part.decision, 'partially_approved');
    await assert.rejects(
      runtime(insurerA, (c) =>
        c.query(
          "UPDATE refund_requests SET money_status='refund_queued_synthetic',money_by=$2,money_reference='SIM-RFD-00000001' WHERE id=$1",
          [item.id, insurerA.userId],
        ),
      ),
    );
    await money(admin, item.id, 'queue').expect(403);
    await money(finance, item.id, 'queue').expect(201);
    const failed = (await money(finance, item.id, 'fail').expect(201)).body as RefundItem;
    assert.deepEqual([failed.request, failed.money], ['submitted', 'failed_synthetic']);
    await call(customer, 'post', `/refunds/${item.id}/withdraw`).expect(409);
  }
  // A decline closes the request; money never moves.
  const declined = await paidCase(customer, individual());
  const d = await submitted(customer, declined.id);
  await decide(insurerA, d.id, { outcome: 'decline' }).expect(422);
  const out = (
    await decide(insurerA, d.id, { outcome: 'decline', reason: 'Synthetic decline reason' }).expect(
      201,
    )
  ).body as RefundItem;
  assert.deepEqual([out.request, out.decision, out.money], ['closed', 'declined', 'not_started']);
  await money(finance, d.id, 'queue').expect(409);
});

test('agency: own group cases only; partial roster cancellation is an insurer endorsement', async () => {
  const paid = await paidCase(submitter, group(3));
  // Preparers read, never request; another agency sees nothing.
  assert.equal((await view(preparer, paid.id)).blocked, 'ROLE');
  await estimate(preparer, paid.id).expect(403);
  await call(otherSubmitter, 'get', `/refunds/cases/${paid.id}`).expect(404);
  const cancelled = paid.payload.travellers[0].membershipId!;
  // Before the insurer accepted the bind, the roster change cannot be asked: confirm fails.
  const early = (
    await estimate(submitter, paid.id, { scope: 'people', people: [cancelled] }).expect(201)
  ).body as RefundItem;
  await call(submitter, 'post', `/refunds/${early.id}/submit`).expect(409);
  await call(submitter, 'post', `/refunds/${early.id}/withdraw`).expect(201);
  // Insurer A accepts the bind (synthetic) through the existing workspace.
  const bind = (
    (await call(insurerA, 'get', '/insurer/workspace').expect(200)).body as InsurerWorkspace
  ).items.find((i) => i.caseReference === paid.reference && i.setVersion === 1)!;
  await call(insurerA, 'post', '/insurer/workspace/decisions', {
    taskId: bind.taskId,
    setVersion: 1,
    insuredHash: bind.insuredHash,
    outcome: 'accept',
    reason: '',
    idempotencyKey: randomUUID(),
  }).expect(201);
  const item = await submitted(submitter, paid.id, {
    scope: 'people',
    people: [cancelled],
    reason: 'visa_or_entry_refused',
  });
  assert.equal(item.openedVia, 'agency');
  assert.equal(item.endorsementSetVersion, 2);
  const endorse = (
    (await call(insurerA, 'get', '/insurer/workspace').expect(200)).body as InsurerWorkspace
  ).items.find((i) => i.caseReference === paid.reference && i.setVersion === 2)!;
  assert.equal(endorse.kind, 'endorse');
  assert.equal(endorse.travellerCount, 2);
  assert.equal(endorse.previousTravellerCount, 3);
  const queued = (await insurerQueue(insurerA)).find((i) => i.id === item.id)!;
  assert.equal(queued.endorsementSetVersion, 2);
  // An agency cannot request on an individual traveller's case it cannot see.
  const solo = await paidCase(customer, individual());
  await estimate(submitter, solo.id).expect(404);
});

test('permit rejection on a paid group opens a refund assessment automatically', async () => {
  const created = (await call(submitter, 'post', '/cases', group(2)).expect(201))
    .body as CaseDetail;
  const toured = (
    await call(submitter, 'post', `/cases/${created.id}/teletour`, {
      expectedVersion: 0,
      idempotencyKey: randomUUID(),
      attested: true,
      payload: tourPayload(created),
    }).expect(201)
  ).body as CaseDetail;
  const insurance = await submitInsurance(submitter, toured);
  await pay(submitter, insurance.id);
  await call(tourism, 'post', `/reviews/${toured.tour!.snapshotId}/decisions`, {
    snapshotHash: toured.tour!.snapshotHash,
    outcome: 'REJECTED',
    reason: 'Synthetic permit rejection',
  }).expect(201);
  const opened = (await view(submitter, insurance.id)).items;
  assert.equal(opened.length, 1);
  const item = opened[0];
  assert.equal(item.openedVia, 'permit_rejection');
  assert.equal(item.reason, 'permit_rejected');
  assert.equal(item.request, 'submitted');
  assert.equal(item.estimate.rule, 'permit_rejected');
  assert.equal(item.estimatePercent, item.estimate.table.permitRejectionPercent);
  assert.ok((await insurerQueue(insurerA)).some((i) => i.id === item.id));
  // The reviewer gains no access to the request.
  assert.equal(
    (
      await runtime<{ rowCount: number }>(tourism, (c) =>
        c.query('SELECT 1 FROM refund_requests WHERE id=$1', [item.id]),
      )
    ).rowCount,
    0,
  );
});

test('hospital, border, government and reviewer roles are refused on every refund route', async () => {
  for (const a of [hospital, border, province, tourism, security]) {
    await call(a, 'get', `/refunds/cases/${randomUUID()}`).expect(403);
    await estimate(a, randomUUID()).expect(403);
    await call(a, 'post', `/refunds/${randomUUID()}/submit`).expect(403);
    await call(a, 'get', '/insurer/refunds').expect(403);
    await decide(a, randomUUID(), { outcome: 'approve' }).expect(403);
    await call(a, 'get', '/admin/refunds').expect(403);
    await money(a, randomUUID(), 'queue').expect(403);
  }
  await call(customer, 'get', '/insurer/refunds').expect(403);
  await call(customer, 'get', '/admin/refunds').expect(403);
  await call(insurerA, 'get', '/admin/refunds').expect(403);
  await call(staff, 'get', `/refunds/cases/${randomUUID()}`).expect(403);
});
