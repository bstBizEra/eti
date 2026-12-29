import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { useFixtureClock } from './fixtureClock.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { Platform } from '../server/platform.js';
import {
  EasyposGateway,
  easyposReference,
  easyposRequest,
  easyposSettings,
  keyFingerprint,
  keyStrong,
} from '../server/easypos.js';
import type { CaseDetail, Context } from '../shared/contracts.js';
import type { PaymentNoticeList } from '../shared/finance.js';
import { createStatement, importSettlement } from '../server/finance.js';
import { mockEasypos } from '../scripts/mock-easypos.js';

// EASYPOS sandbox gateway (ADR-106, migration 091) against a local mock written from the
// partner API document. Nothing here reaches EASYPOS and no money moves.

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const mock = mockEasypos({
  publicKey: createPublicKey(privateKey),
  partnerId: 'TESTPARTNER',
  merchantId: 'TESTMERCHANT',
});
const origin = 'http://127.0.0.1:5180';
// Own travellers: api.test.ts changes the role of the seeded ones while other files run.
const buyer = randomUUID(),
  stranger = randomUUID(),
  financeUser = '00000000-0000-4000-8000-000000002904';
let app: INestApplication, db: Database, gateway: EasyposGateway, env: NodeJS.ProcessEnv;

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  env = {
    PAYMENT_GATEWAY: 'easypos-sandbox',
    EASYPOS_BASE_URL: await mock.listen(),
    EASYPOS_PARTNER_ID: 'TESTPARTNER',
    EASYPOS_MERCHANT_ID: 'TESTMERCHANT',
    EASYPOS_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
    EASYPOS_WEBHOOK_IPS: '127.0.0.1',
  };
  app = await createApp({
    ...config,
    origin,
    devLogin: true,
    paymentGateway: easyposSettings(env, false),
  });
  useFixtureClock(app);
  db = app.get(Database);
  for (const id of [buyer, stranger]) {
    const tenant = randomUUID();
    await db.pool.query(
      "INSERT INTO organisations(id,name,kind) VALUES($1,'Gateway test traveller','individual')",
      [tenant],
    );
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Gateway test traveller')",
      [id, id],
    );
    await db.pool.query(
      "INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'customer')",
      [id, tenant],
    );
  }
  gateway = app.get(Platform).paymentGateway!;
  gateway.retryDelaysMs = [5, 5];
});
after(async () => {
  await app?.close();
  await mock.close();
});
beforeEach(() => {
  mock.received.length = 0;
  mock.faults.length = 0;
});

type Actor = { agent: ReturnType<typeof request.agent>; csrf: string; tenant: string };
async function actor(userId: string): Promise<Actor> {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId };
}
const send = (a: Actor, path: string, body: unknown) =>
  a.agent
    .post('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body as object);
const start = (a: Actor, paymentId: string, extra = {}) =>
  send(a, `/payments/${paymentId}/attempts`, { idempotencyKey: randomUUID(), ...extra });
const notify = (body: unknown) =>
  request(app.getHttpServer())
    .post('/api/v1/payments/webhooks/easypos')
    .send(body as object);
const read = async (a: Actor, id: string) =>
  (await a.agent.get(`/api/v1/payment-attempts/${id}`).expect(200)).body;
const events = async (reference: string) =>
  (
    await db.pool.query(
      'SELECT state,reason,deliveries FROM payment_provider_events WHERE reference=$1 ORDER BY received_at,id',
      [reference],
    )
  ).rows;

/** A submitted individual trip with an accepted quote and an unpaid LaoQR intent. */
async function unpaid(a: Actor, method = 'lao_qr') {
  const made = (
    await send(a, '/cases', {
      kind: 'individual',
      destination: 'Luang Prabang',
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      travellers: [
        {
          name: 'Synthetic Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-' + randomUUID().slice(0, 8),
        },
      ],
      itinerary: [],
    }).expect(201)
  ).body;
  await send(a, `/cases/${made.id}/submit`, {
    expectedVersion: made.version,
    idempotencyKey: randomUUID(),
    attested: true,
  }).expect(201);
  const q = (
    await send(a, `/cases/${made.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body.quotes[0];
  await send(a, `/quotes/${q.id}/accept`, { termsVersion: q.termsVersion, accepted: true }).expect(
    201,
  );
  const p = (
    await send(a, `/quotes/${q.id}/payment`, { idempotencyKey: randomUUID(), method }).expect(201)
  ).body;
  return { caseId: made.id as string, quoteId: q.id as string, p };
}
const paymentStatus = async (a: Actor, caseId: string) =>
  (await a.agent.get(`/api/v1/cases/${caseId}`).expect(200)).body.payments[0].status;

test('ADR-106 settings: off by default; production, the real gateway and weak input are refused', () => {
  assert.equal(easyposSettings({}, false), undefined);
  const settings = easyposSettings(env, false)!;
  assert.equal(settings.fingerprint, keyFingerprint(privateKey));
  assert.equal(settings.qrMinutes, 15);
  assert.ok(!JSON.stringify(settings).includes('PRIVATE'), 'printing settings shows no key');
  assert.ok(easyposSettings({ ...env, EASYPOS_PRIVATE_KEY: pem.replace(/\n/g, '\\n') }, false));
  const notRsa = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
  assert.deepEqual(
    [keyStrong('rsa', 1024), keyStrong('rsa', 2047), keyStrong('rsa', 2048), keyStrong('ec', 4096)],
    [false, false, true, false],
  );
  const refused: [NodeJS.ProcessEnv, RegExp, boolean?][] = [
    [{}, /refused in production/, true],
    [{ PAYMENT_GATEWAY: 'easypos' }, /must be easypos-sandbox/],
    [{ EASYPOS_BASE_URL: 'https://api.qrlaos.com' }, /production gateway/],
    [{ EASYPOS_BASE_URL: 'https://API.QRLAOS.COM.' }, /production gateway/],
    [{ EASYPOS_BASE_URL: 'http://sandbox.example' }, /HTTPS/],
    [{ EASYPOS_WEBHOOK_IPS: '' }, /EASYPOS_WEBHOOK_IPS/],
    [{ EASYPOS_WEBHOOK_IPS: 'anywhere' }, /IP addresses/],
    [{ EASYPOS_KEY_FINGERPRINT: '0'.repeat(64) }, /does not belong/],
    [{ EASYPOS_PRIVATE_KEY: 'secret-looking-text' }, /RSA private key/],
    [
      { EASYPOS_PRIVATE_KEY: notRsa.export({ type: 'pkcs8', format: 'pem' }) as string },
      /2048 bits/,
    ],
  ];
  for (const [change, message, production] of refused)
    assert.throws(
      () => easyposSettings({ ...env, ...change }, production ?? false),
      (error: Error) => {
        assert.match(error.message, message);
        assert.ok(!error.message.includes('secret-looking-text'));
        return true;
      },
    );
});

test('ADR-106 a LaoQR attempt is signed, shows the gateway QR and settles on its notice once', async () => {
  const a = await actor(buyer);
  const { caseId, p } = await unpaid(a);
  const attempt = (await start(a, p.id).expect(201)).body;
  assert.equal(attempt.provider, 'easypos-sandbox');
  assert.match(attempt.reference, /^ET[0-9A-HJKMNP-TV-Z]{12}$/);
  assert.match(attempt.qrPayload, /^MOCK-LAOQR\|/);
  assert.equal(attempt.synthetic, true);
  const minutes = (Date.parse(attempt.expiresAt) - Date.now()) / 60_000;
  assert.ok(minutes > 14 && minutes <= 15);
  // Whole kip on the wire, minor units in eTravel; nothing personal is sent.
  const body = JSON.parse(mock.received[0].body);
  assert.equal(body.amount * 100, p.chargeMinor);
  // The bank refuses a description over 14 characters; the reference fits exactly.
  assert.equal(body.description, attempt.reference);
  assert.ok(body.description.length <= 14);
  // The bank refuses the document's `WEB`.
  assert.equal(body.platform, 'android');
  assert.deepEqual(Object.keys(body).sort(), [
    'amount',
    'currency',
    'description',
    'expiryTime',
    'merchantId',
    'partnerId',
    'platform',
    'uuid',
  ]);
  assert.equal(await paymentStatus(a, caseId), 'PENDING');
  // The demonstration simulator cannot answer for the gateway.
  const simulated = await send(a, `/payment-attempts/${attempt.id}/simulate`, {
    outcome: 'success',
  }).expect(409);
  assert.equal(simulated.body.error.code, 'NOT_SIMULATED');

  const notice = mock.notice(attempt.reference);
  const answers = await Promise.all([notify(notice), notify(notice), notify(notice)]);
  for (const answer of answers) {
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, { received: true });
  }
  assert.equal((await read(a, attempt.id)).status, 'SUCCEEDED');
  assert.equal(await paymentStatus(a, caseId), 'SIMULATED_SUCCEEDED');
  assert.deepEqual(await events(attempt.reference), [
    { state: 'SETTLED', reason: null, deliveries: 3 },
  ]);
  const audited = await db.pool.query(
    "SELECT 1 FROM audit_events WHERE case_id=$1 AND action='payment.simulated_succeeded'",
    [caseId],
  );
  assert.equal(audited.rowCount, 1);
});

test('ADR-106 a lost reply is retried byte for byte and makes one QR', async () => {
  const a = await actor(buyer);
  const { p } = await unpaid(a);
  const before = mock.transactions.size;
  mock.faults.push('lose-reply', 'drop');
  const attempt = (await start(a, p.id).expect(201)).body;
  assert.ok(attempt.qrPayload);
  assert.equal(mock.received.length, 3);
  const same = (n: number) => [
    mock.received[n].body,
    ...[
      'x-partner-timestamp',
      'x-partner-nonce',
      'x-signature',
      'x-idempotency-key',
      'x-key-fingerprint',
    ].map((name) => mock.received[n].headers[name]),
  ];
  assert.deepEqual(same(1), same(0));
  assert.deepEqual(same(2), same(0));
  assert.equal(mock.transactions.size, before + 1);
});

test('ADR-106 no answer keeps the attempt; the next try resumes the same request', async () => {
  const a = await actor(buyer);
  const { quoteId, p } = await unpaid(a);
  mock.faults.push('drop', 'drop', 'drop');
  const down = await start(a, p.id).expect(503);
  assert.equal(down.body.error.code, 'PAYMENT_GATEWAY_UNAVAILABLE');
  const attempt = (await start(a, p.id).expect(201)).body;
  assert.equal(attempt.attemptNo, 1);
  assert.ok(attempt.qrPayload);
  assert.equal(new Set(mock.received.map((r) => r.body)).size, 1);
  // A QR on screen blocks a second attempt and a change of method.
  assert.equal((await start(a, p.id).expect(409)).body.error.code, 'PAYMENT_ATTEMPT_OPEN');
  const card = () =>
    send(a, `/quotes/${quoteId}/payment`, { idempotencyKey: randomUUID(), method: 'card' });
  assert.equal((await card().expect(409)).body.error.code, 'PAYMENT_METHOD_LOCK');

  // A QR that never arrived does not trap the payer: card stays possible.
  const other = await unpaid(a);
  mock.faults.push('drop', 'drop', 'drop');
  await start(a, other.p.id).expect(503);
  const switched = await send(a, `/quotes/${other.quoteId}/payment`, {
    idempotencyKey: randomUUID(),
    method: 'card',
  }).expect(201);
  assert.equal(switched.body.method, 'card');
  assert.equal((await start(a, other.p.id).expect(201)).body.provider, 'demo-simulator');
});

test('ADR-106 a refusal fails the attempt with a safe code and a new one may follow', async () => {
  const a = await actor(buyer);
  const { p } = await unpaid(a);
  mock.faults.push({
    status: 403,
    body: { success: false, code: 'PAYMENT_PARTNER_IP_DENIED', message: 'internal detail' },
  });
  const refused = await start(a, p.id).expect(502);
  assert.equal(refused.body.error.code, 'PAYMENT_GATEWAY_REFUSED');
  assert.ok(!JSON.stringify(refused.body).includes('internal detail'));
  assert.equal(mock.received.length, 1, 'a refusal is not repeated');
  const next = (await start(a, p.id).expect(201)).body;
  assert.equal(next.attemptNo, 2);
  // A reply for another reference or amount is never shown.
  const second = await unpaid(a);
  mock.faults.push({
    status: 200,
    body: {
      success: true,
      transactionId: 'X1',
      qrCode: 'SOMEBODY-ELSES-QR',
      expiredTime: new Date().toISOString(),
      amount: 1,
      uuid: easyposReference(),
    },
  });
  await start(a, second.p.id).expect(502);
});

test('ADR-106 the notice as EASYPOS sends it settles, and its address test changes nothing', async () => {
  const a = await actor(buyer);
  const { caseId, p } = await unpaid(a);
  const attempt = (await start(a, p.id).expect(201)).body;
  const test = {
    eventType: 'PARTNER_WEBHOOK_CHALLENGE',
    deliveryId: randomUUID(),
    timestamp: new Date().toISOString(),
    challenge: 'Abc_123-xyz',
    replayProtected: true,
  };
  const answer = await notify(test).expect(200);
  assert.deepEqual(answer.body, { received: true, challenge: 'Abc_123-xyz' });
  await notify({ ...test, challenge: '<b>x</b>' }).expect(400);
  // An event we do not know is refused, not confirmed and then lost.
  const good = mock.delivery(mock.notice(attempt.reference));
  await notify({ ...good, eventType: 'PAYMENT_REFUNDED' }).expect(400);
  await notify({ ...good.data, eventType: 'PAYMENT_REFUNDED' }).expect(400);
  await notify({ ...good, data: { uuid: attempt.reference } }).expect(400);
  assert.deepEqual(await events(attempt.reference), []);
  await notify(mock.delivery(mock.notice(attempt.reference, { amount: 1 }))).expect(200);
  assert.equal((await events(attempt.reference))[0].reason, 'amount_mismatch');
  assert.equal(await paymentStatus(a, caseId), 'PENDING');

  await notify(good).expect(200);
  assert.equal(await paymentStatus(a, caseId), 'SIMULATED_SUCCEEDED');
});

test('ADR-106 a false, unknown or unclear notice settles nothing, and the true one still does', async () => {
  const a = await actor(buyer);
  const { caseId, p } = await unpaid(a);
  const attempt = (await start(a, p.id).expect(201)).body;
  const cases: [Record<string, unknown>, string][] = [
    [{ amount: 1 }, 'amount_mismatch'],
    [{ currency: 'USD' }, 'currency_mismatch'],
    [{ billId: 'GUESSED' }, 'bill_mismatch'],
    [{ partnerId: 'OTHERPARTNER' }, 'partner_mismatch'],
    [{ paidStatus: 'PEND' }, 'status_unknown'],
  ];
  for (const [change, reason] of cases) {
    await notify(mock.notice(attempt.reference, change)).expect(200);
    assert.equal((await events(attempt.reference)).at(-1).reason, reason);
    assert.equal((await read(a, attempt.id)).status, 'PENDING');
  }
  const stranger = easyposReference();
  await notify(mock.notice(stranger)).expect(200);
  assert.equal((await events(stranger))[0].reason, 'unknown_reference');
  await notify({ uuid: attempt.reference }).expect(400);
  await notify(mock.notice(attempt.reference, { amount: 1.5 })).expect(400);
  assert.equal(await paymentStatus(a, caseId), 'PENDING');

  await notify(mock.notice(attempt.reference)).expect(200);
  assert.equal(await paymentStatus(a, caseId), 'SIMULATED_SUCCEEDED');
});

test('ADR-106 a notice before the create reply waits; a late payment goes to review', async () => {
  const a = await actor(buyer);
  const early = await unpaid(a);
  mock.faults.push('lose-reply', 'drop', 'drop');
  await start(a, early.p.id).expect(503);
  const reference = JSON.parse(mock.received[0].body).uuid;
  await notify(mock.notice(reference)).expect(200);
  assert.equal((await events(reference))[0].state, 'RECEIVED');
  const attempt = (await start(a, early.p.id).expect(201)).body;
  assert.equal(attempt.status, 'SUCCEEDED');
  assert.equal(await paymentStatus(a, early.caseId), 'SIMULATED_SUCCEEDED');

  const late = await unpaid(a);
  const old = (await start(a, late.p.id).expect(201)).body;
  await db.pool.query('UPDATE payment_attempts SET expires_at=created_at WHERE id=$1', [old.id]);
  await notify(
    mock.notice(old.reference, { paymentAt: new Date(Date.now() + 5 * 60_000).toISOString() }),
  ).expect(200);
  assert.deepEqual((await events(old.reference))[0], {
    state: 'REVIEW',
    reason: 'late_payment',
    deliveries: 1,
  });
  assert.equal(await paymentStatus(a, late.caseId), 'PENDING');

  // Paid in time, but the notice comes after the code ended: the trip still becomes paid.
  const slow = await unpaid(a);
  const ended = (await start(a, slow.p.id).expect(201)).body;
  await db.pool.query('UPDATE payment_attempts SET expires_at=created_at WHERE id=$1', [ended.id]);
  assert.equal((await read(a, ended.id)).status, 'EXPIRED');
  await notify(
    mock.notice(ended.reference, { paymentAt: new Date(Date.now() - 5000).toISOString() }),
  ).expect(200);
  assert.equal((await events(ended.reference))[0].state, 'SETTLED');
  assert.equal((await read(a, ended.id)).status, 'SUCCEEDED');
  assert.equal(await paymentStatus(a, slow.caseId), 'SIMULATED_SUCCEEDED');
});

test('ADR-106 the notice endpoint needs a configured sender and a configured gateway', async () => {
  const a = await actor(buyer);
  const { caseId, p } = await unpaid(a);
  const attempt = (await start(a, p.id).expect(201)).body;
  const allowed = gateway.settings.webhookAddresses;
  gateway.settings.webhookAddresses = ['203.0.113.7'];
  try {
    const denied = await notify(mock.notice(attempt.reference)).expect(403);
    assert.equal(denied.body.error.code, 'SOURCE_DENIED');
  } finally {
    gateway.settings.webhookAddresses = allowed;
  }
  assert.deepEqual(await events(attempt.reference), []);
  assert.equal(await paymentStatus(a, caseId), 'PENDING');
  const plain = await createApp({ ...db.config, paymentGateway: undefined });
  try {
    await request(plain.getHttpServer())
      .post('/api/v1/payments/webhooks/easypos')
      .send(mock.notice(attempt.reference))
      .expect(404);
  } finally {
    await plain.close();
  }
});

test('ADR-106 the database itself refuses a gateway success without a matched notice', async () => {
  const a = await actor(buyer);
  const other = await actor(stranger);
  const { p } = await unpaid(a);
  const attempt = (await start(a, p.id).expect(201)).body;
  const mine = { userId: buyer, tenantId: a.tenant };
  await db.tx(mine, async (client) => {
    const role = (
      await client.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')
    ).rows[0];
    assert.deepEqual(role, { rolsuper: false, rolbypassrls: false });
    assert.equal(
      (
        await client.query('SELECT 1 FROM payment_gateway_requests WHERE attempt_id=$1', [
          attempt.id,
        ])
      ).rowCount,
      1,
    );
  });
  const refuse = (sql: string, message: RegExp, context = mine) =>
    assert.rejects(
      db.tx(context, (client) => client.query(sql, [attempt.id])),
      message,
    );
  await refuse(
    "UPDATE payment_attempts SET status='SUCCEEDED' WHERE id=$1",
    /matched payment notice/,
  );
  await refuse("UPDATE payment_attempts SET qr_payload='REPLACED-QR' WHERE id=$1", /immutable/);
  await refuse(
    "UPDATE payment_gateway_requests SET provider_ref='OTHER' WHERE attempt_id=$1",
    /immutable/,
  );
  await refuse(
    'UPDATE payment_gateway_requests SET body=body WHERE attempt_id=$1',
    /permission denied/,
  );
  await refuse('SELECT 1 FROM payment_provider_events WHERE attempt_id=$1', /permission denied/);
  // Another tenant sees neither the request nor the attempt.
  await other.agent.get(`/api/v1/payment-attempts/${attempt.id}`).expect(404);
  await db.tx({ userId: stranger, tenantId: other.tenant }, async (client) =>
    assert.equal(
      (
        await client.query('SELECT 1 FROM payment_gateway_requests WHERE attempt_id=$1', [
          attempt.id,
        ])
      ).rowCount,
      0,
    ),
  );
});

test('ADR-106 finance can reconcile a gateway payment and put it on an insurer statement', async () => {
  const a = await actor(buyer);
  const { p } = await unpaid(a);
  const attempt = (await start(a, p.id).expect(201)).body;
  await notify(mock.notice(attempt.reference)).expect(200);
  assert.equal((await read(a, attempt.id)).status, 'SUCCEEDED');
  const finance = await actor(financeUser);
  const ctx = { userId: financeUser, tenantId: finance.tenant, role: 'finance' } as Context;
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  // Called directly and rolled back: finance.test.ts owns the console flag and the statements.
  const undo = new Error('undo');
  await assert.rejects(
    db.tx(ctx, async (client) => {
      const imported = await importSettlement(client, ctx, {
        csv: `provider_reference,amount_minor,currency,paid_at\n${attempt.reference},${p.amountMinor},LAK,${today}T10:00:00+07:00`,
        source: 'paste',
      });
      assert.equal(imported.counts.matched, 1);
      const statement = await createStatement(client, ctx, {
        kind: 'insurer_settlement',
        party: 'demo-a',
        periodStart: today,
        periodEnd: today,
        currency: 'LAK',
      });
      assert.ok(statement.lines.some((line) => line.sourceReference === attempt.reference));
      throw undo;
    }),
    (error) => error === undo,
  );
});

test('ADR-106 the desk and card payments stay on the simulator', async () => {
  const a = await actor(buyer);
  const desk = await unpaid(a);
  const attempt = (await start(a, desk.p.id, { simulated: true }).expect(201)).body;
  assert.equal(attempt.provider, 'demo-simulator');
  await send(a, `/payment-attempts/${attempt.id}/simulate`, { outcome: 'success' }).expect(201);
  const card = await unpaid(a, 'card');
  assert.equal((await start(a, card.p.id).expect(201)).body.provider, 'demo-simulator');
  assert.equal(mock.received.length, 0);
});

test('ADR-106 the mock checks what the partner document says, so the tests mean something', async () => {
  const settings = easyposSettings(env, false)!;
  const make = () => easyposRequest(settings, { reference: easyposReference(), amountKip: 1000 });
  const direct = new EasyposGateway(settings);
  direct.retryDelaysMs = [];
  const code = (expected: string) => (error: { code?: string }) => error.code === expected;
  await direct.create(make());
  const strangerKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  await assert.rejects(
    new EasyposGateway({ ...settings, privateKey: strangerKey }).create(make()),
    code('PAYMENT_PARTNER_SIGNATURE_INVALID'),
  );
  await assert.rejects(
    direct.create({ ...make(), timestamp: new Date(Date.now() - 301_000).toISOString() }),
    code('PAYMENT_PARTNER_TIMESTAMP_STALE'),
  );
  const first = make();
  await direct.create(first);
  await assert.rejects(
    direct.create({ ...make(), idempotencyKey: first.idempotencyKey }),
    code('IDEMPOTENCY_KEY_CONFLICT'),
  );
  await assert.rejects(
    direct.create({ ...make(), nonce: first.nonce }),
    code('PAYMENT_PARTNER_NONCE_REPLAY'),
  );
});

/** An own operations organisation with the finance console on, so no other file's flags are touched. */
async function financeConsole() {
  const tenant = randomUUID(),
    ids = { finance: randomUUID(), admin: randomUUID() };
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Gateway test operations','operations')",
    [tenant],
  );
  for (const [role, id] of Object.entries(ids)) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Gateway test finance')",
      [id, id],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      id,
      tenant,
      role,
    ]);
  }
  for (const flag of ['admin.console', 'finance.console'])
    await db.pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true)',
      [randomUUID(), flag, tenant],
    );
  return { ids, tenant, finance: await actor(ids.finance), admin: await actor(ids.admin) };
}
const notices = async (a: Actor) =>
  (await a.agent.get('/api/v1/admin/finance/payment-notices').expect(200))
    .body as PaymentNoticeList;

test('ADR-107 finance sees why a notice did not settle and closes it once; the trip stays unpaid', async () => {
  const a = await actor(buyer);
  const { finance, admin, ids, tenant } = await financeConsole();
  const { caseId, p } = await unpaid(a);
  const attempt = (await start(a, p.id).expect(201)).body;
  const wrong = mock.notice(attempt.reference, { amount: 1 });
  await notify(wrong).expect(200);
  // A wrong amount is no sign that the traveller paid (ADR-109).
  assert.equal((await read(a, attempt.id)).moneyInReview, null);
  await a.agent.get('/api/v1/admin/finance/payment-notices').expect(404);
  const seen = await notices(admin);
  const x = seen.items.find((n) => n.reference === attempt.reference)!;
  assert.equal(x.reason, 'amount_mismatch');
  assert.equal(x.amountMinor, 100);
  assert.equal(x.expectedMinor, p.amountMinor);
  assert.equal(x.stuck, false);
  assert.equal(x.tripPaid, false);
  assert.ok(x.caseReference);
  const overview = await admin.agent.get('/api/v1/admin/finance/overview').expect(200);
  assert.ok(overview.body.waiting.paymentNotices >= 1);

  const path = `/admin/finance/payment-notices/${x.id}/resolve`;
  await send(admin, path, { resolution: 'no_money_received' }).expect(403);
  await send(finance, path, { resolution: 'mark_paid' }).expect(400);
  await send(finance, `/admin/finance/payment-notices/${randomUUID()}/resolve`, {
    resolution: 'no_money_received',
  }).expect(404);
  const closed = (await send(finance, path, { resolution: 'no_money_received' }).expect(201)).body;
  assert.equal(closed.resolution, 'no_money_received');
  assert.equal(closed.resolvedByName, 'Gateway test finance');
  await send(finance, path, { resolution: 'nothing_owed' }).expect(409);
  assert.equal(await paymentStatus(a, caseId), 'PENDING');

  // The same false notice again changes nothing; the true one still settles.
  await notify(wrong).expect(200);
  const again = (await notices(finance)).items.find((n) => n.id === x.id)!;
  assert.equal(again.resolution, 'no_money_received');
  assert.equal(again.deliveries, 2);
  await notify(mock.notice(attempt.reference)).expect(200);
  assert.equal(await paymentStatus(a, caseId), 'SIMULATED_SUCCEEDED');

  // The database repeats the rules for the runtime role and for the table owner.
  await db.tx({ userId: buyer, tenantId: a.tenant }, async (client) =>
    assert.equal((await client.query('SELECT 1 FROM finance_payment_notices()')).rowCount, 0),
  );
  await assert.rejects(
    db.tx({ userId: ids.admin, tenantId: tenant }, (client) =>
      client.query("SELECT finance_notice_resolve($1,'nothing_owed')", [x.id]),
    ),
    /Only operations finance/,
  );
  for (const change of ['amount_kip=2', "state='MATCHED'", "resolution='nothing_owed'"])
    await assert.rejects(
      db.pool.query(`UPDATE payment_provider_events SET ${change} WHERE id=$1`, [x.id]),
      /immutable|closed once/,
    );
});

test('ADR-107 a notice left open is checked again: it settles, or goes to review', async () => {
  const a = await actor(buyer);
  const { finance, admin } = await financeConsole();
  const leftOpen = async (notice: ReturnType<typeof mock.notice>, age: string) =>
    (
      await db.pool.query(
        `INSERT INTO payment_provider_events(partner_id,reference,bill_id,paid_status,amount_kip,currency,received_at)
         VALUES($1,$2,$3,$4,$5,$6,now()-$7::interval) RETURNING id`,
        [
          notice.partnerId,
          notice.uuid,
          notice.billId,
          notice.paidStatus,
          notice.amount,
          notice.currency,
          age,
        ],
      )
    ).rows[0].id as string;
  const recheck = (by: Actor, id: string) =>
    send(by, `/admin/finance/payment-notices/${id}/recheck`, {});

  // Settling was interrupted: the payment is good, so checking again settles it.
  const good = await unpaid(a);
  const attempt = (await start(a, good.p.id).expect(201)).body;
  const interrupted = await leftOpen(mock.notice(attempt.reference), '20 minutes');
  assert.equal((await notices(finance)).items.find((n) => n.id === interrupted)!.stuck, true);
  await send(finance, `/admin/finance/payment-notices/${interrupted}/resolve`, {
    resolution: 'nothing_owed',
  }).expect(409);
  await recheck(admin, interrupted).expect(403);
  assert.equal(await paymentStatus(a, good.caseId), 'PENDING');
  const after = (await recheck(finance, interrupted).expect(201)).body as PaymentNoticeList;
  assert.ok(!after.items.some((n) => n.id === interrupted));
  assert.equal(await paymentStatus(a, good.caseId), 'SIMULATED_SUCCEEDED');

  // The QR request never finished: after an hour the notice stops waiting for it.
  const cut = await unpaid(a);
  mock.received.length = 0;
  mock.faults.push('lose-reply', 'drop', 'drop');
  await start(a, cut.p.id).expect(503);
  const reference = JSON.parse(mock.received[0].body).uuid;
  const waiting = await leftOpen(mock.notice(reference), '61 minutes');
  await recheck(finance, waiting).expect(201);
  const item = (await notices(finance)).items.find((n) => n.id === waiting)!;
  assert.equal(item.stuck, false);
  assert.equal(item.reason, 'create_unfinished');
  assert.equal(await paymentStatus(a, cut.caseId), 'PENDING');
});

test('ADR-109 a second payment of one code reaches finance; a repeated notice does not', async () => {
  const a = await actor(buyer);
  const { finance } = await financeConsole();
  const { caseId, p } = await unpaid(a);
  const attempt = (await start(a, p.id).expect(201)).body;
  const at = (seconds: number) =>
    mock.notice(attempt.reference, {
      paymentAt: new Date(Date.now() + seconds * 1000).toISOString(),
    });
  const first = at(1),
    second = at(2);
  await notify(first).expect(200);
  await notify(first).expect(200);
  await notify(second).expect(200);
  await notify(second).expect(200);
  assert.deepEqual(await events(attempt.reference), [
    { state: 'SETTLED', reason: null, deliveries: 2 },
    { state: 'REVIEW', reason: 'already_paid', deliveries: 2 },
  ]);
  assert.equal(await paymentStatus(a, caseId), 'SIMULATED_SUCCEEDED');
  const item = (await notices(finance)).items.find((n) => n.reference === attempt.reference)!;
  assert.equal(item.reason, 'already_paid');
  assert.equal(item.tripPaid, true);

  // Two payments at the same moment: one settles, the other still reaches finance.
  const both = await unpaid(a);
  const next = (await start(a, both.p.id).expect(201)).body;
  await Promise.all(
    [1, 2].map((s) =>
      notify(
        mock.notice(next.reference, { paymentAt: new Date(Date.now() + s * 1000).toISOString() }),
      ).expect(200),
    ),
  );
  const got = await events(next.reference);
  assert.deepEqual(got.map((e) => e.state).sort(), ['REVIEW', 'SETTLED']);
  assert.equal(got.find((e) => e.state === 'REVIEW')!.reason, 'already_paid');

  // Notices without a readable time cannot be told apart, so they count as one.
  const plain = await unpaid(a);
  const third = (await start(a, plain.p.id).expect(201)).body;
  for (let i = 0; i < 2; i++)
    await notify(mock.notice(third.reference, { paymentAt: null })).expect(200);
  assert.deepEqual(await events(third.reference), [
    { state: 'SETTLED', reason: null, deliveries: 2 },
  ]);
});

test('ADR-109 the traveller is told that late money is checked, then returned or not received', async () => {
  const a = await actor(buyer);
  const other = await actor(stranger);
  const { finance } = await financeConsole();
  const { caseId, p } = await unpaid(a);
  const late = async () => {
    const attempt = (await start(a, p.id).expect(201)).body;
    await db.pool.query('UPDATE payment_attempts SET expires_at=created_at WHERE id=$1', [
      attempt.id,
    ]);
    assert.equal((await read(a, attempt.id)).status, 'EXPIRED');
    await notify(
      mock.notice(attempt.reference, {
        paymentAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      }),
    ).expect(200);
    return attempt;
  };
  const close = async (reference: string, resolution: string) => {
    const x = (await notices(finance)).items.find((n) => n.reference === reference)!;
    await send(finance, `/admin/finance/payment-notices/${x.id}/resolve`, { resolution }).expect(
      201,
    );
  };
  const one = await late();
  assert.equal((await read(a, one.id)).moneyInReview, 'checking');
  assert.equal(await paymentStatus(a, caseId), 'PENDING');
  // Another tenant learns nothing, even by asking the database with the payment's id.
  await db.tx({ userId: stranger, tenantId: other.tenant }, async (client) =>
    assert.equal(
      (await client.query('SELECT payment_money_in_review($1) AS x', [p.id])).rows[0].x,
      null,
    ),
  );
  // ADR-111: nor does someone in this tenant who neither owns the case nor prepares or submits.
  const asked = (userId: string) =>
    db.tx(
      { userId, tenantId: a.tenant },
      async (client) =>
        (await client.query('SELECT payment_money_in_review($1) AS x', [p.id])).rows[0].x,
    );
  assert.equal(await asked(buyer), 'checking');
  assert.equal(await asked(stranger), null);
  await close(one.reference, 'no_money_received');
  assert.equal((await read(a, one.id)).moneyInReview, null);

  const two = await late();
  await close(two.reference, 'refund_pending_provider');
  // The next code of the same payment keeps the message, and the case shows it too.
  const three = (await start(a, p.id).expect(201)).body;
  assert.equal(three.moneyInReview, 'refund');
  const shown = (await a.agent.get(`/api/v1/cases/${caseId}`).expect(200)).body;
  assert.equal(shown.payments[0].attempts[0].moneyInReview, 'refund');
});

test('ADR-110 an agency pays for its group by scanning the gateway QR; the notice settles it once', async () => {
  const tenant = randomUUID(),
    submitter = randomUUID(),
    preparer = randomUUID();
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Gateway test agency','operator')",
    [tenant],
  );
  for (const [id, role] of [
    [submitter, 'submitter'],
    [preparer, 'preparer'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Gateway test agency user')",
      [id, id],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      id,
      tenant,
      role,
    ]);
  }
  await db.pool.query(
    "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'group.checkout',$2,true)",
    [randomUUID(), tenant],
  );
  const a = await actor(submitter);
  assert.equal((await a.agent.get('/api/v1/me').expect(200)).body.laoQrGateway, true);
  const draft = async () =>
    (
      await send(a, '/cases', {
        kind: 'group',
        destination: 'Luang Prabang',
        startDate: '2026-12-01',
        endDate: '2026-12-05',
        travellers: [1, 2].map((n) => ({
          name: `Synthetic Group Traveller ${n}`,
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-' + randomUUID().slice(0, 8),
          gender: 'F',
        })),
        itinerary: [],
      }).expect(201)
    ).body as CaseDetail;
  const pay = (d: CaseDetail, extra = {}, by = a) =>
    send(by, `/group-checkout/cases/${d.id}/pay`, {
      expectedVersion: d.version,
      productId: 'gold-demo',
      insurerId: 'demo-a',
      method: 'lao_qr',
      attested: true,
      termsAccepted: true,
      idempotencyKey: randomUUID(),
      ...extra,
    });
  const read = async (id: string) =>
    (await a.agent.get(`/api/v1/cases/${id}`).expect(200)).body as CaseDetail;

  const group = await draft();
  await pay(group, {}, await actor(preparer)).expect(403);
  const waiting = (await pay(group).expect(201)).body as CaseDetail;
  const [attempt] = waiting.payments[0].attempts;
  assert.equal(waiting.payments[0].status, 'PENDING');
  assert.equal(attempt.provider, 'easypos-sandbox');
  assert.match(attempt.qrPayload!, /^MOCK-LAOQR\|/);
  assert.equal(JSON.parse(mock.received[0].body).amount * 100, waiting.payments[0].chargeMinor);
  assert.equal(waiting.verification.length, 0, 'no certificate before the money');
  // Asking again shows the same QR and calls nobody.
  const same = (await pay(group).expect(201)).body as CaseDetail;
  assert.deepEqual(
    same.payments[0].attempts.map((x) => x.id),
    [attempt.id],
  );
  assert.equal(mock.received.length, 1);
  // A wrong amount pays nothing; the true notice pays once.
  await notify(mock.notice(attempt.reference, { amount: 1 })).expect(200);
  assert.equal((await read(group.id)).payments[0].status, 'PENDING');
  await Promise.all([1, 2].map(() => notify(mock.notice(attempt.reference)).expect(200)));
  const paid = await read(group.id);
  assert.equal(paid.payments[0].status, 'SIMULATED_SUCCEEDED');
  assert.equal(paid.insuranceStage, 'PAID_AWAITING_INSURER');
  assert.equal(paid.bind, null);
  const ready = (await send(a, `/cases/${group.id}/verification-handles`, {}).expect(201)).body;
  assert.equal(ready.verification.length, 2);

  // No answer: the same request is finished by the next press, also with the same key.
  const slow = await draft();
  const key = { idempotencyKey: randomUUID() };
  mock.received.length = 0;
  mock.faults.push('drop', 'drop', 'drop');
  await pay(slow, key).expect(503);
  const resumed = (await pay(slow, key).expect(201)).body as CaseDetail;
  assert.equal(resumed.payments[0].attempts.length, 1);
  assert.ok(resumed.payments[0].attempts[0].qrPayload);
  assert.equal(new Set(mock.received.map((r) => r.body)).size, 1);

  // Refused: the attempt fails, and card still answers at once on the simulator.
  const refused = await draft();
  mock.faults.push({ status: 403, body: { success: false, code: 'PAYMENT_PARTNER_IP_DENIED' } });
  await pay(refused).expect(502);
  const byCard = (await pay(refused, { method: 'card' }).expect(201)).body as CaseDetail;
  assert.equal(byCard.payments[0].status, 'SIMULATED_SUCCEEDED');
  assert.deepEqual(
    byCard.payments[0].attempts.map((x) => x.provider),
    ['demo-simulator', 'easypos-sandbox'],
  );
  assert.equal(byCard.verification.length, 2);
});
