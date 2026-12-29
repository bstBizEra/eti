import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { Platform } from '../server/platform.js';
import type {
  Application,
  CaseDetail,
  InsurerWorkspace,
  Payment,
  WalletCard,
} from '../shared/contracts.js';
import type { Ledger } from '../shared/finance.js';
import { namesOnlyChange, replacementMoney } from '../shared/replacement.js';
import { buyAgainApplication } from '../shared/buyAgain.js';
import { workspace } from '../server/insurer.js';
import { groupReceipt, individualReceipt } from '../shared/groupCheckout.js';

// Replacing a paid ePolicy (ADR-103, migration 088; owner decision, 18 December 2026). A change
// makes a new version of the same trip; the premium already held is credit, so only the
// difference is charged or refunded, and the earlier ePolicy is replaced (its QR stops). The
// API clock is fixed so "before the trip" and "after it started" never depend on today.
let app: INestApplication, db: Database, platform: Platform;
const origin = 'http://127.0.0.1:5180';
const seeded = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = { traveller: randomUUID(), customer: randomUUID() };
const ruleIds: string[] = [];
type Actor = {
  agent: ReturnType<typeof request.agent>;
  csrf: string;
  tenant: string;
  userId: string;
};
let customer: Actor, finance: Actor, insurer: Actor;

// 08:00 in Vientiane on 10 December 2026; trips start on 20 December.
const clockOn = (day: string) => () => new Date(`${day}T01:00:00Z`);
const start = '2026-12-20',
  end = '2026-12-24';

async function signIn(userId: string): Promise<Actor> {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId, userId: body.userId };
}
const call = (a: Actor, method: 'get' | 'post' | 'put', path: string, body?: unknown) => {
  const r = a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .set('X-Tenant-ID', a.tenant);
  return body === undefined ? r : r.send(body as object);
};
async function flagOn(key: string, tenant: string) {
  const row = (
    await db.pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING RETURNING id',
      [randomUUID(), key, tenant],
    )
  ).rows[0];
  if (row) ruleIds.push(row.id);
}
const person = (n: number) => ({
  name: `Specimen Change Traveller ${n}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-CHG-${n}-${randomUUID().slice(0, 6)}`,
});
const trip = (count = 2): Application => ({
  kind: 'individual',
  destination: 'Luang Prabang',
  startDate: start,
  endDate: end,
  travellers: Array.from({ length: count }, (_, i) => person(i + 1)),
  itinerary: [],
});
const detail = async (id: string) =>
  (await call(customer, 'get', `/cases/${id}`).expect(200)).body as CaseDetail;
async function submit(c: { id: string; version: number }) {
  return (
    await call(customer, 'post', `/cases/${c.id}/submit`, {
      expectedVersion: c.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body as CaseDetail;
}
/** Quotes with insurer A, accepts and creates the payment; returns the payment. */
async function checkout(caseId: string, insurerId = 'demo-a') {
  const quote = (
    await call(customer, 'post', `/cases/${caseId}/quotes`, {
      productId: 'gold-demo',
      insurerId,
    }).expect(201)
  ).body.quotes[0];
  await call(customer, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  return (
    await call(customer, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body as Payment;
}
async function paidTrip(count = 2) {
  const created = (await call(customer, 'post', '/cases', trip(count)).expect(201))
    .body as CaseDetail;
  await submit(created);
  const payment = await checkout(created.id);
  await call(customer, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(
    201,
  );
  return { ...(await detail(created.id)), premium: payment.amountMinor };
}
/** Opens the change and saves the edited travellers; returns the draft. */
async function change(d: CaseDetail, edit: (a: Application) => Application) {
  const draft = (
    await call(customer, 'post', `/cases/${d.id}/revise`, { expectedVersion: d.version }).expect(
      201,
    )
  ).body as CaseDetail;
  return (
    await call(customer, 'put', `/cases/${d.id}`, {
      expectedVersion: draft.version,
      payload: edit(draft.payload),
    }).expect(200)
  ).body as CaseDetail;
}
const card = async (id: string) =>
  ((await call(customer, 'get', '/wallet').expect(200)).body as { cards: WalletCard[] }).cards.find(
    (c) => c.caseId === id,
  );
const check = async (token: string) =>
  (
    (await call(customer, 'post', '/verification/check', { token }).expect(201)).body as {
      insurance: { status: string };
    }
  ).insurance.status;

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  platform = app.get(Platform);
  platform.now = clockOn('2026-12-10');
  await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
    ids.traveller,
    'Replacement test traveller',
    'individual',
  ]);
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Replacement test user')",
    [ids.customer, ids.customer],
  );
  await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
    ids.customer,
    ids.traveller,
    'customer',
  ]);
  customer = await signIn(ids.customer);
  finance = await signIn(seeded(2904));
  insurer = await signIn(seeded(8));
  // The demo ePolicy is issued at payment (delegated, migration 059), so each version has QR.
  for (const key of ['bind.delegated', 'refund.cancel']) await flagOn(key, customer.tenant);
  for (const key of ['admin.console', 'finance.console']) await flagOn(key, finance.tenant);
});
after(async () => {
  if (db) await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [ruleIds]);
  await app?.close();
});

test('shared money rule: credit first, then charge or refund the difference', () => {
  assert.deepEqual(replacementMoney(100, 0), {
    premiumMinor: 100,
    creditMinor: 0,
    chargeMinor: 100,
    refundMinor: 0,
  });
  assert.equal(replacementMoney(150, 100).chargeMinor, 50);
  assert.equal(replacementMoney(50, 100).refundMinor, 50);
  assert.equal(replacementMoney(100, 100).chargeMinor, 0);
  const a = trip(2);
  const renamed = { ...a, travellers: a.travellers.map((t, i) => (i ? t : { ...t, name: 'X Y' })) };
  assert.equal(namesOnlyChange(a, renamed), true);
  assert.equal(namesOnlyChange(a, { ...renamed, endDate: '2026-12-23' }), false);
  assert.equal(namesOnlyChange(a, { ...a, travellers: a.travellers.slice(1) }), false);
  const doc = { ...a, travellers: a.travellers.map((t) => ({ ...t, documentNumber: 'OTHER-1' })) };
  assert.equal(namesOnlyChange(a, doc), false);
});

test('an individual trip offers its ePolicy document only while that ePolicy stands', async () => {
  const created = (await call(customer, 'post', '/cases', trip()).expect(201)).body as CaseDetail;
  assert.equal(individualReceipt(created), null, 'nothing before payment');
  const paid = await paidTrip();
  const receipt = individualReceipt(paid)!;
  assert.deepEqual(
    receipt.certificates.map((c) => [c.number, c.name]),
    paid.payload.travellers.map((t, i) => [`${paid.reference}-T00${i + 1}`, t.name]),
  );
  // The document's QR is the wallet's own handle, and it passes the check.
  const wallet = (await card(paid.id))!;
  assert.deepEqual(
    receipt.certificates.map((c) => c.token),
    wallet.travellers.map((t) => t.verificationToken),
  );
  assert.equal(receipt.insurerConfirmed, false, 'a delegated issue is not an insurer answer');
  assert.equal(receipt.insurerReviewPending, true);
  assert.equal(groupReceipt(paid), null);
  // Cancelled, or declined by the insurer after issue: no document.
  assert.equal(individualReceipt({ ...paid, status: 'CANCELLED' }), null);
  assert.equal(individualReceipt({ ...paid, bind: { ...paid.bind!, review: 'DECLINED' } }), null);
  // While a change is open the draft is not the paid version, so it offers no document.
  assert.equal(individualReceipt(await change(paid, (a) => a)), null);
});

test('a name fix replaces the ePolicy at no cost; the old QR answers until the new one is issued', async () => {
  const paid = await paidTrip(2);
  const oldToken = (await card(paid.id))!.travellers[0].verificationToken!;
  assert.ok(oldToken);
  assert.equal(await check(oldToken), 'DELEGATED_REVIEW_PENDING');

  const draft = await change(paid, (a) => ({
    ...a,
    travellers: a.travellers.map((t, i) => (i ? t : { ...t, name: 'Specimen Fixed Name' })),
  }));
  assert.deepEqual(draft.replacement, { namesOnly: false });
  assert.equal(draft.credit?.heldMinor, paid.premium);
  // While the change is open the paid version stays in force: wallet card and QR.
  assert.ok(await card(paid.id), 'the wallet keeps the paid card while editing');
  assert.equal(await check(oldToken), 'DELEGATED_REVIEW_PENDING');

  await submit(draft);
  const payment = await checkout(paid.id);
  assert.equal(payment.method, 'credit');
  assert.equal(payment.status, 'SIMULATED_SUCCEEDED');
  assert.equal(payment.creditMinor, paid.premium);
  assert.equal(payment.chargeMinor, 0);
  assert.equal(payment.refundMinor, 0);
  // A credit payment takes no attempt.
  await call(customer, 'post', `/payments/${payment.id}/attempts`, {
    idempotencyKey: randomUUID(),
  }).expect(409);

  const done = await detail(paid.id);
  assert.equal(done.replacement, null);
  assert.equal(done.credit, null);
  assert.equal(done.replacedVersions, 1);
  assert.equal(done.submissionNumber, 2);
  assert.equal(done.bind?.status, 'SIMULATED_CONFIRMED');
  assert.ok(done.audit.some((e) => e.action === 'policy.replaced.demo'));
  // The replaced ePolicy's QR stops confirming; the new card carries new QR for the new names.
  assert.equal(await check(oldToken), 'CANNOT_CONFIRM');
  const fresh = (await card(paid.id))!;
  assert.equal(fresh.travellers[0].name, 'Specimen Fixed Name');
  assert.ok(fresh.travellers[0].verificationToken);
  assert.notEqual(fresh.travellers[0].verificationToken, oldToken);
  assert.equal(await check(fresh.travellers[0].verificationToken!), 'DELEGATED_REVIEW_PENDING');
});

test('adding a traveller charges only that person; the attempt collects the difference', async () => {
  const paid = await paidTrip(1);
  const draft = await change(paid, (a) => ({ ...a, travellers: [...a.travellers, person(9)] }));
  await submit(draft);
  const payment = await checkout(paid.id);
  assert.equal(payment.method, 'card');
  assert.equal(payment.status, 'PENDING');
  assert.equal(payment.creditMinor, paid.premium);
  assert.equal(payment.chargeMinor, payment.amountMinor - paid.premium);
  assert.ok(payment.chargeMinor > 0);
  const attempt = (
    await call(customer, 'post', `/payments/${payment.id}/attempts`, {
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body as { id: string; amountMinor: number };
  assert.equal(attempt.amountMinor, payment.chargeMinor);
  await call(customer, 'post', `/payment-attempts/${attempt.id}/simulate`, {
    outcome: 'success',
  }).expect(201);
  const done = await detail(paid.id);
  assert.equal(done.payments[0].status, 'SIMULATED_SUCCEEDED');
  assert.equal(done.travellerCount, 2);
  assert.equal(done.replacedVersions, 1);
});

test('removing a traveller before the trip refunds that person in full, recorded for finance', async () => {
  const paid = await paidTrip(2);
  const draft = await change(paid, (a) => ({ ...a, travellers: a.travellers.slice(0, 1) }));
  await submit(draft);
  const payment = await checkout(paid.id);
  assert.equal(payment.method, 'credit');
  assert.equal(payment.status, 'SIMULATED_SUCCEEDED');
  assert.equal(payment.refundMinor, paid.premium - payment.amountMinor);
  assert.ok(payment.refundMinor > 0, 'the removed person is refunded');
  const done = await detail(paid.id);
  assert.ok(done.audit.some((e) => e.action === 'replacement.refunded.demo'));
  const ledger = (await call(finance, 'get', '/admin/finance/ledger').expect(200)).body as Ledger;
  const row = ledger.items.find(
    (i) => i.track === 'replacement_refund' && i.caseReference === paid.reference,
  );
  assert.ok(row, 'finance sees the automatic refund');
  assert.equal(row!.amountMinor, payment.refundMinor);
  assert.equal(row!.moneyStatus, 'refunded_synthetic');
});

test('a change can be discarded: the paid version is current again, unchanged', async () => {
  const paid = await paidTrip(1);
  const draft = await change(paid, (a) => ({ ...a, destination: 'Vang Vieng' }));
  await submit(draft);
  const back = (
    await call(customer, 'post', `/cases/${paid.id}/replacement/discard`, {
      expectedVersion: (await detail(paid.id)).version,
    }).expect(201)
  ).body as CaseDetail;
  assert.equal(back.status, paid.status);
  assert.equal(back.snapshotId, paid.snapshotId);
  assert.equal(back.payload.destination, 'Luang Prabang');
  assert.equal(back.replacement, null);
  assert.equal(back.payments[0].status, 'SIMULATED_SUCCEEDED');
  await call(customer, 'post', `/cases/${paid.id}/replacement/discard`, {
    expectedVersion: back.version,
  })
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'NO_REPLACEMENT'));
});

test('a changed trip stays with its insurer', async () => {
  const paid = await paidTrip(1);
  const draft = await change(paid, (a) => ({
    ...a,
    travellers: [{ ...a.travellers[0], name: 'Specimen Other Insurer' }],
  }));
  await submit(draft);
  await call(customer, 'post', `/cases/${paid.id}/quotes`, {
    productId: 'gold-demo',
    insurerId: 'demo-b',
  })
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'REPLACEMENT_SAME_INSURER'));
});

test('scenario gap G9: buy again starts a new draft with the same travellers, dates from tomorrow', async () => {
  const paid = await paidTrip(2);
  const copy = buyAgainApplication(paid.payload, '2026-12-10');
  assert.equal(copy.startDate, '2026-12-11');
  assert.equal(copy.endDate, '2026-12-15'); // same five-day length as 20-24 December
  // A membership id (a group roster's identity for QR) never carries over to a new trip.
  const withIds = {
    ...paid.payload,
    travellers: paid.payload.travellers.map((p) => ({ ...p, membershipId: randomUUID() })),
  };
  assert.ok(
    buyAgainApplication(withIds, '2026-12-10').travellers.every((p) => !('membershipId' in p)),
  );
  const next = (await call(customer, 'post', '/cases', copy).expect(201)).body as CaseDetail;
  assert.notEqual(next.id, paid.id);
  assert.equal(next.status, 'DRAFT');
  assert.equal(next.destination, paid.destination);
  assert.deepEqual(
    next.payload.travellers.map((p) => [p.name, p.documentNumber, p.birthDate]),
    paid.payload.travellers.map((p) => [p.name, p.documentNumber, p.birthDate]),
  );
  assert.equal(next.payments.length, 0);
  // The earlier trip keeps its ePolicy; the copy is bought like any new trip.
  await submit(next);
  const payment = await checkout(next.id);
  assert.equal(payment.amountMinor, paid.premium);
  assert.ok(await card(paid.id), 'the earlier trip keeps its wallet card');
});

test('scenario gap G10: the insurer desk numbers each paid ePolicy of a changed trip', async () => {
  const paid = await paidTrip(1);
  const draft = await change(paid, (a) => ({
    ...a,
    travellers: [{ ...a.travellers[0], name: 'Specimen Second Version' }],
  }));
  await submit(draft);
  await checkout(paid.id);
  // Read through the workspace query itself: its rollout flag belongs to insurer.test.ts,
  // which runs in parallel and owns the insurer tenant's flag rules.
  const ws: InsurerWorkspace = await db.tx(
    { userId: insurer.userId, tenantId: insurer.tenant },
    (c) =>
      workspace(
        c,
        { userId: insurer.userId, tenantId: insurer.tenant, role: 'insurer', name: 'Insurer' },
        60,
      ),
  );
  const items = ws.items
    .filter((i) => i.caseReference === paid.reference)
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  assert.deepEqual(
    items.map((i) => [i.kind, i.setVersion, i.policyVersion]),
    [
      ['bind', 1, 1],
      ['bind', 1, 2],
    ],
  );
  // The traveller and the insurer now name the same version.
  assert.equal((await detail(paid.id)).submissionNumber, items[1].policyVersion);
});

test('after the trip starts only names can change; a cancelled trip cannot change', async () => {
  const paid = await paidTrip(1);
  platform.now = clockOn('2026-12-21');
  try {
    const draft = await change(paid, (a) => ({ ...a, endDate: '2026-12-23' }));
    assert.deepEqual(draft.replacement, { namesOnly: true });
    await call(customer, 'post', `/cases/${paid.id}/submit`, {
      expectedVersion: draft.version,
      idempotencyKey: randomUUID(),
      attested: true,
    })
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'REPLACEMENT_NAMES_ONLY'));
    // Put the dates back and fix only the name: the start date in the past is accepted.
    const named = (
      await call(customer, 'put', `/cases/${paid.id}`, {
        expectedVersion: draft.version,
        payload: {
          ...draft.payload,
          endDate: end,
          travellers: [{ ...draft.payload.travellers[0], name: 'Specimen Started Name' }],
        },
      }).expect(200)
    ).body as CaseDetail;
    assert.deepEqual(named.errors, []);
    await submit(named);
    const payment = await checkout(paid.id);
    assert.equal(payment.method, 'credit');
    assert.equal(payment.chargeMinor, 0);
    // After the trip ends nothing changes.
    platform.now = clockOn('2026-12-25');
    const ended = await detail(paid.id);
    await call(customer, 'post', `/cases/${paid.id}/revise`, { expectedVersion: ended.version })
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'TRIP_ENDED'));
  } finally {
    platform.now = clockOn('2026-12-10');
  }

  // A trip with a refund request is not changed.
  const other = await paidTrip(1);
  await call(customer, 'post', `/refunds/cases/${other.id}`, {
    scope: 'trip',
    reason: 'traveller_cancel',
    idempotencyKey: randomUUID(),
  }).expect(201);
  await call(customer, 'post', `/cases/${other.id}/revise`, { expectedVersion: other.version })
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'REFUND_EXISTS'));
});

test('audit G5: a second trip for the same passport on overlapping dates warns before payment', async () => {
  const paid = await paidTrip(1);
  const [covered] = paid.payload.travellers;
  const draftFor = async (startDate: string, endDate: string) =>
    (
      await call(customer, 'post', '/cases', {
        ...trip(2),
        startDate,
        endDate,
        // Same person, written with a lower-case document number and spaces.
        travellers: [
          { ...covered, documentNumber: ` ${covered.documentNumber.toLowerCase()} ` },
          person(9),
        ],
      }).expect(201)
    ).body as CaseDetail;

  // Overlapping dates: the warning names the other trip and only the covered person.
  const overlap = await submit(await draftFor('2026-12-23', '2026-12-27'));
  assert.deepEqual(overlap.doubleCover, [
    {
      caseId: paid.id,
      reference: paid.reference,
      startDate: start,
      endDate: end,
      people: [covered.name],
    },
  ]);
  // The warning is advice only: payment still goes through, and then it is gone.
  const payment = await checkout(overlap.id);
  await call(customer, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(
    201,
  );
  assert.deepEqual((await detail(overlap.id)).doubleCover, []);

  // Dates that do not overlap any paid trip give no warning.
  const later = await submit(await draftFor('2026-12-28', '2026-12-30'));
  assert.deepEqual(later.doubleCover, []);

  // A cancelled (refunded) trip no longer counts as cover.
  const solo = await paidTrip(1);
  const again = async () =>
    (
      await submit(
        (
          await call(customer, 'post', '/cases', {
            ...trip(1),
            travellers: [solo.payload.travellers[0]],
          }).expect(201)
        ).body as CaseDetail,
      )
    ).doubleCover.map((c) => c.caseId);
  assert.deepEqual(await again(), [solo.id]);
  const refund = (
    await call(customer, 'post', `/refunds/cases/${solo.id}`, {
      scope: 'trip',
      reason: 'traveller_cancel',
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body as { id: string };
  await call(customer, 'post', `/refunds/${refund.id}/submit`).expect(201);
  const insurerA = await signIn(seeded(8));
  await flagOn('refund.cancel', insurerA.tenant);
  await call(insurerA, 'post', `/insurer/refunds/${refund.id}/decision`, {
    outcome: 'approve',
  }).expect(201);
  assert.deepEqual(await again(), []);
});
