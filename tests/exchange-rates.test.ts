import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import type { Role } from '../shared/contracts.js';
import {
  defaultExchangeRates,
  exchangeRatesSchema,
  needsSecondApprover,
  type PublicExchangeRates,
  type SettingVersion,
} from '../shared/settings.js';
import {
  formatForeign,
  formatLak,
  fromLak,
  lakEquivalents,
  parseAmount,
  toLakMinor,
  type LakRates,
} from '../shared/money.js';
import { gopReviewTier } from '../shared/gop.js';
import { syntheticRuleDefaults, type GopThresholds } from '../shared/rules.js';

// LAK base currency and published exchange rates (ADR-071, migration 062). Kip is stored for
// every amount; USD, THB and CNY (RMB) are indicative figures at the approved rates.

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const operations = user(2900);
const admin = 2901,
  staff = 2902,
  secondAdmin = 2903,
  finance = 2904;
const flagIds: string[] = [];
before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
});
after(async () => {
  if (flagIds.length)
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [flagIds]);
  await app?.close();
});
async function flagOn(tenantId: string, flag = 'admin.settings') {
  // One rule per role: settings.test.ts and rules.test.ts own the tenant-wide rules of this
  // tenant and delete them when they finish.
  for (const role of ['admin', 'staff', 'finance']) {
    const id = randomUUID();
    flagIds.push(id);
    await db.pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,role,enabled) VALUES($1,$2,$3,$4,true) ON CONFLICT DO NOTHING',
      [id, flag, tenantId, role],
    );
  }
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
    role: body.role as Role,
    flags: body.flags as Record<string, boolean>,
  };
}
type Actor = Awaited<ReturnType<typeof actor>>;
const send = (a: Actor, method: 'post' | 'put', path: string, body: unknown = {}) =>
  a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);

const rates: LakRates = { USD: 21500, THB: 640, CNY: 3000 };

test('money: kip is the base; conversions are indicative and need a rate', () => {
  // LAK 1,075,000 (minor units of 1/100 kip).
  const minor = 107_500_000;
  assert.equal(formatLak(minor), 'LAK 1,075,000');
  assert.equal(fromLak(minor, 'USD', rates), 50);
  assert.equal(fromLak(minor, 'THB', rates), 1679.69);
  assert.equal(fromLak(minor, 'CNY', rates), 358.33);
  assert.equal(fromLak(minor, 'USD', { ...rates, USD: null }), null);
  assert.equal(toLakMinor(50, 'USD', rates), minor);
  assert.deepEqual(
    lakEquivalents(minor, rates).map((x) => x.text),
    ['USD 50.00', 'THB 1,680', 'CNY 358.33'],
  );
  assert.deepEqual(lakEquivalents(minor, { USD: null, THB: null, CNY: null }), []);
  assert.equal(formatForeign(3.2, 'USD'), 'USD 3.20');
  // Typed amounts: whole kip with separators; two decimals for an older USD amount.
  assert.equal(parseAmount('15,000,000', 'LAK'), 1_500_000_000);
  assert.equal(parseAmount('15 000 000', 'LAK'), 1_500_000_000);
  assert.equal(parseAmount('1500.5', 'LAK'), null);
  assert.equal(parseAmount('1200.50', 'USD'), 120_050);
  assert.equal(parseAmount('abc', 'USD'), null);
});

test('contract: rates are kip per unit, need a source and date, and need a second approver', () => {
  assert.equal(needsSecondApprover('exchange_rates'), true);
  assert.deepEqual(exchangeRatesSchema.parse(defaultExchangeRates), defaultExchangeRates);
  const ok = { rates, source: 'Bank of the Lao PDR reference rate', effectiveOn: '2026-12-07' };
  assert.deepEqual(exchangeRatesSchema.parse(ok), { ...ok, cadence: 'daily' });
  assert.equal(
    exchangeRatesSchema.parse({ ...ok, rates: { ...rates, THB: null } }).rates.THB,
    null,
  );
  for (const bad of [
    { ...ok, source: '' },
    { ...ok, effectiveOn: null },
    { ...ok, rates: { ...rates, USD: 0 } },
    { ...ok, rates: { ...rates, USD: -1 } },
    { ...ok, rates: { ...rates, USD: 21500.12345 } },
    { ...ok, rates: { ...rates, EUR: 25000 } },
    { ...ok, extra: true },
  ])
    assert.equal(exchangeRatesSchema.safeParse(bad).success, false, JSON.stringify(bad));
});

test('GOP review tier: kip thresholds; a legacy USD rule converts at the published rate', () => {
  const lak = syntheticRuleDefaults.gop_thresholds; // LAK 10 million / 100 million
  assert.equal(lak.currency, 'LAK');
  assert.equal(gopReviewTier(lak, 500_000_000), 'standard'); // LAK 5 million
  assert.equal(gopReviewTier(lak, 2_500_000_000), 'review'); // LAK 25 million
  assert.equal(gopReviewTier(lak, 10_000_000_000), 'senior'); // LAK 100 million
  const usd: GopThresholds = {
    ...lak,
    currency: 'USD',
    autoReviewBelow: 500,
    seniorReviewAbove: 5000,
  };
  // USD 500 at 21,500 = LAK 10,750,000; LAK 5 million is below it.
  assert.equal(gopReviewTier(usd, 500_000_000, 'LAK', 21500), 'standard');
  assert.equal(gopReviewTier(usd, 2_500_000_000, 'LAK', 21500), 'review');
  // No published rate: the request goes to senior review rather than guessing.
  assert.equal(gopReviewTier(usd, 500_000_000, 'LAK', null), 'senior');
  // An older USD request under a kip rule converts the other way.
  assert.equal(gopReviewTier(lak, 20_000, 'USD', 21500), 'standard'); // USD 200 = LAK 4.3 million
});

test('exchange rates: signed-out read, four-eyes approval, audited, served publicly', async () => {
  await flagOn(operations);
  const anon = request(app.getHttpServer());
  const a = await actor(admin),
    s = await actor(staff),
    f = await actor(finance);
  const before = (await anon.get('/api/v1/settings/exchange-rates').expect(200))
    .body as PublicExchangeRates;
  assert.equal(before.base, 'LAK');
  // Only admins write; staff cannot draft.
  await send(s, 'post', '/admin/settings/versions', { section: 'exchange_rates' }).expect(403);
  const draft = (
    await send(a, 'post', '/admin/settings/versions', { section: 'exchange_rates' }).expect(201)
  ).body as SettingVersion;
  const body = { rates, source: 'Bank of the Lao PDR reference rate', effectiveOn: '2026-12-07' };
  // A rate without its source is refused.
  await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
    body: { ...body, source: null },
    expectedRevision: draft.revision,
  }).expect(400);
  const edited = (
    await send(a, 'put', `/admin/settings/versions/${draft.id}`, {
      body,
      expectedRevision: draft.revision,
    }).expect(200)
  ).body as SettingVersion;
  // Four-eyes: the author can neither publish alone nor approve.
  await send(a, 'post', `/admin/settings/versions/${draft.id}/publish`).expect(403);
  await send(a, 'post', `/admin/settings/versions/${edited.id}/submit`).expect(201);
  await send(a, 'post', `/admin/settings/versions/${draft.id}/decision`, {
    approve: true,
  }).expect(403);
  const approved = (
    await send(f, 'post', `/admin/settings/versions/${draft.id}/decision`, {
      approve: true,
    }).expect(201)
  ).body as SettingVersion;
  assert.equal(approved.status, 'approved');
  const pub = (await anon.get('/api/v1/settings/exchange-rates').expect(200))
    .body as PublicExchangeRates;
  assert.deepEqual(
    { rates: pub.rates, source: pub.source, effectiveOn: pub.effectiveOn, base: pub.base },
    { ...body, base: 'LAK' },
  );
  assert.equal(pub.version, approved.version);
  const audit = (
    await db.pool.query(
      'SELECT action FROM admin_audit_events WHERE setting_version_id=$1 ORDER BY created_at',
      [draft.id],
    )
  ).rows.map((r) => r.action);
  for (const action of ['settings.draft_created', 'settings.submitted', 'settings.approved'])
    assert.ok(audit.includes(action), action);
});

test('GOP thresholds: a draft copied from a USD version becomes kip; USD cannot be saved', async () => {
  const a = await actor(admin);
  await flagOn(operations, 'rules.config');
  const usd = {
    ...syntheticRuleDefaults.gop_thresholds,
    currency: 'USD',
    autoReviewBelow: 500,
    seniorReviewAbove: 5000,
  };
  // A version approved before ADR-071, written as the owner (the API no longer writes USD).
  const legacy = randomUUID();
  await db.pool.query(
    `INSERT INTO rule_set_versions(id,tenant_id,kind,version,body,created_by)
     VALUES($1,$2,'gop_thresholds',
      (SELECT coalesce(max(version),0)+1 FROM rule_set_versions WHERE kind='gop_thresholds' AND tenant_id=$2),
      $3,$4)`,
    [legacy, operations, JSON.stringify(usd), user(admin)],
  );
  const copy = (
    await send(a, 'post', '/admin/rules', { kind: 'gop_thresholds', fromVersionId: legacy }).expect(
      201,
    )
  ).body as { id: string; revision: number; body: GopThresholds };
  // Converted at the published USD rate (21,500 from the test above), rounded to whole kip.
  assert.equal(copy.body.currency, 'LAK');
  assert.equal(copy.body.autoReviewBelow, 10_750_000);
  assert.equal(copy.body.seniorReviewAbove, 107_500_000);
  const refused = await send(a, 'put', `/admin/rules/${copy.id}`, {
    body: usd,
    expectedRevision: copy.revision,
  }).expect(422);
  assert.equal(refused.body.error.code, 'CURRENCY_LAK');
});
