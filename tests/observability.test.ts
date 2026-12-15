import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { identityUnavailable } from '../server/auth.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import {
  configureLogging,
  errorClass,
  errorCode,
  log,
  metrics,
  metricsToken,
  scrub,
} from '../server/observability.js';

// Provider-neutral observability (ADR-048): JSON log lines with an allow-list and
// redaction, request id propagation, and a token-protected Prometheus endpoint whose route
// label is always a template.

let app: INestApplication, dark: INestApplication;
const origin = 'http://127.0.0.1:5180';
const token = 'synthetic-metrics-token-' + 'x'.repeat(24);
const lines: string[] = [];
let restore: () => void;
// Synthetic sensitive values that must never reach a log line.
const secrets = {
  email: 'jane.traveller@example.com',
  passport: 'P1234567',
  mrz: 'P<LAOSOUKSAVANH<<JANE<<<<<<<<<<<<<<<<<<<<<<<',
  token: 'tok_' + 'A1b2C3d4'.repeat(6),
  phone: '+856 20 5555 1234',
};
before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  restore = configureLogging({ level: 'debug', write: (line) => lines.push(line) });
  app = await createApp({ ...config, origin, devLogin: true, metricsToken: token });
  dark = await createApp({ ...config, origin, devLogin: true, metricsToken: undefined });
});
after(async () => {
  restore?.();
  await app?.close();
  await dark?.close();
});
const parsed = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
const accessFor = (requestId: string) =>
  parsed().find((l) => l.event === 'http.request' && l.requestId === requestId);
/**
 * A dedicated traveller with exactly one customer membership. The seeded user(1) also holds a
 * preparer membership, so its sign-in role depends on which membership the database returns.
 */
async function newTraveller() {
  const id = randomUUID();
  const { pool } = app.get(Database);
  await pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1::uuid,'local-development',$1::text,'Observability test traveller')",
    [id],
  );
  await pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
    id,
    '00000000-0000-4000-8000-000000000101',
    'customer',
  ]);
  return id;
}

test('an unreachable sign-in broker logs why, and still answers 503 (retest R4)', () => {
  const captured: string[] = [];
  const back = configureLogging({ level: 'debug', write: (l) => captured.push(l) });
  const tls = Object.assign(new Error('self-signed'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' });
  try {
    assert.throws(
      () => identityUnavailable(new TypeError('fetch failed', { cause: tls })),
      (e: unknown) => (e as { getStatus(): number }).getStatus() === 503,
    );
  } finally {
    back();
  }
  const line = JSON.parse(captured[0]);
  assert.equal(line.event, 'identity.discovery_failed');
  assert.equal(line.code, 'SELF_SIGNED_CERT_IN_CHAIN');
  assert.match(line.reason, /^untrusted_certificate/);
});

test('ADR-048: log fields are allow-listed and string values are scrubbed', () => {
  const captured: string[] = [];
  const back = configureLogging({ level: 'debug', write: (l) => captured.push(l) });
  try {
    log('info', 'test.event', {
      requestId: 'not-a-uuid',
      body: { email: secrets.email },
      email: secrets.email,
      authorization: 'Bearer ' + secrets.token,
      reason: `${secrets.email} ${secrets.passport} ${secrets.mrz} Bearer ${secrets.token} ${secrets.phone}`,
      status: 200,
    });
    log('debug', 'Bad Event Name!', {});
  } finally {
    back();
  }
  const [line, bad] = captured.map((l) => JSON.parse(l));
  assert.equal(line.level, 'info');
  assert.equal(line.event, 'test.event');
  assert.ok(!Number.isNaN(Date.parse(line.time)));
  assert.equal(line.requestId, '[REDACTED]');
  assert.equal(line.body, '[REDACTED]');
  assert.equal(line.email, '[REDACTED]');
  assert.equal(line.authorization, '[REDACTED]');
  assert.equal(line.status, 200);
  assert.equal(bad.event, 'invalid_event');
  for (const value of Object.values(secrets)) assert.ok(!captured.join('\n').includes(value));
  assert.equal(scrub('route /api/v1/cases/:id'), 'route /api/v1/cases/:id');
  // Only the class name and a code shape survive; the message never does.
  const dbError = Object.assign(new Error(`duplicate ${secrets.email}`), { code: '23505' });
  assert.equal(errorClass(dbError), 'Error');
  assert.equal(errorCode(dbError), '23505');
  assert.equal(errorCode({ code: secrets.email }), 'UNKNOWN');
  assert.equal(metricsToken('short'), undefined);
  assert.equal(metricsToken(token), token);
});

test('ADR-048: a pseudonym that starts with digits is kept whole; any other actor is redacted', () => {
  const captured: string[] = [];
  const back = configureLogging({ level: 'debug', write: (l) => captured.push(l) });
  try {
    log('info', 'test.actor', { actor: '12345678901234d6' });
    log('info', 'test.actor', { actor: secrets.phone });
  } finally {
    back();
  }
  const [digits, phone] = captured.map((l) => JSON.parse(l));
  assert.equal(digits.actor, '12345678901234d6');
  assert.equal(phone.actor, '[REDACTED]');
});

test('ADR-048: requests with personal data in query, body and path log none of it', async () => {
  const server = app.getHttpServer();
  const query = `email=${encodeURIComponent(secrets.email)}&passport=${secrets.passport}&token=${secrets.token}`;
  const a = await request(server).get(`/api/v1/catalogue?${query}`).expect(200);
  const b = await request(server)
    .post(`/api/v1/auth/dev?${query}`)
    .set('Origin', origin)
    .set('Authorization', 'Bearer ' + secrets.token)
    .set('Cookie', `etravel_session=${secrets.token}`)
    .send({ userId: 'nope', email: secrets.email, passport: secrets.passport, mrz: secrets.mrz });
  assert.equal(b.status, 400);
  const c = await request(server)
    .get(`/api/v1/no-such-route/${encodeURIComponent(secrets.email)}/${secrets.passport}?${query}`)
    .expect(404);
  const all = lines.join('\n');
  for (const line of lines) JSON.parse(line); // every line is one JSON object
  for (const value of [...Object.values(secrets), encodeURIComponent(secrets.email), 'example.com'])
    assert.ok(!all.includes(value), `log must not contain ${value}`);
  const access = accessFor(a.headers['x-request-id'])!;
  assert.equal(access.route, '/api/v1/catalogue');
  assert.equal(access.method, 'GET');
  assert.equal(access.status, 200);
  assert.equal(typeof access.durationMs, 'number');
  assert.equal(accessFor(b.headers['x-request-id'])!.status, 400);
  const unmatched = accessFor(c.headers['x-request-id'])!;
  assert.equal(unmatched.route, 'unmatched');
  assert.ok(String(unmatched.path).startsWith('/api/v1/no-such-route/'));
  assert.ok(!String(unmatched.path).includes('?'));
});

test('ADR-048: x-request-id is kept only when it is a UUID', async () => {
  const server = app.getHttpServer();
  const incoming = randomUUID();
  const kept = await request(server).get('/api/v1/health/live').set('x-request-id', incoming);
  assert.equal(kept.headers['x-request-id'], incoming);
  assert.equal(accessFor(incoming)?.route, '/api/v1/health/live');
  const forged = await request(server)
    .get('/api/v1/health/live')
    .set('x-request-id', `${secrets.email} {"level":"error"}`);
  const replaced = forged.headers['x-request-id'];
  assert.match(replaced, /^[0-9a-f-]{36}$/);
  assert.ok(accessFor(replaced));
  assert.ok(!lines.join('\n').includes(secrets.email));
  const fresh = await request(server).get('/api/v1/health/live');
  assert.notEqual(fresh.headers['x-request-id'], replaced);
});

test('ADR-048: access lines carry role and a pseudonym, never the user or tenant id', async () => {
  const traveller = await newTraveller();
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: traveller })
    .expect(201);
  const me = await agent.get('/api/v1/me').expect(200);
  const line = accessFor(me.headers['x-request-id'])!;
  assert.equal(line.role, me.body.role);
  assert.match(String(line.actor), /^[0-9a-f]{16}$/);
  const all = lines.join('\n');
  assert.ok(!all.includes(traveller));
  assert.ok(!all.includes(me.body.tenantId));
  // Different from the pilot analytics pseudonym, so logs cannot be joined to pilot_events.
  const { Pseudonymiser } = await import('../server/pilot.js');
  assert.ok(!new Pseudonymiser(loadConfig().key).actor(traveller).startsWith(String(line.actor)));
});

test('ADR-048: health endpoints report build and readiness without internal detail', async () => {
  const server = app.getHttpServer();
  const live = await request(server).get('/api/v1/health/live').expect(200);
  assert.equal(live.body.status, 'ok');
  assert.equal(live.body.noCoverage, true);
  assert.equal(live.body.version, '0.1.0');
  // S11 (ADR-097): the public probe does not name the commit; metrics (token) still do.
  assert.equal(live.body.gitSha, undefined);
  assert.deepEqual(Object.keys(live.body).sort(), ['mode', 'noCoverage', 'status', 'version']);
  const ready = await request(server).get('/api/v1/health/ready').expect(200);
  assert.deepEqual(ready.body, { status: 'ok' });
});

test('ADR-048: metrics are 404 without a token, 401 with a wrong one, 200 with the right one', async () => {
  const off = await request(dark.getHttpServer())
    .get('/api/v1/metrics')
    .set('Authorization', 'Bearer ' + token)
    .expect(404);
  assert.equal(off.body.error.statusCode, 404);
  const server = app.getHttpServer();
  await request(server).get('/api/v1/metrics').expect(401);
  await request(server)
    .get('/api/v1/metrics')
    .set('Authorization', 'Bearer ' + token.slice(0, -1) + 'y')
    .expect(401);
  await request(server).get('/api/v1/metrics').set('Authorization', token).expect(401);
  // A request to a route with an id, so the label can be checked.
  const id = randomUUID();
  await request(server).get(`/api/v1/cases/${id}`).expect(401);
  const ok = await request(server)
    .get('/api/v1/metrics')
    .set('Authorization', 'Bearer ' + token)
    .expect(200);
  assert.match(ok.headers['content-type'], /^text\/plain; version=0\.0\.4/);
  const text = ok.text;
  assert.match(
    text,
    /^http_requests_total\{method="GET",route="\/api\/v1\/cases\/:id",status_class="4xx"\} \d+$/m,
  );
  assert.match(
    text,
    /^http_request_duration_seconds_bucket\{method="GET",route="\/api\/v1\/catalogue",le="\+Inf"\} \d+$/m,
  );
  assert.match(
    text,
    /^http_requests_total\{method="GET",route="unmatched",status_class="4xx"\} \d+$/m,
  );
  // The deployed commit is read here, behind the token (S11, ADR-097).
  assert.match(text, /^etravel_build_info\{version="0\.1\.0",git_sha="[^"]+"\} 1$/m);
  assert.ok(!text.includes(id), 'raw ids never become labels');
  assert.ok(!text.includes('no-such-route'));
  assert.ok(!text.includes(secrets.passport));
  for (const series of [
    'process_uptime_seconds ',
    'process_resident_memory_bytes ',
    'nodejs_eventloop_lag_seconds{quantile="0.99"} ',
    'db_pool_connections{state="total"} ',
    'db_pool_connections{state="waiting"} ',
    'etravel_build_info{version="0.1.0",',
    '# TYPE etravel_payment_attempts_started_total counter',
    '# TYPE etravel_payment_callbacks_total counter',
    '# TYPE etravel_payment_callback_lag_seconds histogram',
    '# TYPE etravel_otp_sends_total counter',
    '# TYPE etravel_uploads_received_total counter',
    '# TYPE etravel_sos_alerts_total counter',
    '# TYPE etravel_flag_resolution_errors_total counter',
  ])
    assert.ok(text.includes(series), `metrics include ${series}`);
  // Every route label is a template or a fixed placeholder, never a concrete id.
  for (const match of text.matchAll(/route="([^"]*)"/g))
    assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}/i.test(match[1]), match[1]);
});

test('ADR-048: domain counters move at their code points (SOS alert refused while off)', async () => {
  const traveller = await newTraveller();
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: traveller })
    .expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  const before = metrics.sosAlerts.value({ result: 'refused_flag_off' });
  const refused = await agent
    .post('/api/v1/sos/alerts')
    .set('Origin', origin)
    .set('X-CSRF-Token', body.csrf)
    .send({})
    .expect(403);
  assert.equal(refused.body.error.code, 'LIVE_ALERT_OFF');
  assert.equal(metrics.sosAlerts.value({ result: 'refused_flag_off' }), before + 1);
  const scraped = await request(app.getHttpServer())
    .get('/api/v1/metrics')
    .set('Authorization', 'Bearer ' + token)
    .expect(200);
  assert.match(scraped.text, /^etravel_sos_alerts_total\{result="refused_flag_off"\} [1-9]\d*$/m);
});

test('ADR-048: database failures answer without detail and log only class and code', async () => {
  const database = dark.get(Database);
  const original = database.tx.bind(database);
  const failure = () =>
    Object.assign(new Error(`connect failed for ${secrets.email} at db.internal:5432`), {
      code: 'ECONNREFUSED',
    });
  database.tx = async () => {
    throw failure();
  };
  try {
    const server = dark.getHttpServer();
    const ready = await request(server).get('/api/v1/health/ready').expect(503);
    assert.deepEqual(ready.body, { status: 'unavailable' });
    const crashed = await request(server).get('/api/v1/auth/actors').expect(500);
    assert.equal(crashed.body.error.code, 'INTERNAL_ERROR');
    assert.ok(!JSON.stringify(crashed.body).includes('db.internal'));
    const failed = parsed().find(
      (l) => l.event === 'request.failed' && l.requestId === crashed.headers['x-request-id'],
    )!;
    assert.equal(failed.level, 'error');
    assert.equal(failed.errorClass, 'Error');
    assert.equal(failed.code, 'ECONNREFUSED');
    assert.ok(parsed().some((l) => l.event === 'health.not_ready' && l.code === 'ECONNREFUSED'));
    assert.equal(accessFor(crashed.headers['x-request-id'])!.level, 'error');
    const all = lines.join('\n');
    assert.ok(!all.includes('db.internal'));
    assert.ok(!all.includes(secrets.email));
    assert.ok(!all.includes('connect failed'));
  } finally {
    database.tx = original;
  }
});

test('ADR-048: payment attempts and outcomes are counted once, replays are not', async () => {
  const traveller = await newTraveller();
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: traveller })
    .expect(201);
  const me = (await agent.get('/api/v1/me').expect(200)).body;
  const call = (path: string, body: object) =>
    agent
      .post('/api/v1' + path)
      .set('Origin', origin)
      .set('X-CSRF-Token', me.csrf)
      .set('X-Tenant-ID', me.tenantId)
      .send(body);
  const start = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
  const created = (
    await call('/cases', {
      kind: 'individual',
      destination: 'Luang Prabang',
      startDate: start,
      endDate: start,
      travellers: [
        {
          name: 'Specimen Metrics Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: `TEST-OBS-${randomUUID().slice(0, 6)}`,
        },
      ],
      itinerary: [],
    }).expect(201)
  ).body;
  const c = (
    await call(`/cases/${created.id}/submit`, {
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body;
  const quote = (
    await call(`/cases/${c.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-a' }).expect(201)
  ).body.quotes[0];
  await call(`/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await call(`/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'lao_qr',
    }).expect(201)
  ).body;
  const started = metrics.paymentAttemptsStarted.value(),
    failed = metrics.paymentCallbacks.value({ outcome: 'failed' });
  const key = randomUUID();
  const first = (
    await call(`/payments/${payment.id}/attempts`, { idempotencyKey: key }).expect(201)
  ).body;
  const replay = (
    await call(`/payments/${payment.id}/attempts`, { idempotencyKey: key }).expect(201)
  ).body;
  assert.equal(replay.id, first.id);
  assert.equal(metrics.paymentAttemptsStarted.value(), started + 1);
  await call(`/payment-attempts/${first.id}/simulate`, { outcome: 'failure' }).expect(201);
  await call(`/payment-attempts/${first.id}/simulate`, { outcome: 'failure' }).expect(201);
  assert.equal(metrics.paymentCallbacks.value({ outcome: 'failed' }), failed + 1);
  const text = (
    await request(app.getHttpServer())
      .get('/api/v1/metrics')
      .set('Authorization', 'Bearer ' + token)
      .expect(200)
  ).text;
  assert.match(text, /^etravel_payment_callback_lag_seconds_count [1-9]\d*$/m);
  assert.match(
    text,
    /^http_requests_total\{method="POST",route="\/api\/v1\/payment-attempts\/:id\/simulate",status_class="2xx"\} 2$/m,
  );
});
