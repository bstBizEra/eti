import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { stepKey } from '../server/groupCheckout.js';
import type { Application, CaseDetail } from '../shared/contracts.js';
import {
  certificateNumber,
  groupPrice,
  groupReceipt,
  parseRoster,
} from '../shared/groupCheckout.js';

// Group tour insurance checkout (ADR-056, migration 045). Agencies and users are made per
// run so seeded memberships stay untouched; every traveller and payment is synthetic.
let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const flag = 'group.checkout';
const ids = {
  agency: randomUUID(),
  otherAgency: randomUUID(),
  darkAgency: randomUUID(),
  traveller: randomUUID(),
  submitter: randomUUID(),
  preparer: randomUUID(),
  otherSubmitter: randomUUID(),
  darkSubmitter: randomUUID(),
  customer: randomUUID(),
};
const rules: string[] = [];
type Actor = { agent: ReturnType<typeof request.agent>; csrf: string; tenant: string };
let agency: Actor, preparer: Actor, otherAgency: Actor, darkAgency: Actor, customer: Actor;

async function signIn(userId: string): Promise<Actor> {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId };
}
const call = (a: Actor, method: 'get' | 'post' | 'put', path: string, body?: unknown) => {
  const r = a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .set('X-Tenant-ID', a.tenant);
  return body === undefined ? r : r.send(body as object);
};
const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const traveller = (n: number) => ({
  name: `Specimen Group Checkout Traveller ${n}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-GC-${n}-${randomUUID().slice(0, 6)}`,
  gender: n % 2 ? ('F' as const) : ('M' as const),
});
const groupDraft = (count = 3): Application => ({
  kind: 'group',
  destination: 'Luang Prabang',
  startDate: day(1),
  endDate: day(5),
  travellers: Array.from({ length: count }, (_, i) => traveller(i + 1)),
  itinerary: [],
});
const createDraft = async (a: Actor, count = 3) =>
  (await call(a, 'post', '/cases', groupDraft(count)).expect(201)).body as CaseDetail;
const payBody = (d: CaseDetail, extra: Record<string, unknown> = {}) => ({
  expectedVersion: d.version,
  productId: 'gold-demo',
  insurerId: 'demo-b',
  method: 'lao_qr',
  attested: true,
  termsAccepted: true,
  idempotencyKey: randomUUID(),
  ...extra,
});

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
    [ids.agency, 'Group checkout test agency', 'operator'],
    [ids.otherAgency, 'Group checkout other agency', 'operator'],
    [ids.darkAgency, 'Group checkout dark agency', 'operator'],
    [ids.traveller, 'Group checkout traveller', 'individual'],
  ])
    await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
      id,
      name,
      kind,
    ]);
  for (const [user, tenant, role] of [
    [ids.submitter, ids.agency, 'submitter'],
    [ids.preparer, ids.agency, 'preparer'],
    [ids.otherSubmitter, ids.otherAgency, 'submitter'],
    [ids.darkSubmitter, ids.darkAgency, 'submitter'],
    [ids.customer, ids.traveller, 'customer'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Group checkout test user')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
  }
  // On for every tenant here except the dark agency's.
  for (const tenant of [ids.agency, ids.otherAgency, ids.traveller])
    rules.push(
      (
        await db.pool.query(
          'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) RETURNING id',
          [randomUUID(), flag, tenant],
        )
      ).rows[0].id,
    );
  agency = await signIn(ids.submitter);
  preparer = await signIn(ids.preparer);
  otherAgency = await signIn(ids.otherSubmitter);
  darkAgency = await signIn(ids.darkSubmitter);
  customer = await signIn(ids.customer);
});
after(async () => {
  if (db) await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [rules]);
  await app?.close();
});

test('group checkout is dark by default: 404 and the flag reads off', async () => {
  const me = (await call(darkAgency, 'get', '/me').expect(200)).body;
  assert.equal(me.flags[flag], false);
  const draft = await createDraft(darkAgency, 1);
  await call(darkAgency, 'post', `/group-checkout/cases/${draft.id}/pay`, payBody(draft)).expect(
    404,
  );
  const after = (await call(darkAgency, 'get', `/cases/${draft.id}`).expect(200))
    .body as CaseDetail;
  assert.equal(after.status, 'DRAFT');
  assert.equal(after.payments.length, 0);
});

test('a submitter pays for a group once: mock payment succeeds and every traveller gets a certificate', async () => {
  const me = (await call(agency, 'get', '/me').expect(200)).body;
  assert.equal(me.flags[flag], true);
  const draft = await createDraft(agency, 3);
  const body = payBody(draft);
  const paid = (
    await call(agency, 'post', `/group-checkout/cases/${draft.id}/pay`, body).expect(201)
  ).body as CaseDetail;
  assert.equal(paid.status, 'READY_FOR_QUOTE');
  assert.equal(paid.insuranceStage, 'PAID_AWAITING_INSURER');
  assert.equal(paid.payments.length, 1);
  const [payment] = paid.payments;
  assert.equal(payment.status, 'SIMULATED_SUCCEEDED');
  assert.equal(payment.method, 'lao_qr');
  assert.equal(payment.attempts.length, 1);
  assert.equal(payment.attempts[0].status, 'SUCCEEDED');
  assert.match(payment.attempts[0].reference, /^DEMO-[0-9A-F]{8}-01$/);
  // Total = per-person band price x travellers; the same figure the page shows.
  const price = groupPrice('gold-demo', draft.payload.startDate, draft.payload.endDate, 3)!;
  assert.equal(payment.amountMinor, price.totalMinor);
  assert.equal(price.perPersonMinor * 3, price.totalMinor);
  // One certificate per traveller, numbered by roster position.
  assert.equal(paid.verification.length, 3);
  const receipt = groupReceipt(paid)!;
  assert.deepEqual(
    receipt.certificates.map((c) => c.number),
    [0, 1, 2].map((i) => certificateNumber(paid.reference, i)),
  );
  assert.deepEqual(
    receipt.certificates.map((c) => c.name),
    paid.payload.travellers.map((t) => t.name),
  );
  assert.equal(receipt.totalMinor, price.totalMinor);
  assert.equal(receipt.perPersonMinor, price.perPersonMinor);
  assert.equal(receipt.paymentReference, payment.attempts[0].reference);
  // Insurer confirmation is not simulated: a group still needs its TeleTour approval.
  assert.equal(paid.bind, null);
  assert.equal(receipt.insurerConfirmed, false);
  // Audit L2: what it waits for follows the approval and the insurer's own answer.
  const waits = (demoBindReady: boolean, status?: 'ACCEPTED_DEMO' | 'REFERRED_DEMO') =>
    groupReceipt({
      ...paid,
      demoBindReady,
      insurerTask: status
        ? { status, insurerDecides: true, decidedAt: null, reason: null }
        : paid.insurerTask,
    })!.insurerWaitsFor;
  assert.equal(receipt.insurerWaitsFor, 'teletour');
  assert.equal(waits(true), 'insurer');
  assert.equal(waits(true, 'REFERRED_DEMO'), 'insurer');
  assert.equal(waits(true, 'ACCEPTED_DEMO'), 'record');
  // The audit trail shows each existing step; nothing claims real coverage.
  const actions = paid.audit.map((e) => e.action);
  for (const action of [
    'snapshot.submitted.demo',
    'quote.offered.demo',
    'quote.accepted',
    'payment.created.demo',
    'payment.attempt.started.demo',
    'payment.attempt.succeeded.demo',
    'payment.simulated_succeeded',
    'verification.handles.prepared.demo',
  ])
    assert.ok(actions.includes(action), action);

  // A retry with the same key (or a new one) pays nothing more and returns the same case.
  for (const retry of [body, { ...body, idempotencyKey: randomUUID() }]) {
    const again = (
      await call(agency, 'post', `/group-checkout/cases/${draft.id}/pay`, retry).expect(201)
    ).body as CaseDetail;
    assert.equal(again.payments.length, 1);
    assert.equal(again.verification.length, 3);
    assert.equal(again.quotes.length, paid.quotes.length);
  }
});

test('audit G6: a declined mock payment keeps the group unpaid; a retry, also with the other method, pays once', async () => {
  const draft = await createDraft(agency, 2);
  const key = randomUUID();
  const pay = (extra: Record<string, unknown>) =>
    call(agency, 'post', `/group-checkout/cases/${draft.id}/pay`, {
      ...payBody(draft, extra),
      idempotencyKey: key,
    }).expect(201);
  // Declined: one failed attempt, the payment stays open, no certificate.
  const declined = (await pay({ outcome: 'decline', method: 'card' })).body as CaseDetail;
  assert.equal(declined.payments.length, 1);
  assert.equal(declined.payments[0].status, 'PENDING');
  assert.deepEqual(
    declined.payments[0].attempts.map((a) => a.status),
    ['FAILED'],
  );
  assert.equal(declined.verification.length, 0);
  assert.notEqual(declined.insuranceStage, 'PAID_AWAITING_INSURER');
  // Declined again with the same caller key: a second attempt, still unpaid.
  const twice = (await pay({ outcome: 'decline', method: 'card' })).body as CaseDetail;
  assert.equal(twice.payments[0].attempts.length, 2);
  assert.equal(twice.payments[0].status, 'PENDING');
  // Retry with LaoQR: the same intent switches method and is paid once.
  const paid = (await pay({ method: 'lao_qr' })).body as CaseDetail;
  assert.equal(paid.payments.length, 1);
  assert.equal(paid.payments[0].id, declined.payments[0].id);
  assert.equal(paid.payments[0].method, 'lao_qr');
  assert.equal(paid.payments[0].status, 'SIMULATED_SUCCEEDED');
  assert.deepEqual(
    paid.payments[0].attempts.map((a) => a.status),
    ['SUCCEEDED', 'FAILED', 'FAILED'],
  );
  assert.equal(paid.verification.length, 2);
  // Paid: a late decline changes nothing.
  const again = (await pay({ outcome: 'decline', method: 'lao_qr' })).body as CaseDetail;
  assert.equal(again.payments[0].status, 'SIMULATED_SUCCEEDED');
  assert.equal(again.payments[0].attempts.length, 3);
  // An unknown outcome is refused before any step.
  const other = await createDraft(agency, 1);
  await call(agency, 'post', `/group-checkout/cases/${other.id}/pay`, {
    ...payBody(other),
    outcome: 'maybe',
  }).expect(400);
});

test('a pending intent left by an interrupted call is reused, not paid twice', async () => {
  const draft = await createDraft(agency, 2);
  const submitted = (
    await call(agency, 'post', `/cases/${draft.id}/submit`, {
      expectedVersion: draft.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body as CaseDetail;
  const quote = (
    await call(agency, 'post', `/cases/${draft.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-b',
    }).expect(201)
  ).body.quotes[0];
  await call(agency, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const intent = (
    await call(agency, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'lao_qr',
    }).expect(201)
  ).body;
  // Other choices than the open intent are refused rather than silently switched.
  await call(
    agency,
    'post',
    `/group-checkout/cases/${draft.id}/pay`,
    payBody(submitted, { insurerId: 'demo-c' }),
  ).expect(409);
  const paid = (
    await call(agency, 'post', `/group-checkout/cases/${draft.id}/pay`, payBody(submitted)).expect(
      201,
    )
  ).body as CaseDetail;
  assert.equal(paid.payments.length, 1);
  assert.equal(paid.payments[0].id, intent.id);
  assert.equal(paid.payments[0].status, 'SIMULATED_SUCCEEDED');
  assert.equal(paid.verification.length, 2);
});

test('only a submitter of the owning agency can pay, on a current version, with consent', async () => {
  const draft = await createDraft(agency, 1);
  // Preparer: same agency, wrong role.
  await call(preparer, 'post', `/group-checkout/cases/${draft.id}/pay`, payBody(draft)).expect(403);
  // Traveller workspace: flag on, wrong role.
  await call(customer, 'post', `/group-checkout/cases/${draft.id}/pay`, payBody(draft)).expect(403);
  // Another agency cannot see the case at all (RLS).
  await call(otherAgency, 'post', `/group-checkout/cases/${draft.id}/pay`, payBody(draft)).expect(
    404,
  );
  // Missing consent, unknown package or insurer, stale version.
  for (const bad of [
    { attested: false },
    { termsAccepted: false },
    { method: 'cash' },
    { productId: 'diamond-demo' },
    { insurerId: 'demo-z' },
  ]) {
    const r = await call(
      agency,
      'post',
      `/group-checkout/cases/${draft.id}/pay`,
      payBody(draft, bad),
    );
    assert.ok([400, 404].includes(r.status), JSON.stringify(bad) + ' ' + r.status);
  }
  await call(
    agency,
    'post',
    `/group-checkout/cases/${draft.id}/pay`,
    payBody(draft, { expectedVersion: draft.version + 1 }),
  ).expect(409);
  const after = (await call(agency, 'get', `/cases/${draft.id}`).expect(200)).body as CaseDetail;
  assert.equal(after.status, 'DRAFT');
  assert.equal(after.payments.length, 0);
});

test('an empty roster or an individual application cannot be paid here', async () => {
  const empty = (await call(agency, 'post', '/cases', { ...groupDraft(0) }).expect(201))
    .body as CaseDetail;
  await call(agency, 'post', `/group-checkout/cases/${empty.id}/pay`, payBody(empty)).expect(422);
  const individual = (
    await call(customer, 'post', '/cases', { ...groupDraft(1), kind: 'individual' }).expect(201)
  ).body as CaseDetail;
  await call(
    customer,
    'post',
    `/group-checkout/cases/${individual.id}/pay`,
    payBody(individual),
  ).expect(403);
});

test('every traveller needs a gender before the group can be paid', async () => {
  const draft = (
    await call(agency, 'post', '/cases', {
      ...groupDraft(2),
      travellers: [traveller(1), { ...traveller(2), gender: undefined }],
    }).expect(201)
  ).body as CaseDetail;
  const r = await call(agency, 'post', `/group-checkout/cases/${draft.id}/pay`, payBody(draft));
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'GENDER_REQUIRED');
  const after = (await call(agency, 'get', `/cases/${draft.id}`).expect(200)).body as CaseDetail;
  assert.equal(after.status, 'DRAFT');
  assert.equal(after.payments.length, 0);
});

test('shared helpers: price, roster paste and step keys', () => {
  const price = groupPrice('gold-demo', '2026-12-07', '2026-12-11', 4)!;
  assert.deepEqual(price, {
    days: 5,
    perPersonMinor: 18500000,
    travellerCount: 4,
    totalMinor: 74000000,
    currency: 'LAK',
  });
  assert.equal(groupPrice('platinum-demo', '2026-12-07', '2026-12-07', 4), null);
  assert.equal(groupPrice('gold-demo', '2026-12-07', '2026-12-11', 0), null);
  const parsed = parseRoster(
    'Full name,Nationality,Birth,Document\nSpecimen One\tLA\t1990-01-01\tTEST-1\nSpecimen Two,th,1991-02-03,TEST-2\nX,LA,1990-13-01,TEST-3\n\n',
  );
  assert.deepEqual(
    parsed.travellers.map((t) => [t.name, t.nationality]),
    [
      ['Specimen One', 'LA'],
      ['Specimen Two', 'TH'],
    ],
  );
  assert.deepEqual(
    parsed.errors.map((e) => e.line),
    [4],
  );
  assert.equal(
    parseRoster('A One,LA,1990-01-01,TEST-1\nB Two,LA,1990-01-01,TEST-2', 1).errors.length,
    1,
  );
  // Optional fifth column: gender as M, F or X, the English words or the Lao words.
  const genders = parseRoster(
    'A One,LA,1990-01-01,TEST-1,male\nB Two,LA,1990-01-01,TEST-2,F\nC Three,LA,1990-01-01,TEST-3,ຍິງ\nD Four,LA,1990-01-01,TEST-4\nE Five,LA,1990-01-01,TEST-5,maybe',
  );
  assert.deepEqual(
    genders.travellers.map((t) => t.gender),
    ['M', 'F', 'F', undefined],
  );
  assert.deepEqual(
    genders.errors.map((e) => e.line),
    [5],
  );
  const key = randomUUID();
  assert.equal(stepKey(key, 'payment'), stepKey(key, 'payment'));
  assert.notEqual(stepKey(key, 'payment'), stepKey(key, 'submit'));
  assert.match(
    stepKey(key, 'submit'),
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
});
