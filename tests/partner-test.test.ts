// Partner test mode on staging (ADR-108): a production build that keeps every production
// protection and runs only the simulated purchase, so the EASYPOS sandbox can be tested. The
// gateway here is the local mock; nothing reaches EASYPOS and no money moves.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import pg from 'pg';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { Auth } from '../server/auth.js';
import { loadConfig, demonstration, partnerTestMode, serverMode } from '../server/config.js';
import { easyposSettings } from '../server/easypos.js';
import { Integrations } from '../server/integrations.js';
import { mockEasypos } from '../scripts/mock-easypos.js';
import { useFixtureClock } from './fixtureClock.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const mock = mockEasypos({
  publicKey: createPublicKey(privateKey),
  partnerId: 'TESTPARTNER',
  merchantId: 'TESTMERCHANT',
});
const origin = 'https://staging.example.invalid',
  noticeAddress = '192.0.2.20',
  login = 'eti_partner_test_' + randomBytes(4).toString('hex'),
  buyer = randomUUID(),
  tenant = randomUUID();
let owner: pg.Pool, app: INestApplication | undefined;

before(async () => {
  const local = loadConfig();
  if (local.production || !['localhost', '127.0.0.1'].includes(new URL(local.databaseUrl).hostname))
    throw new Error('Tests require an isolated local synthetic database.');
  owner = new pg.Pool({ connectionString: local.databaseUrl, max: 2 });
  // As on staging: the API signs in with a login that owns nothing (bootstrap-roles.sql).
  const password = randomBytes(16).toString('hex');
  await owner.query(
    `CREATE ROLE ${login} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`,
  );
  await owner.query(`GRANT etravel_runtime TO ${login}`);
  await owner.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Partner test traveller','individual')",
    [tenant],
  );
  await owner.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'https://identity.example.invalid',$2,'Partner test traveller')",
    [buyer, buyer],
  );
  await owner.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'customer')", [
    buyer,
    tenant,
  ]);
  const url = new URL(local.databaseUrl);
  url.username = login;
  url.password = password;
  app = await createApp({
    ...local,
    databaseUrl: url.href,
    origin,
    production: true,
    partnerTest: true,
    devLogin: false,
    demoWorkflows: true,
    trustProxyHops: 1,
    clientIpHeader: 'do-connecting-ip',
    paymentGateway: easyposSettings(
      {
        PAYMENT_GATEWAY: 'easypos-sandbox',
        EASYPOS_BASE_URL: await mock.listen(),
        EASYPOS_PARTNER_ID: 'TESTPARTNER',
        EASYPOS_MERCHANT_ID: 'TESTMERCHANT',
        EASYPOS_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
        EASYPOS_WEBHOOK_IPS: noticeAddress,
      },
      false,
    ),
  });
  useFixtureClock(app);
});
after(async () => {
  await app?.close();
  await mock.close();
  await owner.query(`DROP ROLE IF EXISTS ${login}`);
  await owner.end();
});

test('ADR-108 the switch works only in a production build named staging, with nothing live', () => {
  const staging = { ETRAVEL_ENVIRONMENT: 'staging', STAGING_PARTNER_TEST: 'true' };
  assert.equal(partnerTestMode(staging, true), true);
  assert.equal(partnerTestMode({ ETRAVEL_ENVIRONMENT: 'staging' }, true), false);
  assert.equal(partnerTestMode({ STAGING_PARTNER_TEST: 'false' }, false), false);
  for (const [env, production] of [
    [staging, false],
    [{ STAGING_PARTNER_TEST: 'true' }, true],
    [{ ...staging, ETRAVEL_ENVIRONMENT: 'production' }, true],
    [{ ...staging, ETRAVEL_LIVE_INTEGRATIONS: 'otp.sms' }, true],
    [{ ...staging, STAGING_PARTNER_TEST: 'yes' }, true],
  ] as const)
    assert.throws(() => partnerTestMode(env, production), /STAGING_PARTNER_TEST/);

  // Production without the switch stays as it was, even with a hand-built configuration.
  const production = { production: true, demoWorkflows: true };
  assert.equal(demonstration(production), false);
  assert.equal(serverMode(production), 'live');
  const modes = new Integrations({
    ...production,
    partnerTest: true,
    integrations: { live: [], contracts: [] },
  })
    .view()
    .items.filter((i) => i.mode === 'synthetic')
    .map((i) => i.name);
  // Beyond production's own synthetic records, only purchase and bind are simulated.
  assert.deepEqual(modes.sort(), [
    'insurer.bind',
    'maps',
    'payment.collect',
    'payment.refund',
    'payment.settlement',
  ]);
});

test('ADR-108 staging sells a synthetic trip by LaoQR and settles it on the gateway notice', async () => {
  const http = app!.getHttpServer();
  const live = (await request(http).get('/api/v1/health/live').expect(200)).body;
  assert.equal(live.mode, 'demonstration');
  assert.equal(live.noCoverage, true);
  assert.equal((await request(http).get('/api/v1/catalogue').expect(200)).body.synthetic, true);
  // Production protections stay: no development sign-in, Secure cookie, one exact origin.
  await request(http)
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: buyer })
    .expect((r) => assert.ok([403, 404].includes(r.status), String(r.status)));
  const cookies: { name: string; value: string; secure?: boolean }[] = [];
  const { csrf } = await app!.get(Auth).session(buyer, {
    cookie: (name: string, value: string, options: { secure?: boolean }) =>
      cookies.push({ name, value, secure: options.secure }),
  } as never);
  assert.equal(cookies[0].secure, true);
  const cookie = `${cookies[0].name}=${cookies[0].value}`;
  const send = (path: string, body: object, from = origin) =>
    request(http)
      .post('/api/v1' + path)
      .set('Cookie', cookie)
      .set('Origin', from)
      .set('X-CSRF-Token', csrf)
      .send(body);
  await send('/cases', {}, 'https://other.example.invalid').expect(403);

  const made = (
    await send('/cases', {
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
  await send(`/cases/${made.id}/submit`, {
    expectedVersion: made.version,
    idempotencyKey: randomUUID(),
    attested: true,
  }).expect(201);
  const quote = (
    await send(`/cases/${made.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-a' }).expect(
      201,
    )
  ).body.quotes[0];
  await send(`/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(`/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'lao_qr',
    }).expect(201)
  ).body;
  const attempt = (
    await send(`/payments/${payment.id}/attempts`, { idempotencyKey: randomUUID() }).expect(201)
  ).body;
  assert.equal(attempt.provider, 'easypos-sandbox');

  // The edge header decides who sent the notice; X-Forwarded-For cannot.
  const notify = (address: string) =>
    request(http)
      .post('/api/v1/payments/webhooks/easypos')
      .set('do-connecting-ip', address)
      .set('X-Forwarded-For', noticeAddress)
      .send(mock.notice(attempt.reference));
  await notify('198.51.100.7').expect(403);
  await notify(noticeAddress).expect(200);
  const paid = await request(http)
    .get(`/api/v1/payment-attempts/${attempt.id}`)
    .set('Cookie', cookie)
    .expect(200);
  assert.equal(paid.body.status, 'SUCCEEDED');
  assert.equal(paid.body.synthetic, true);
});
