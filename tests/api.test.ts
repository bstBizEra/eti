import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { useFixtureClock } from './fixtureClock.js';
import { Auth } from '../server/auth.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { Platform } from '../server/platform.js';
import type { Application } from '../shared/contracts.js';
import { decrypt, encrypt, contentHash, insuredHash, hash } from '../server/domain.js';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { teletourFlows } from './teletour.flows.js';

let app: INestApplication, db: Database, uploadDir: string;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  uploadDir = await mkdtemp(join(tmpdir(), 'etravel-objects-'));
  app = await createApp({ ...config, origin, devLogin: true, uploadDir });
  useFixtureClock(app);
  db = app.get(Database);
});
after(async () => {
  await app?.close();
  if (uploadDir) await rm(uploadDir, { recursive: true, force: true });
});
test('local writes accept the localhost alias of the loopback origin; production stays exact', async () => {
  const signIn = (from: string) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/dev')
      .set('Origin', from)
      .send({ userId: user(1) });
  await signIn('http://localhost:5180').expect(201);
  await signIn('http://localhost:5181').expect(403);
  await signIn('https://localhost:5180').expect(403);
  const production = new Auth({ config: { ...db.config, production: true } } as Database);
  assert.throws(
    () => production.checkOrigin({ headers: { origin: 'http://localhost:5180' } } as never),
    /not permitted/,
  );
  production.checkOrigin({ headers: { origin } } as never);
});
test('malformed and oversized JSON bodies get stable error codes', async () => {
  const post = () =>
    request(app.getHttpServer())
      .post('/api/v1/auth/dev')
      .set('Origin', origin)
      .set('Content-Type', 'application/json');
  const malformed = await post().send('{"userId":').expect(400);
  assert.equal(malformed.body.error.code, 'INVALID_JSON');
  const oversized = await post()
    .send(JSON.stringify({ userId: user(1), padding: 'x'.repeat(1024 * 1024) }))
    .expect(413);
  assert.equal(oversized.body.error.code, 'BODY_TOO_LARGE');
});
async function actor(n: number) {
  return actorId(user(n));
}
async function actorId(userId: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId };
}
function draft(kind: 'individual' | 'group' = 'individual'): Application {
  return {
    kind,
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
    itinerary:
      kind === 'group'
        ? [
            {
              date: '2026-12-01',
              route: 'Vientiane to Luang Prabang',
              meals: 'Lunch',
              stay: 'Guesthouse',
              shopping: 'None',
            },
          ]
        : [],
    ...(kind === 'group'
      ? {
          companyLicence: { number: 'TEST-COMPANY', expiresOn: '2027-01-01' },
          guideLicence: { number: 'TEST-GUIDE', expiresOn: '2027-01-01' },
          vehicleLicence: { number: 'TEST-CAR', expiresOn: '2027-01-01', capacity: 20 },
        }
      : {}),
  };
}
const send = (
  a: Awaited<ReturnType<typeof actor>>,
  method: 'post' | 'put',
  path: string,
  body: unknown,
) =>
  a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);
async function create(
  a: Awaited<ReturnType<typeof actor>>,
  kind: 'individual' | 'group' = 'individual',
) {
  return (await send(a, 'post', '/cases', draft(kind)).expect(201)).body;
}
async function submit(a: Awaited<ReturnType<typeof actor>>, c: { id: string; version: number }) {
  return (
    await send(a, 'post', `/cases/${c.id}/submit`, {
      expectedVersion: c.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body;
}
function tourPayload(insurance: { payload: Application }): Application {
  return {
    ...insurance.payload,
    entryPoint: 'Wattay airport',
    exitPoint: 'Friendship Bridge',
    companyLicence: { number: 'TEST-COMPANY', expiresOn: '2027-01-01' },
    guideLicence: { number: 'TEST-GUIDE', expiresOn: '2027-01-01' },
    vehicleLicence: undefined,
    vehicles: [
      {
        number: 'TEST-CAR',
        expiresOn: '2027-01-01',
        capacity: 20,
        travellerIds: insurance.payload.travellers.map((row) => row.membershipId!),
      },
    ],
    itinerary: [
      {
        date: '2026-12-01',
        route: 'Vientiane to Luang Prabang',
        meals: 'Lunch',
        stay: 'Guesthouse',
        shopping: 'None',
      },
    ],
  };
}
async function submitTour(
  a: Awaited<ReturnType<typeof actor>>,
  insurance: { id: string; payload: Application },
  payload = tourPayload(insurance),
) {
  return (
    await send(a, 'post', `/cases/${insurance.id}/teletour`, {
      expectedVersion: 0,
      idempotencyKey: randomUUID(),
      attested: true,
      payload,
    }).expect(201)
  ).body;
}
async function legacyReviewCase(
  operator: Awaited<ReturnType<typeof actor>>,
  tourism: Awaited<ReturnType<typeof actor>>,
  security: Awaited<ReturnType<typeof actor>>,
) {
  const group = await create(operator, 'group'),
    snapshotId = randomUUID();
  const snapshot = {
    application: group.payload,
    reference: group.reference,
    version: group.version,
    profile: { tenantId: operator.tenant, kind: 'company', ownerId: user(2), version: 1 },
  };
  const snapshotHash = contentHash(snapshot);
  await db.pool.query(
    'INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,legacy_review_required) VALUES($1,$2,$3,$4,$5,$6,$7,true)',
    [
      snapshotId,
      group.id,
      operator.tenant,
      group.version,
      encrypt(snapshot, `${operator.tenant}:${snapshotId}`, db.config.key),
      snapshotHash,
      insuredHash(group.payload.travellers),
    ],
  );
  await db.pool.query("UPDATE cases SET status='SUBMITTED',current_snapshot=$1 WHERE id=$2", [
    snapshotId,
    group.id,
  ]);
  for (const [reviewer, stage, reviewerId] of [
    [tourism, 'tourism', 3],
    [security, 'security', 4],
  ] as const)
    await db.pool.query(
      'INSERT INTO review_grants(snapshot_id,tenant_id,reviewer_id,stage,active,reviewer_tenant_id) VALUES($1,$2,$3,$4,true,$5)',
      [snapshotId, operator.tenant, user(reviewerId), stage, reviewer.tenant],
    );
  return { group, snapshotId, snapshotHash };
}

test('QA-02/21/25 authentication, CSRF, tenant and property boundaries fail closed', async () => {
  await request(app.getHttpServer()).get('/api/v1/cases').expect(401);
  const a = await actor(1),
    b = await actor(6),
    c = await create(a);
  await a.agent.post('/api/v1/cases').set('Origin', origin).send(draft()).expect(403);
  await b.agent.get(`/api/v1/cases/${c.id}`).expect(404);
  await send(b, 'put', `/cases/${c.id}`, { expectedVersion: 1, payload: draft() }).expect(404);
  await a.agent.get('/api/v1/cases').set('X-Tenant-ID', b.tenant).expect(403);
  await send(a, 'post', '/cases', { ...draft(), tenantId: b.tenant }).expect(400);
  // A second customer of tenant A, as a dedicated user: test files run concurrently on one
  // database, and an extra membership on a seeded user changes its sign-in tenant elsewhere.
  const peer = randomUUID();
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic same-tenant customer')",
    [peer, peer],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'customer')", [
    peer,
    a.tenant,
  ]);
  try {
    const p = await actorId(peer);
    await p.agent.get(`/api/v1/cases/${c.id}`).set('X-Tenant-ID', a.tenant).expect(404);
    await db.tx({ userId: peer, tenantId: a.tenant }, async (client) =>
      assert.equal((await client.query('SELECT 1 FROM cases WHERE id=$1', [c.id])).rowCount, 0),
    );
  } finally {
    await db.pool.query('DELETE FROM memberships WHERE user_id=$1 AND tenant_id=$2', [
      peer,
      a.tenant,
    ]);
  }
  await db.tx(undefined, async (client) => {
    assert.equal((await client.query('SELECT * FROM cases')).rowCount, 0);
    const role = (
      await client.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')
    ).rows[0];
    assert.equal(role.rolsuper, false);
    assert.equal(role.rolbypassrls, false);
  });
  const stored = (await db.pool.query('SELECT payload FROM cases WHERE id=$1', [c.id])).rows[0]
    .payload;
  assert.ok(!stored.includes('Synthetic Traveller'));
});
test('QA-10/23 optimistic edits, frozen snapshot and idempotent submission persist once', async () => {
  const a = await actor(1),
    c = await create(a),
    p = draft();
  const edits = await Promise.all([
    send(a, 'put', `/cases/${c.id}`, { expectedVersion: c.version, payload: p }),
    send(a, 'put', `/cases/${c.id}`, { expectedVersion: c.version, payload: p }),
  ]);
  assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
  const current = (await a.agent.get(`/api/v1/cases/${c.id}`)).body,
    key = randomUUID(),
    body = { expectedVersion: current.version, idempotencyKey: key, attested: true };
  const first = await send(a, 'post', `/cases/${c.id}/submit`, body).expect(201);
  const replay = await send(a, 'post', `/cases/${c.id}/submit`, body).expect(201);
  assert.equal(first.body.snapshotHash, replay.body.snapshotHash);
  assert.equal(
    (await db.pool.query('SELECT count(*) FROM snapshots WHERE case_id=$1', [c.id])).rows[0].count,
    '1',
  );
  await send(a, 'post', `/cases/${c.id}/submit`, { ...body, expectedVersion: 99 }).expect(409);
  await send(a, 'put', `/cases/${c.id}`, { expectedVersion: current.version, payload: p }).expect(
    409,
  );
  await assert.rejects(
    db.pool.query("UPDATE snapshots SET payload='changed' WHERE id=$1", [first.body.snapshotId]),
    /Immutable/,
  );
});
test('H1: insurance cover may start today in Vientiane but never in the past', async () => {
  // The fixture clock reads 08:00 on 15 Nov 2026 in Vientiane.
  const a = await actor(1);
  const past = (
    await send(a, 'post', '/cases', {
      ...draft(),
      startDate: '2026-11-14',
      endDate: '2026-11-20',
    }).expect(201)
  ).body;
  const shown = (await a.agent.get(`/api/v1/cases/${past.id}`).expect(200)).body;
  assert.deepEqual(
    shown.errors.filter((e: { path: string }) => e.path === 'startDate'),
    [
      {
        path: 'startDate',
        message: 'Cover cannot start in the past. Choose today or a later date.',
      },
    ],
  );
  const refused = await send(a, 'post', `/cases/${past.id}/submit`, {
    expectedVersion: past.version,
    idempotencyKey: randomUUID(),
    attested: true,
  }).expect(422);
  assert.equal(refused.body.error.code, 'SUBMISSION_INVALID');
  assert.ok(refused.body.error.fields.some((f: { path: string }) => f.path === 'startDate'));
  // Today is allowed.
  const today = (
    await send(a, 'post', '/cases', {
      ...draft(),
      startDate: '2026-11-15',
      endDate: '2026-11-20',
    }).expect(201)
  ).body;
  const submitted = await submit(a, today);
  assert.equal(submitted.status, 'READY_FOR_QUOTE');
  assert.deepEqual(submitted.errors, []);
});
test('QA-11/13/16/17/18/22 scoped group review and demonstration fulfilment preserve no-coverage', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    security = await actor(4),
    other = await actor(5),
    preparer = await actor(7);
  const c = await create(operator, 'group');
  await send(preparer, 'post', `/cases/${c.id}/submit`, {
    expectedVersion: 1,
    idempotencyKey: randomUUID(),
    attested: true,
  }).expect(403);
  const saved = (
    await send(operator, 'put', `/cases/${c.id}`, {
      expectedVersion: c.version,
      payload: {
        ...c.payload,
        travellers: [
          ...c.payload.travellers,
          {
            ...c.payload.travellers[0],
            name: 'Second Synthetic Traveller',
            documentNumber: 'TEST-SECOND',
            membershipId: undefined,
          },
        ],
      },
    }).expect(200)
  ).body;
  const frozen = await submit(operator, saved);
  await send(operator, 'post', `/cases/${c.id}/teletour`, {
    expectedVersion: 0,
    idempotencyKey: randomUUID(),
    attested: true,
    payload: { ...tourPayload(frozen), destination: 'Changed destination' },
  }).expect(409);
  const quoted = (
      await send(operator, 'post', `/cases/${c.id}/quotes`, {
        productId: 'gold-demo',
        insurerId: 'demo-a',
      }).expect(201)
    ).body,
    q = quoted.quotes[0];
  await send(operator, 'post', `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(operator, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'lao_qr',
    }).expect(201)
  ).body;
  const second = (
    await send(operator, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'lao_qr',
    }).expect(201)
  ).body;
  assert.equal(payment.id, second.id);
  assert.equal(payment.method, 'lao_qr');
  // G3 (ADR-104): an unpaid intent with no open attempt may switch method in place.
  const switched = (
    await send(operator, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  assert.equal(switched.id, payment.id);
  assert.equal(switched.method, 'card');
  const bind = { quoteId: q.id, idempotencyKey: randomUUID(), outcome: 'confirm' };
  await send(operator, 'post', `/cases/${c.id}/simulate-bind`, bind).expect(409);
  await send(operator, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(
    201,
  );
  await send(operator, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(
    201,
  );
  await send(operator, 'post', `/payments/${payment.id}/simulate`, { outcome: 'failure' }).expect(
    409,
  );
  // Once paid, the method is locked.
  await send(operator, 'post', `/quotes/${q.id}/payment`, {
    idempotencyKey: randomUUID(),
    method: 'lao_qr',
  }).expect(409);
  await send(operator, 'post', `/cases/${c.id}/simulate-bind`, bind).expect(409);
  // The list and the detail report the same derived stage while status waits for the insurer.
  const listed = (await operator.agent.get('/api/v1/cases').expect(200)).body.find(
    (item: { id: string }) => item.id === c.id,
  );
  assert.equal(listed.status, 'READY_FOR_QUOTE');
  assert.equal(listed.insuranceStage, 'PAID_AWAITING_INSURER');
  assert.equal(
    (await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body.insuranceStage,
    'PAID_AWAITING_INSURER',
  );
  await send(operator, 'post', `/cases/${c.id}/teletour`, {
    expectedVersion: 0,
    idempotencyKey: randomUUID(),
    attested: true,
    payload: {
      ...tourPayload(frozen),
      vehicles: undefined,
      vehicleLicence: { number: 'TEST-CAR', expiresOn: '2027-01-01', capacity: 20 },
    },
  }).expect(422);
  const twoVehicles = tourPayload(frozen);
  twoVehicles.vehicles = [
    {
      number: 'TEST-CAR-A',
      expiresOn: '2027-01-01',
      capacity: 1,
      travellerIds: [frozen.payload.travellers[0].membershipId!],
    },
    {
      number: 'TEST-CAR-B',
      expiresOn: '2027-01-01',
      capacity: 1,
      travellerIds: [frozen.payload.travellers[1].membershipId!],
    },
  ];
  await send(operator, 'post', `/cases/${c.id}/teletour`, {
    expectedVersion: 0,
    idempotencyKey: randomUUID(),
    attested: true,
    payload: {
      ...twoVehicles,
      vehicles: [
        {
          ...twoVehicles.vehicles[0],
          travellerIds: [
            frozen.payload.travellers[0].membershipId!,
            frozen.payload.travellers[1].membershipId!,
          ],
        },
      ],
    },
  }).expect(422);
  const tour = (await submitTour(operator, frozen, twoVehicles)).tour;
  const prepared = (await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body;
  assert.equal(prepared.demoBindReady, false);
  assert.equal(prepared.verification.length, 2);
  assert.notEqual(prepared.verification[0].token, prepared.verification[1].token);
  const token = prepared.verification[0].token;
  const beforeTour = (await send(operator, 'post', '/verification/check', { token }).expect(201))
    .body;
  await send(operator, 'post', '/verification/check', { token: 42 }).expect(404);
  assert.equal(beforeTour.insurance.status, 'ISSUANCE_PENDING');
  assert.equal(beforeTour.teletour.status, 'TOURISM_REVIEW');
  assert.equal(beforeTour.noCoverage, true);
  assert.equal(beforeTour.noPermit, true);
  assert.ok(!JSON.stringify(beforeTour).includes('documentNumber'));
  await send(other, 'post', '/verification/check', { token }).expect(404);
  const decision = {
    snapshotHash: tour.snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Synthetic review completed',
  };
  await send(security, 'post', `/reviews/${tour.snapshotId}/decisions`, decision).expect(409);
  const queue = (await tourism.agent.get('/api/v1/reviews').expect(200)).body,
    assigned = queue.find((r: { id: string }) => r.id === tour.snapshotId);
  assert.equal(assigned.payload.travellers[0].documentNumber, undefined);
  assert.equal(assigned.payload.travellers[0].birthDate, undefined);
  // Finding 11: both ministries see the declared licence numbers they look up.
  assert.equal(assigned.payload.companyLicence.number, 'TEST-COMPANY');
  assert.equal(assigned.payload.companyLicence.provenance, 'DECLARED_UNVERIFIED');
  assert.deepEqual(
    assigned.payload.vehicles.map(
      (vehicle: { travellerIndexes: number[] }) => vehicle.travellerIndexes,
    ),
    [[0], [1]],
  );
  assert.equal(typeof assigned.payload.vehicles[0].number, 'string');
  assert.equal(assigned.payload.vehicles[0].travellerIds, undefined);
  await send(other, 'post', `/reviews/${tour.snapshotId}/decisions`, decision).expect(403);
  await send(tourism, 'post', `/reviews/${tour.snapshotId}/decisions`, decision).expect(201);
  await send(tourism, 'post', `/reviews/${tour.snapshotId}/decisions`, decision).expect(409);
  await send(operator, 'post', `/cases/${c.id}/simulate-bind`, bind).expect(409);
  // The security stage sees the same tourist list, plan, vehicles and guide licence.
  const securityView = (await security.agent.get('/api/v1/reviews').expect(200)).body.find(
    (r: { id: string }) => r.id === tour.snapshotId,
  );
  assert.ok(securityView, 'security sees the case once tourism has decided');
  assert.equal(securityView.payload.companyLicence.number, 'TEST-COMPANY');
  assert.equal(securityView.payload.guideLicence.number, 'TEST-GUIDE');
  assert.ok(securityView.payload.vehicles.every((v: { number?: string }) => !!v.number));
  assert.equal(securityView.payload.travellers[0].documentNumber, undefined);
  assert.ok(securityView.payload.itinerary.length > 0);
  await send(security, 'post', `/reviews/${tour.snapshotId}/decisions`, decision).expect(201);
  assert.equal(
    (await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body.demoBindReady,
    true,
  );
  const bound = (await send(operator, 'post', `/cases/${c.id}/simulate-bind`, bind).expect(201))
    .body;
  assert.equal(bound.noCoverage, true);
  await send(operator, 'post', `/cases/${c.id}/simulate-bind`, bind).expect(201);
  const verified = (await send(operator, 'post', '/verification/check', { token }).expect(201))
    .body;
  assert.equal(verified.insurance.status, 'DEMO_CONFIRMED');
  assert.equal(verified.teletour.status, 'DEMO_APPROVED');
  assert.equal(verified.noPermit, true);
  const evidence = (await operator.agent.get(`/api/v1/cases/${c.id}/evidence`).expect(200)).body;
  assert.equal(evidence.noCoverage, true);
  assert.ok(!JSON.stringify(evidence).includes('documentNumber'));
  assert.equal(
    (await db.pool.query('SELECT count(*) FROM bind_attempts WHERE quote_id=$1', [q.id])).rows[0]
      .count,
    '1',
  );
});
test('QA-12/14 revision invalidates old quotes and cannot reuse an insurance snapshot', async () => {
  const a = await actor(1),
    c = await submit(a, await create(a));
  const quoted = (
      await send(a, 'post', `/cases/${c.id}/quotes`, {
        productId: 'gold-demo',
        insurerId: 'demo-a',
      }).expect(201)
    ).body,
    q = quoted.quotes[0];
  await db.pool.query("UPDATE quotes SET expires_at=now()-interval '1 minute' WHERE id=$1", [q.id]);
  await send(a, 'post', `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(409);
  await send(a, 'post', `/cases/${c.id}/revise`, { expectedVersion: c.version }).expect(201);
  await send(a, 'post', `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(404);
  const operator = await actor(2),
    group = await submit(operator, await create(operator, 'group')),
    tourism = await actor(3);
  await send(operator, 'post', `/cases/${group.id}/revise`, {
    expectedVersion: group.version,
  }).expect(201);
  const tourFirst = (
    await send(operator, 'post', `/cases/${group.id}/teletour`, {
      expectedVersion: 0,
      idempotencyKey: randomUUID(),
      attested: true,
      payload: tourPayload(group),
    }).expect(201)
  ).body;
  assert.equal(tourFirst.snapshotId, null);
  assert.equal(tourFirst.tour.version, 1);
  assert.ok(
    (await tourism.agent.get('/api/v1/reviews').expect(200)).body.some(
      (r: { caseId: string }) => r.caseId === group.id,
    ),
  );
});

test('UX M6: an individual first submission reads version 1 and keeps the traveller gender', async () => {
  const a = await actor(1),
    c = await create(a);
  assert.equal(c.submissionNumber, 1);
  // One saved edit moves the locking version to 2; the traveller still sees version 1.
  const payload = {
    ...c.payload,
    travellers: [{ ...c.payload.travellers[0], gender: 'F' }],
  };
  const saved = (
    await send(a, 'put', `/cases/${c.id}`, { expectedVersion: c.version, payload }).expect(200)
  ).body;
  assert.equal(saved.version, c.version + 1);
  assert.equal(saved.submissionNumber, 1);
  const first = await submit(a, saved);
  assert.equal(first.status === 'DRAFT', false);
  assert.equal(first.version, saved.version);
  assert.equal(first.submissionNumber, 1);
  assert.equal(first.payload.travellers[0].gender, 'F');
  // A revision opens draft 2; its submission is the second frozen snapshot.
  const revised = (
    await send(a, 'post', `/cases/${c.id}/revise`, { expectedVersion: first.version }).expect(201)
  ).body;
  assert.equal(revised.status, 'DRAFT');
  assert.equal(revised.submissionNumber, 2);
  const second = await submit(a, revised);
  assert.equal(second.submissionNumber, 2);
  assert.equal(
    (
      await db.pool.query(
        "SELECT count(*)::int AS n FROM snapshots WHERE case_id=$1 AND purpose='insurance'",
        [c.id],
      )
    ).rows[0].n,
    2,
  );
});
test('TeleTour-first freezes the shared roster and insurance can follow during review', async () => {
  const operator = await actor(2),
    other = await actor(5),
    group = await create(operator, 'group');
  const first = await submitTour(operator, group);
  assert.equal(first.status, 'DRAFT');
  assert.equal(first.snapshotId, null);
  assert.equal(first.tour.status, 'TOURISM_REVIEW');
  assert.equal(first.verification.length, 1);
  const token = first.verification[0].token;
  const initial = (await send(operator, 'post', '/verification/check', { token }).expect(201)).body;
  assert.equal(initial.insurance.status, 'NOT_STARTED');
  assert.equal(initial.teletour.status, 'TOURISM_REVIEW');
  assert.equal(initial.noCoverage, true);
  await send(other, 'post', '/verification/check', { token }).expect(404);
  await send(operator, 'put', `/cases/${group.id}`, {
    expectedVersion: group.version,
    payload: { ...group.payload, destination: 'Changed destination' },
  }).expect(409);
  const insurance = await submit(operator, first);
  assert.equal(insurance.tour.snapshotId, first.tour.snapshotId);
  assert.equal(insurance.snapshotId !== null, true);
  const tourFirstSnapshot = (
    await db.pool.query('SELECT payload FROM snapshots WHERE id=$1', [insurance.snapshotId])
  ).rows[0].payload;
  assert.equal(
    decrypt<{ application: Application }>(
      tourFirstSnapshot,
      `${operator.tenant}:${insurance.snapshotId}`,
      db.config.key,
    ).application.entryPoint,
    'Wattay airport',
  );
  const quoted = (
    await send(operator, 'post', `/cases/${group.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body;
  assert.equal(quoted.quotes.length, 1);
  const pending = (await send(operator, 'post', '/verification/check', { token }).expect(201)).body;
  assert.equal(pending.insurance.status, 'PAYMENT_PENDING');
  assert.equal(pending.teletour.status, 'TOURISM_REVIEW');
  const quote = quoted.quotes[0];
  await send(operator, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(operator, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'lao_qr',
    }).expect(201)
  ).body;
  await send(operator, 'post', `/payments/${payment.id}/simulate`, {
    outcome: 'success',
  }).expect(201);
  const paid = (await send(operator, 'post', '/verification/check', { token }).expect(201)).body;
  assert.equal(paid.insurance.status, 'ISSUANCE_PENDING');
  assert.equal(paid.teletour.status, 'TOURISM_REVIEW');
  assert.equal(paid.noCoverage, true);
});

test('officer queue reaches assignments beyond the first hundred without exposing identity fields', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    created: string[] = [];
  let firstReference = '';
  for (let i = 0; i < 102; i++) {
    const group = await create(operator, 'group');
    if (i === 0) firstReference = group.reference;
    created.push((await submitTour(operator, group)).tour.snapshotId);
  }
  const first = (await tourism.agent.get('/api/v1/reviews/page').expect(200)).body;
  assert.equal(first.items.length, 20);
  assert.ok(first.nextCursor);
  assert.ok(first.total >= 102);
  const byReference = (
    await tourism.agent
      .get('/api/v1/reviews/page?reference=' + encodeURIComponent(firstReference.toLowerCase()))
      .expect(200)
  ).body;
  assert.equal(byReference.reference, firstReference);
  assert.equal(byReference.total, 1);
  assert.equal(byReference.items[0].id, created[0]);
  const privateCase = await create(await actor(1));
  await submit(await actor(1), privateCase);
  const hidden = (
    await tourism.agent
      .get('/api/v1/reviews/page?reference=' + encodeURIComponent(privateCase.reference))
      .expect(200)
  ).body;
  assert.equal(hidden.total, 0);
  assert.deepEqual(hidden.items, []);
  await tourism.agent.get('/api/v1/reviews/page?reference=' + 'A'.repeat(41)).expect(400);
  const later = await create(operator, 'group');
  const laterId = (await submitTour(operator, later)).tour.snapshotId;
  let page = first;
  let targetHash = '';
  const seen = new Set<string>();
  while (true) {
    for (const item of page.items) {
      assert.ok(!seen.has(item.id), 'cursor must not repeat an assigned version');
      seen.add(item.id);
      if (item.id === created[0]) targetHash = item.snapshotHash;
    }
    assert.ok(!JSON.stringify(page.items).includes('documentNumber'));
    if (!page.nextCursor) break;
    page = (
      await tourism.agent
        .get('/api/v1/reviews/page?cursor=' + encodeURIComponent(page.nextCursor))
        .expect(200)
    ).body;
  }
  assert.ok(seen.has(created[0]));
  assert.ok(targetHash);
  assert.ok(!seen.has(laterId), 'new assignments must not shift an in-progress cursor walk');
  assert.equal(seen.size, first.total);
  const pendingBefore = (await tourism.agent.get('/api/v1/reviews/page?status=pending').expect(200))
    .body;
  const decidedBefore = (await tourism.agent.get('/api/v1/reviews/page?status=decided').expect(200))
    .body;
  assert.equal(pendingBefore.total + decidedBefore.total, first.total + 1);
  await send(tourism, 'post', `/reviews/${created[0]}/decisions`, {
    snapshotHash: targetHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Synthetic officer queue filter check',
  }).expect(201);
  const pendingAfter = (await tourism.agent.get('/api/v1/reviews/page?status=pending').expect(200))
    .body;
  const decidedAfter = (await tourism.agent.get('/api/v1/reviews/page?status=decided').expect(200))
    .body;
  assert.equal(pendingAfter.total, pendingBefore.total - 1);
  assert.equal(decidedAfter.total, decidedBefore.total + 1);
  assert.ok(
    pendingAfter.items.every(
      (item: { decisions: { stage: string }[] }) =>
        !item.decisions.some((decision) => decision.stage === 'tourism'),
    ),
  );
  assert.ok(
    decidedAfter.items.every((item: { decisions: { stage: string }[] }) =>
      item.decisions.some((decision) => decision.stage === 'tourism'),
    ),
  );
  const concurrent = await create(operator, 'group');
  const concurrentId = (await submitTour(operator, concurrent)).tour.snapshotId;
  const concurrentHash = (
    await tourism.agent.get('/api/v1/reviews/page?status=pending').expect(200)
  ).body.items.find((item: { id: string }) => item.id === concurrentId)?.snapshotHash;
  assert.ok(concurrentHash);
  const simultaneous = await Promise.all([
    ...Array.from({ length: 3 }, () =>
      tourism.agent.get('/api/v1/reviews/page?status=decided').expect(200),
    ),
    ...Array.from({ length: 3 }, () =>
      tourism.agent.get('/api/v1/reviews/page?status=pending').expect(200),
    ),
    send(tourism, 'post', `/reviews/${concurrentId}/decisions`, {
      snapshotHash: concurrentHash,
      outcome: 'DEMO_APPROVED',
      reason: 'Synthetic concurrent decision check',
    }).expect(201),
  ]);
  for (const response of simultaneous.slice(0, -1)) {
    assert.equal(response.body.items.length, Math.min(20, response.body.total));
    assert.ok(
      response.body.items.every((item: { decisions: { stage: string }[] }) =>
        response.body.status === 'pending'
          ? !item.decisions.some((decision) => decision.stage === 'tourism')
          : item.decisions.some((decision) => decision.stage === 'tourism'),
      ),
    );
  }
  await tourism.agent.get('/api/v1/reviews/page?cursor=bad').expect(400);
  await tourism.agent.get('/api/v1/reviews/page?status=other').expect(400);
  await tourism.agent
    .get(
      '/api/v1/reviews/page?cursor=' +
        encodeURIComponent(`2026-02-30T00:00:00.000000Z|${created[0]}`),
    )
    .expect(400);
  await operator.agent.get('/api/v1/reviews/page').expect(403);
});

test('group membership IDs survive draft reorder and bind each QR to the same traveller', async () => {
  const operator = await actor(2);
  const payload = draft('group');
  payload.travellers.push({
    ...payload.travellers[0],
    name: 'Second Synthetic Traveller',
    documentNumber: 'TEST-' + randomUUID().slice(0, 8),
  });
  const created = (await send(operator, 'post', '/cases', payload).expect(201)).body;
  const [firstId, secondId] = created.payload.travellers.map(
    (traveller: { membershipId: string }) => traveller.membershipId,
  );
  assert.match(firstId, /^[0-9a-f-]{36}$/);
  assert.match(secondId, /^[0-9a-f-]{36}$/);
  assert.notEqual(firstId, secondId);
  const reordered = (
    await send(operator, 'put', `/cases/${created.id}`, {
      expectedVersion: created.version,
      payload: {
        ...created.payload,
        travellers: [...created.payload.travellers].reverse(),
      },
    }).expect(200)
  ).body;
  assert.deepEqual(
    reordered.payload.travellers.map(
      (traveller: { membershipId: string }) => traveller.membershipId,
    ),
    [secondId, firstId],
  );
  const tour = await submitTour(operator, reordered);
  assert.deepEqual(
    tour.verification.map((handle: { membershipId: string }) => handle.membershipId),
    [secondId, firstId],
  );
  const checked = (
    await send(operator, 'post', '/verification/check', {
      token: tour.verification[0].token,
    }).expect(201)
  ).body;
  assert.equal(checked.insurance.status, 'NOT_STARTED');
  assert.equal(checked.teletour.status, 'TOURISM_REVIEW');
});

test('a group draft may start without a destination; saving and submitting still require one', async () => {
  const operator = await actor(2),
    traveller = await actor(1);
  const { destination: _omitted, ...withoutDestination } = draft('group');
  const created = (await send(operator, 'post', '/cases', withoutDestination).expect(201)).body;
  assert.equal(created.destination, '');
  await send(operator, 'put', `/cases/${created.id}`, {
    expectedVersion: created.version,
    payload: created.payload,
  }).expect(400);
  const refused = await send(operator, 'post', `/cases/${created.id}/submit`, {
    expectedVersion: created.version,
    idempotencyKey: randomUUID(),
    attested: true,
  }).expect(422);
  assert.ok(refused.body.error.fields.some((f: { path: string }) => f.path === 'destination'));
  const { destination: _individual, ...individual } = draft();
  await send(traveller, 'post', '/cases', individual).expect(400);
  await send(operator, 'post', '/cases', { ...withoutDestination, destination: ' ' }).expect(400);
});
test('a full-size group creates one stable QR handle per traveller and a retry creates none', async () => {
  const operator = await actor(2);
  const payload = draft('group');
  payload.travellers = Array.from({ length: 1000 }, (_, index) => ({
    name: `Synthetic Traveller ${index + 1}`,
    nationality: 'LA',
    birthDate: '1990-01-01',
    documentNumber: `TEST-GROUP-${index + 1}`,
  }));
  const created = (await send(operator, 'post', '/cases', payload).expect(201)).body;
  const tour = tourPayload(created);
  tour.vehicles![0].capacity = 1000;
  const submitted = await submitTour(operator, created, tour);
  assert.equal(submitted.verification.length, 1000);
  assert.equal(submitted.verification[0].membershipId, created.payload.travellers[0].membershipId);
  assert.equal(
    submitted.verification[999].membershipId,
    created.payload.travellers[999].membershipId,
  );
  const retried = (
    await send(operator, 'post', `/cases/${created.id}/verification-handles`, {}).expect(201)
  ).body;
  assert.deepEqual(retried.verification, submitted.verification);
  assert.equal(
    (
      await db.pool.query(
        'SELECT count(*)::int AS count FROM verification_handles WHERE case_id=$1',
        [created.id],
      )
    ).rows[0].count,
    1000,
  );
});

test('group import preserves unchanged membership IDs and rejects foreign or duplicate IDs', async () => {
  const operator = await actor(2),
    other = await actor(5);
  const payload = draft('group');
  payload.travellers.push({
    ...payload.travellers[0],
    name: 'Second Synthetic Traveller',
    documentNumber: 'TEST-' + randomUUID().slice(0, 8),
  });
  const created = (await send(operator, 'post', '/cases', payload).expect(201)).body;
  const foreign = await create(other, 'group');
  await send(operator, 'put', `/cases/${created.id}`, {
    expectedVersion: created.version,
    payload: {
      ...created.payload,
      travellers: [
        {
          ...created.payload.travellers[0],
          membershipId: foreign.payload.travellers[0].membershipId,
        },
        created.payload.travellers[1],
      ],
    },
  }).expect(409);
  await send(operator, 'put', `/cases/${created.id}`, {
    expectedVersion: created.version,
    payload: {
      ...created.payload,
      travellers: [
        created.payload.travellers[0],
        {
          ...created.payload.travellers[1],
          membershipId: created.payload.travellers[0].membershipId,
        },
      ],
    },
  }).expect(409);
  const csv = [
    'name,nationality,birthDate,documentNumber',
    ...[...payload.travellers]
      .reverse()
      .map((row) => `${row.name},${row.nationality},${row.birthDate},${row.documentNumber}`),
  ].join('\n');
  const preview = (
    await send(operator, 'post', '/imports/preview', {
      caseId: created.id,
      sourceKind: 'csv',
      csv,
    }).expect(201)
  ).body;
  const imported = (
    await send(operator, 'put', `/cases/${created.id}`, {
      expectedVersion: created.version,
      payload: { ...created.payload, travellers: preview.rows },
      importBatchId: preview.batchId,
    }).expect(200)
  ).body;
  assert.deepEqual(
    imported.payload.travellers.map((row: { membershipId: string }) => row.membershipId),
    created.payload.travellers.map((row: { membershipId: string }) => row.membershipId).reverse(),
  );
  await db.tx({ userId: user(5), tenantId: other.tenant }, async (client) =>
    assert.equal(
      (await client.query('SELECT id FROM trip_memberships WHERE case_id=$1', [created.id]))
        .rowCount,
      0,
    ),
  );
});

test('insurance-first can submit TeleTour after payment while issuance remains pending', async () => {
  const operator = await actor(2),
    group = (
      await send(operator, 'post', '/cases', {
        ...draft('group'),
        entryPoint: 'Friendship Bridge',
      }).expect(201)
    ).body,
    insurance = await submit(operator, group);
  const insuranceFirstSnapshot = (
    await db.pool.query('SELECT payload FROM snapshots WHERE id=$1', [insurance.snapshotId])
  ).rows[0].payload;
  assert.equal(
    decrypt<{ application: Application }>(
      insuranceFirstSnapshot,
      `${operator.tenant}:${insurance.snapshotId}`,
      db.config.key,
    ).application.entryPoint,
    'Friendship Bridge',
  );
  const quoted = (
    await send(operator, 'post', `/cases/${insurance.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body;
  const quote = quoted.quotes[0];
  await send(operator, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(operator, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await send(operator, 'post', `/payments/${payment.id}/simulate`, {
    outcome: 'success',
  }).expect(201);
  const tour = await submitTour(operator, insurance, {
    ...tourPayload(insurance),
    entryPoint: insurance.insuranceEntry.entryPoint,
    entryBorder: insurance.insuranceEntry.entryBorder,
  });
  assert.equal(tour.tour.status, 'TOURISM_REVIEW');
  assert.equal(tour.bind, null);
  assert.equal(tour.verification.length, 1);
  const result = (
    await send(operator, 'post', '/verification/check', {
      token: tour.verification[0].token,
    }).expect(201)
  ).body;
  assert.equal(result.insurance.status, 'ISSUANCE_PENDING');
  assert.equal(result.teletour.status, 'TOURISM_REVIEW');
  assert.equal(result.noCoverage, true);
  // The tourism reviewer sees the insurance stage frozen into this TeleTour version.
  const tourism = await actor(3);
  const reviews = (
    await tourism.agent
      .get('/api/v1/reviews/page?reference=' + encodeURIComponent(insurance.reference))
      .expect(200)
  ).body;
  assert.equal(reviews.items.length, 1);
  assert.equal(reviews.items[0].insuranceAtSubmission, 'PAID_AWAITING_INSURER');
});

test('TeleTour-first version records that group insurance had not started', async () => {
  const operator = await actor(2),
    group = await create(operator, 'group');
  await submitTour(operator, group, tourPayload(group));
  const tourism = await actor(3);
  const reviews = (
    await tourism.agent
      .get('/api/v1/reviews/page?reference=' + encodeURIComponent(group.reference))
      .expect(200)
  ).body;
  assert.equal(reviews.items[0].insuranceAtSubmission, 'NOT_STARTED');
});

test('successful group demo payment creates one private insurer pre-review task', async () => {
  const operator = await actor(2),
    insurerA = await actor(8),
    insurerB = await actor(9),
    insurance = await submit(operator, await create(operator, 'group'));
  const quoted = (
    await send(operator, 'post', `/cases/${insurance.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body;
  const quote = quoted.quotes[0];
  await send(operator, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(operator, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await send(operator, 'post', `/payments/${payment.id}/simulate`, {
    outcome: 'success',
  }).expect(201);
  await send(operator, 'post', `/payments/${payment.id}/simulate`, {
    outcome: 'success',
  }).expect(201);
  const detail = (await operator.agent.get(`/api/v1/cases/${insurance.id}`).expect(200)).body;
  assert.equal(detail.provisional.status, 'DEMO_PAYMENT_RECEIVED');
  assert.equal(detail.bind, null);
  const tasks = (await insurerA.agent.get('/api/v1/insurer/tasks').expect(200)).body;
  const own = tasks.filter(
    (task: { caseReference: string }) => task.caseReference === insurance.reference,
  );
  assert.equal(own.length, 1);
  assert.equal(own[0].status, 'PRE_REVIEW_DEMO');
  assert.equal(own[0].travellerCount, 1);
  assert.ok(!JSON.stringify(own).includes('Synthetic Traveller'));
  assert.ok(!JSON.stringify(own).includes('documentNumber'));
  await insurerB.agent.get(`/api/v1/insurer/tasks/${own[0].id}`).expect(404);
  assert.ok(
    !(await insurerB.agent.get('/api/v1/insurer/tasks').expect(200)).body.some(
      (task: { caseReference: string }) => task.caseReference === insurance.reference,
    ),
  );
  await operator.agent.get('/api/v1/insurer/tasks').expect(403);
  await db.tx({ userId: user(9), tenantId: insurerB.tenant }, async (client) =>
    assert.equal(
      (await client.query('SELECT id FROM insurer_tasks WHERE id=$1', [own[0].id])).rowCount,
      0,
    ),
  );
  assert.equal(
    (await db.pool.query('SELECT count(*) FROM insurer_tasks WHERE case_id=$1', [insurance.id]))
      .rows[0].count,
    '1',
  );
  assert.equal(
    (
      await db.pool.query('SELECT count(*) FROM notification_records WHERE case_id=$1', [
        insurance.id,
      ])
    ).rows[0].count,
    '1',
  );
  const tour = await submitTour(operator, insurance);
  const tourism = await actor(3);
  await send(tourism, 'post', `/reviews/${tour.tour.snapshotId}/decisions`, {
    snapshotHash: tour.tour.snapshotHash,
    outcome: 'REJECTED',
    reason: 'Synthetic permit rejection',
  }).expect(201);
  const checked = (
    await send(operator, 'post', '/verification/check', {
      token: tour.verification[0].token,
    }).expect(201)
  ).body;
  assert.equal(checked.insurance.status, 'ISSUANCE_BLOCKED_PERMIT');
  assert.equal(checked.teletour.status, 'REJECTED');
  assert.equal(checked.noCoverage, true);
});

test('group QR reports a declined payment as pending and terminal synthetic bind outcomes', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    security = await actor(4);
  for (const outcome of ['failure', 'decline', 'unknown'] as const) {
    const tour = await submitTour(operator, await create(operator, 'group'));
    const insurance = await submit(operator, tour);
    const quoted = (
      await send(operator, 'post', `/cases/${insurance.id}/quotes`, {
        productId: 'gold-demo',
        insurerId: 'demo-a',
      }).expect(201)
    ).body;
    const quote = quoted.quotes[0];
    await send(operator, 'post', `/quotes/${quote.id}/accept`, {
      termsVersion: quote.termsVersion,
      accepted: true,
    }).expect(201);
    const payment = (
      await send(operator, 'post', `/quotes/${quote.id}/payment`, {
        idempotencyKey: randomUUID(),
        method: 'card',
      }).expect(201)
    ).body;
    await send(operator, 'post', `/payments/${payment.id}/simulate`, {
      outcome: outcome === 'failure' ? 'failure' : 'success',
    }).expect(201);
    if (outcome !== 'failure') {
      const decision = {
        snapshotHash: tour.tour.snapshotHash,
        outcome: 'DEMO_APPROVED',
        reason: 'Synthetic reviewed permit',
      };
      await send(tourism, 'post', `/reviews/${tour.tour.snapshotId}/decisions`, decision).expect(
        201,
      );
      await send(security, 'post', `/reviews/${tour.tour.snapshotId}/decisions`, decision).expect(
        201,
      );
      await send(operator, 'post', `/cases/${insurance.id}/simulate-bind`, {
        quoteId: quote.id,
        idempotencyKey: randomUUID(),
        outcome,
      }).expect(201);
    }
    const verified = (
      await send(operator, 'post', '/verification/check', {
        token: tour.verification[0].token,
      }).expect(201)
    ).body;
    // A declined card is recorded on an attempt and leaves the payment open for a retry
    // (audit F2, ADR-104), so the QR still reads payment pending.
    assert.equal(
      verified.insurance.status,
      { failure: 'PAYMENT_PENDING', decline: 'DEMO_DECLINED', unknown: 'BIND_UNKNOWN' }[outcome],
    );
    assert.equal(
      verified.teletour.status,
      outcome === 'failure' ? 'TOURISM_REVIEW' : 'DEMO_APPROVED',
    );
    assert.equal(verified.noCoverage, true);
  }
});

test('paid TeleTour rejects changed rosters, stale writes and returned-version resubmission', async () => {
  const operator = await actor(2),
    tourism = await actor(3);
  const insurance = await submit(operator, await create(operator, 'group'));
  const quoted = (
    await send(operator, 'post', `/cases/${insurance.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-b',
    }).expect(201)
  ).body;
  const quote = quoted.quotes[0];
  assert.equal(quote.insurerId, 'demo-b');
  await send(operator, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(operator, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await send(operator, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(
    201,
  );
  await send(operator, 'post', `/cases/${insurance.id}/simulate-bind`, {
    quoteId: quote.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(409);
  const tampered = tourPayload(insurance);
  tampered.travellers = [{ ...tampered.travellers[0], name: 'Different Person' }];
  await send(operator, 'post', `/cases/${insurance.id}/teletour`, {
    expectedVersion: 0,
    idempotencyKey: randomUUID(),
    attested: true,
    payload: tampered,
  }).expect(409);
  const payload = tourPayload(insurance),
    key = randomUUID();
  const command = { expectedVersion: 0, idempotencyKey: key, attested: true, payload };
  const first = (
    await send(operator, 'post', `/cases/${insurance.id}/teletour`, command).expect(201)
  ).body.tour;
  const replay = (
    await send(operator, 'post', `/cases/${insurance.id}/teletour`, command).expect(201)
  ).body.tour;
  assert.equal(replay.snapshotId, first.snapshotId);
  const token = (await operator.agent.get(`/api/v1/cases/${insurance.id}`).expect(200)).body
    .verification[0].token;
  await send(operator, 'post', `/cases/${insurance.id}/teletour`, {
    ...command,
    idempotencyKey: randomUUID(),
  }).expect(409);
  await assert.rejects(
    db.pool.query("UPDATE snapshots SET snapshot_hash='changed' WHERE id=$1", [first.snapshotId]),
    /Immutable/,
  );
  await send(tourism, 'post', `/reviews/${first.snapshotId}/decisions`, {
    snapshotHash: first.snapshotHash,
    outcome: 'RETURNED',
    reason: 'Please correct the plan',
  }).expect(201);
  const returned = (await operator.agent.get(`/api/v1/cases/${insurance.id}`).expect(200)).body;
  assert.equal(returned.tour.status, 'RETURNED');
  assert.equal(
    (await send(operator, 'post', '/verification/check', { token }).expect(201)).body.insurance
      .status,
    'ISSUANCE_BLOCKED_PERMIT',
  );
  await send(operator, 'post', `/cases/${insurance.id}/simulate-bind`, {
    quoteId: quote.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(409);
  await send(operator, 'post', `/cases/${insurance.id}/teletour`, {
    expectedVersion: 1,
    idempotencyKey: randomUUID(),
    attested: true,
    payload: { ...payload, entryPoint: 'Revised entry' },
  })
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'PAYMENT_LOCK'));
  assert.equal(
    (await send(operator, 'post', '/verification/check', { token }).expect(201)).body.insurance
      .status,
    'ISSUANCE_BLOCKED_PERMIT',
  );
  await send(tourism, 'post', `/reviews/${first.snapshotId}/decisions`, {
    snapshotHash: first.snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Stale approval',
  }).expect(409);
  assert.equal(
    (
      await db.pool.query('SELECT count(*) FROM snapshots WHERE case_id=$1 AND purpose=$2', [
        insurance.id,
        'teletour',
      ])
    ).rows[0].count,
    '1',
  );
});

test('returned TeleTour permits a versioned roster amendment without reassigning its QR', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    group = await create(operator, 'group');
  const first = await submitTour(operator, group);
  const token = first.verification[0].token;
  await send(tourism, 'post', `/reviews/${first.tour.snapshotId}/decisions`, {
    snapshotHash: first.tour.snapshotHash,
    outcome: 'RETURNED',
    reason: 'Correct the shared roster',
  }).expect(201);
  const amended = (
    await send(operator, 'put', `/cases/${group.id}`, {
      expectedVersion: group.version,
      payload: {
        ...group.payload,
        travellers: [{ ...group.payload.travellers[0], name: 'Corrected Synthetic Traveller' }],
      },
    }).expect(200)
  ).body;
  assert.equal(amended.rosterVersion, 2);
  assert.equal(
    amended.payload.travellers[0].membershipId,
    group.payload.travellers[0].membershipId,
  );
  const stale = (await send(operator, 'post', '/verification/check', { token }).expect(201)).body;
  assert.equal(stale.insurance.status, 'CANNOT_CONFIRM');
  assert.equal(stale.teletour.status, 'CANNOT_CONFIRM');
  await send(operator, 'post', `/cases/${group.id}/submit`, {
    expectedVersion: amended.version,
    idempotencyKey: randomUUID(),
    attested: true,
  }).expect(409);
  const next = (
    await send(operator, 'post', `/cases/${group.id}/teletour`, {
      expectedVersion: first.tour.version,
      idempotencyKey: randomUUID(),
      attested: true,
      payload: tourPayload(amended),
    }).expect(201)
  ).body;
  assert.equal(next.tour.version, 2);
  assert.equal(next.tour.rosterVersion, 2);
  assert.equal(next.verification[0].token, token);
  await send(tourism, 'post', `/reviews/${first.tour.snapshotId}/decisions`, {
    snapshotHash: first.tour.snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Stale approval',
  }).expect(404);
  const current = (await send(operator, 'post', '/verification/check', { token }).expect(201)).body;
  assert.equal(current.insurance.status, 'NOT_STARTED');
  assert.equal(current.teletour.status, 'TOURISM_REVIEW');
});

test('replacing a traveller cannot transfer an existing QR to the new identity', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    group = await create(operator, 'group');
  const first = await submitTour(operator, group);
  const oldToken = first.verification[0].token;
  await send(tourism, 'post', `/reviews/${first.tour.snapshotId}/decisions`, {
    snapshotHash: first.tour.snapshotHash,
    outcome: 'RETURNED',
    reason: 'Replace the traveller',
  }).expect(201);
  const amended = (
    await send(operator, 'put', `/cases/${group.id}`, {
      expectedVersion: group.version,
      payload: {
        ...group.payload,
        travellers: [
          {
            ...group.payload.travellers[0],
            name: 'Replacement Synthetic Traveller',
            nationality: 'TH',
            birthDate: '1995-01-01',
            documentNumber: 'TEST-' + randomUUID().slice(0, 8),
          },
        ],
      },
    }).expect(200)
  ).body;
  assert.notEqual(
    amended.payload.travellers[0].membershipId,
    group.payload.travellers[0].membershipId,
  );
  const next = (
    await send(operator, 'post', `/cases/${group.id}/teletour`, {
      expectedVersion: first.tour.version,
      idempotencyKey: randomUUID(),
      attested: true,
      payload: tourPayload(amended),
    }).expect(201)
  ).body;
  assert.notEqual(next.verification[0].token, oldToken);
  const oldCheck = (
    await send(operator, 'post', '/verification/check', { token: oldToken }).expect(201)
  ).body;
  assert.equal(oldCheck.insurance.status, 'CANNOT_CONFIRM');
  assert.equal(oldCheck.teletour.status, 'CANNOT_CONFIRM');
  const newCheck = (
    await send(operator, 'post', '/verification/check', {
      token: next.verification[0].token,
    }).expect(201)
  ).body;
  assert.equal(newCheck.teletour.status, 'TOURISM_REVIEW');
});

test('insurance rejects a stale selected border and uses a corrected entry after TeleTour return', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    group = await create(operator, 'group');
  const stale = (
    await send(operator, 'put', `/cases/${group.id}`, {
      expectedVersion: group.version,
      payload: {
        ...group.payload,
        entryPoint: 'Forged crossing',
        entryBorder: {
          catalogVersion: 'stale',
          id: '1',
          lo: 'Forged',
          en: 'Forged crossing',
          crossingType: 'international',
          province: 'Forged',
        },
      },
    }).expect(200)
  ).body;
  const invalid = await send(operator, 'post', `/cases/${group.id}/submit`, {
    expectedVersion: stale.version,
    idempotencyKey: randomUUID(),
    attested: true,
  }).expect(422);
  assert.equal(invalid.body.error.fields[0].path, 'entryBorder');
  const corrected = (
    await send(operator, 'put', `/cases/${group.id}`, {
      expectedVersion: stale.version,
      payload: { ...stale.payload, entryPoint: undefined, entryBorder: undefined },
    }).expect(200)
  ).body;
  const first = await submitTour(operator, corrected);
  await send(tourism, 'post', `/reviews/${first.tour.snapshotId}/decisions`, {
    snapshotHash: first.tour.snapshotHash,
    outcome: 'RETURNED',
    reason: 'Correct the planned entry',
  }).expect(201);
  const returned = (await operator.agent.get(`/api/v1/cases/${group.id}`).expect(200)).body;
  const amended = (
    await send(operator, 'put', `/cases/${group.id}`, {
      expectedVersion: returned.version,
      payload: { ...returned.payload, entryPoint: 'Revised entry', entryBorder: undefined },
    }).expect(200)
  ).body;
  const insurance = await submit(operator, amended);
  const snapshot = (
    await db.pool.query('SELECT payload FROM snapshots WHERE id=$1', [insurance.snapshotId])
  ).rows[0].payload;
  assert.equal(
    decrypt<{ application: Application }>(
      snapshot,
      `${operator.tenant}:${insurance.snapshotId}`,
      db.config.key,
    ).application.entryPoint,
    'Revised entry',
  );
  assert.equal(insurance.insuranceEntry.entryPoint, 'Revised entry');
  await send(operator, 'post', `/cases/${group.id}/teletour`, {
    expectedVersion: first.tour.version,
    idempotencyKey: randomUUID(),
    attested: true,
    payload: tourPayload(amended),
  }).expect(409);
  const next = (
    await send(operator, 'post', `/cases/${group.id}/teletour`, {
      expectedVersion: first.tour.version,
      idempotencyKey: randomUUID(),
      attested: true,
      payload: { ...tourPayload(amended), entryPoint: 'Revised entry', entryBorder: undefined },
    }).expect(201)
  ).body;
  assert.equal(next.tour.payload.entryPoint, 'Revised entry');
});

test('paid groups prepare pending-status QR before bind and retain handles afterward', async () => {
  const operator = await actor(2),
    preparer = await actor(7),
    group = await submit(operator, await create(operator, 'group'));
  const quoted = (
    await send(operator, 'post', `/cases/${group.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body;
  const quote = quoted.quotes[0];
  await send(operator, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(operator, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await send(operator, 'post', `/cases/${group.id}/verification-handles`, {}).expect(409);
  await send(operator, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(
    201,
  );
  const prepared = (
    await send(operator, 'post', `/cases/${group.id}/verification-handles`, {}).expect(201)
  ).body;
  assert.equal(prepared.verification.length, 1);
  const pending = (
    await send(operator, 'post', '/verification/check', {
      token: prepared.verification[0].token,
    }).expect(201)
  ).body;
  assert.equal(pending.insurance.status, 'ISSUANCE_PENDING');
  assert.equal(pending.teletour.status, 'NOT_SUBMITTED');
  const legacyBind = randomUUID();
  await db.pool.query(
    "INSERT INTO bind_attempts(id,case_id,tenant_id,quote_id,status) VALUES($1,$2,$3,$4,'SIMULATED_CONFIRMED')",
    [legacyBind, group.id, operator.tenant, quote.id],
  );
  await operator.agent
    .post(`/api/v1/cases/${group.id}/verification-handles`)
    .set('Origin', origin)
    .send({})
    .expect(403);
  await operator.agent
    .post(`/api/v1/cases/${group.id}/verification-handles`)
    .set('Origin', 'https://wrong.example')
    .set('X-CSRF-Token', operator.csrf)
    .send({})
    .expect(403);
  assert.equal(
    (await db.pool.query('SELECT count(*) FROM verification_handles WHERE case_id=$1', [group.id]))
      .rows[0].count,
    '1',
  );
  await send(preparer, 'post', `/cases/${group.id}/verification-handles`, {}).expect(403);
  const repeated = (
    await send(operator, 'post', `/cases/${group.id}/verification-handles`, {}).expect(201)
  ).body;
  assert.deepEqual(repeated.verification, prepared.verification);
  assert.equal(
    (await db.pool.query('SELECT id FROM bind_attempts WHERE quote_id=$1', [quote.id])).rows[0].id,
    legacyBind,
  );
  await send(operator, 'post', `/cases/${group.id}/teletour`, {
    expectedVersion: 0,
    idempotencyKey: randomUUID(),
    attested: true,
    payload: tourPayload(group),
  })
    .expect(409)
    .expect(({ body }) => assert.equal(body.error.code, 'PAYMENT_LOCK'));
  assert.equal(
    (
      await db.pool.query(
        "SELECT count(*) FROM snapshots WHERE case_id=$1 AND purpose='teletour'",
        [group.id],
      )
    ).rows[0].count,
    '0',
  );
});

test('pre-migration immutable group review remains decidable without new TeleTour-only fields', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    security = await actor(4);
  const { group, snapshotId, snapshotHash } = await legacyReviewCase(operator, tourism, security);
  assert.equal(
    (await operator.agent.get(`/api/v1/cases/${group.id}`).expect(200)).body.status,
    'TOURISM_REVIEW',
  );
  await send(operator, 'post', `/cases/${group.id}/quotes`, {
    productId: 'gold-demo',
    insurerId: 'demo-a',
  }).expect(409);
  assert.ok(
    (await tourism.agent.get('/api/v1/reviews').expect(200)).body.some(
      (r: { id: string }) => r.id === snapshotId,
    ),
  );
  await send(tourism, 'post', `/reviews/${snapshotId}/decisions`, {
    snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Legacy review preserved',
  }).expect(201);
  assert.equal(
    (await operator.agent.get(`/api/v1/cases/${group.id}`).expect(200)).body.status,
    'SECURITY_REVIEW',
  );
  await send(operator, 'post', `/cases/${group.id}/quotes`, {
    productId: 'gold-demo',
    insurerId: 'demo-a',
  }).expect(409);
  await send(security, 'post', `/reviews/${snapshotId}/decisions`, {
    snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Legacy review completed',
  }).expect(201);
  assert.equal(
    (await operator.agent.get(`/api/v1/cases/${group.id}`).expect(200)).body.status,
    'READY_FOR_QUOTE',
  );
  assert.equal(
    (await operator.agent.get(`/api/v1/cases/${group.id}`).expect(200)).body.demoBindReady,
    true,
  );
  await send(operator, 'post', `/cases/${group.id}/quotes`, {
    productId: 'gold-demo',
    insurerId: 'demo-a',
  }).expect(201);
});

test('legacy pending review cannot be paid then returned, and unpaid return can be revised', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    security = await actor(4);
  const { group, snapshotId, snapshotHash } = await legacyReviewCase(operator, tourism, security);
  await send(operator, 'post', `/cases/${group.id}/quotes`, {
    productId: 'gold-demo',
    insurerId: 'demo-a',
  }).expect(409);
  await send(tourism, 'post', `/reviews/${snapshotId}/decisions`, {
    snapshotHash,
    outcome: 'RETURNED',
    reason: 'Legacy correction needed',
  }).expect(201);
  assert.equal(
    (await operator.agent.get(`/api/v1/cases/${group.id}`).expect(200)).body.status,
    'CORRECTION_REQUIRED',
  );
  await send(operator, 'post', `/cases/${group.id}/quotes`, {
    productId: 'gold-demo',
    insurerId: 'demo-a',
  }).expect(409);
  await send(operator, 'post', `/cases/${group.id}/revise`, {
    expectedVersion: group.version,
  }).expect(201);
  assert.equal(
    (
      await db.pool.query('SELECT active FROM review_grants WHERE snapshot_id=$1 AND stage=$2', [
        snapshotId,
        'tourism',
      ])
    ).rows[0].active,
    false,
  );
});

test('inactive legacy grants and changed purchaser role cannot bypass the frozen review order', async () => {
  // A dedicated submitter of the seeded agency: changing the seeded operator's role instead
  // would deny the purchases of other test files running concurrently on the same database.
  const seeded = await actor(2),
    purchaser = randomUUID();
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic changed-role submitter')",
    [purchaser, purchaser],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'submitter')", [
    purchaser,
    seeded.tenant,
  ]);
  const operator = await actorId(purchaser),
    tourism = await actor(3),
    security = await actor(4);
  const { group, snapshotId } = await legacyReviewCase(operator, tourism, security);
  await db.pool.query('UPDATE review_grants SET active=false WHERE snapshot_id=$1', [snapshotId]);
  assert.equal(
    (await operator.agent.get(`/api/v1/cases/${group.id}`).expect(200)).body.status,
    'TOURISM_REVIEW',
  );
  await send(operator, 'post', `/cases/${group.id}/quotes`, {
    productId: 'gold-demo',
    insurerId: 'demo-a',
  }).expect(409);
  await db.pool.query("UPDATE memberships SET role='customer' WHERE user_id=$1 AND tenant_id=$2", [
    purchaser,
    operator.tenant,
  ]);
  await send(operator, 'post', `/cases/${group.id}/quotes`, {
    productId: 'gold-demo',
    insurerId: 'demo-a',
  }).expect(403);
});

test('QA-26 revoked membership takes effect on next request', async () => {
  // A dedicated customer: deactivating a seeded user would sign it out of other test files
  // running concurrently on the same database.
  const revoked = randomUUID();
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic revoked customer')",
    [revoked, revoked],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'customer')", [
    revoked,
    '00000000-0000-4000-8000-000000000106',
  ]);
  const a = await actorId(revoked);
  try {
    await db.pool.query('UPDATE memberships SET active=false WHERE user_id=$1', [revoked]);
    await a.agent.get('/api/v1/cases').expect(403);
    assert.equal((await a.agent.get('/api/v1/auth/session').expect(200)).body.csrf, a.csrf);
    await a.agent.delete('/api/v1/auth/session').set('Origin', origin).expect(403);
    await a.agent
      .delete('/api/v1/auth/session')
      .set('Origin', origin)
      .set('X-CSRF-Token', a.csrf)
      .expect(200);
    await a.agent.get('/api/v1/auth/session').expect(401);
  } finally {
    await db.pool.query('UPDATE memberships SET active=true WHERE user_id=$1', [revoked]);
  }
});
test('production configuration rejects local sign-in', () => {
  const prior = { ...process.env };
  try {
    process.env.NODE_ENV = 'production';
    process.env.DEV_LOGIN = 'true';
    assert.throws(() => loadConfig(), /Production requires/);
  } finally {
    process.env.NODE_ENV = prior.NODE_ENV;
    process.env.DEV_LOGIN = prior.DEV_LOGIN;
  }
});

test('production configuration rejects unverified database TLS and mismatched OIDC', () => {
  const names = [
    'NODE_ENV',
    'DEV_LOGIN',
    'DATABASE_URL',
    'APP_ORIGIN',
    'OIDC_ISSUER',
    'OIDC_CLIENT_ID',
    'OIDC_CLIENT_SECRET',
    'OIDC_REDIRECT_URI',
  ];
  const prior = names.map((name) => process.env[name]);
  try {
    const url = new URL(db.config.databaseUrl);
    url.searchParams.set('sslmode', 'require');
    Object.assign(process.env, {
      NODE_ENV: 'production',
      DEV_LOGIN: 'false',
      DATABASE_URL: url.href,
      APP_ORIGIN: 'https://eti.invalid',
      OIDC_ISSUER: 'https://oidc.invalid',
      OIDC_CLIENT_ID: 'synthetic',
      OIDC_CLIENT_SECRET: 'synthetic-only',
      OIDC_REDIRECT_URI: 'https://eti.invalid/api/v1/auth/callback',
    });
    assert.throws(() => loadConfig(), /sslmode=verify-full/);
    url.searchParams.set('sslmode', 'verify-full');
    process.env.DATABASE_URL = url.href;
    process.env.OIDC_ISSUER = 'http://oidc.invalid';
    assert.throws(() => loadConfig(), /Production OIDC/);
    process.env.OIDC_ISSUER = 'https://oidc.invalid';
    process.env.OIDC_REDIRECT_URI = 'https://wrong.invalid/api/v1/auth/callback';
    assert.throws(() => loadConfig(), /Production OIDC/);
  } finally {
    names.forEach((name, index) => {
      if (prior[index] === undefined) delete process.env[name];
      else process.env[name] = prior[index];
    });
  }
});

test('production database startup rejects its privileged migration identity', async () => {
  const privileged = new Database({ ...db.config, production: true, devLogin: false });
  try {
    await assert.rejects(
      privileged.verifyRole(),
      /Production connection must not be a privileged migration identity or table owner/,
    );
  } finally {
    await privileged.onModuleDestroy();
  }
});

test('QA-02/25 expired sessions and forged identity callback are rejected', async () => {
  // Expire only this sign-in's session: other test files sign the same seeded user in at the
  // same time (gop.test.ts), and expiring all of user 6's sessions made them fail with 401.
  const agent = request.agent(app.getHttpServer());
  const signIn = await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: user(6) })
    .expect(201);
  const cookie = ([] as string[])
    .concat(signIn.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('etravel_session='));
  assert.ok(cookie);
  const token = decodeURIComponent(cookie!.split(';')[0].slice('etravel_session='.length));
  const a = { agent };
  const expired = await db.pool.query(
    "UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",
    [hash(token)],
  );
  assert.equal(expired.rowCount, 1);
  await a.agent.get('/api/v1/cases').expect(401);
  await a.agent.delete('/api/v1/auth/session').set('Origin', origin).expect(200);
  await a.agent.get('/api/v1/auth/callback?state=forged').expect(400);
  const b = await actor(1);
  await b.agent
    .post('/api/v1/cases')
    .set('Origin', origin)
    .set('X-CSRF-Token', b.csrf)
    .set('Content-Type', 'application/json')
    .send('{broken')
    .expect(400);
});

test('QA-02 OIDC callback rejects expired and replayed state without creating a session', async () => {
  const state = randomUUID();
  const agent = request.agent(app.getHttpServer());
  await db.pool.query(
    "INSERT INTO oidc_transactions VALUES($1,'synthetic-verifier','synthetic-nonce',now()-interval '1 second')",
    [hash(state)],
  );
  await agent
    .get(`/api/v1/auth/callback?state=${state}`)
    .set('Cookie', `etravel_oidc=${state}`)
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, 'OIDC_REPLAY'));
  await db.pool.query(
    "UPDATE oidc_transactions SET expires_at=now()+interval '10 minutes' WHERE state_hash=$1",
    [hash(state)],
  );
  const prior = process.env.OIDC_ISSUER;
  try {
    process.env.OIDC_ISSUER = '';
    await agent
      .get(`/api/v1/auth/callback?state=${state}`)
      .set('Cookie', `etravel_oidc=${state}`)
      .expect(401)
      .expect(({ body }) => assert.equal(body.error.code, 'OIDC_VERIFICATION'));
  } finally {
    if (prior === undefined) delete process.env.OIDC_ISSUER;
    else process.env.OIDC_ISSUER = prior;
  }
  await agent
    .get(`/api/v1/auth/callback?state=${state}`)
    .set('Cookie', `etravel_oidc=${state}`)
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, 'OIDC_REPLAY'));
  await agent.get('/api/v1/auth/session').expect(401);
});

test('QA-02 OIDC code and PKCE exchange creates a session without self-provisioning access', async () => {
  const issuer = 'https://synthetic-issuer.example',
    clientId = 'synthetic-client',
    subject = `synthetic-${randomUUID()}`,
    redirectUri = `${origin}/api/v1/auth/callback`,
    priorFetch = globalThis.fetch,
    priorEnv = Object.fromEntries(
      ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_REDIRECT_URI'].map((key) => [
        key,
        process.env[key],
      ]),
    ),
    { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }),
    encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  let nonce = '',
    challenge = '',
    tokenIssuer = issuer,
    tokenAudience = clientId,
    tokenCalls = 0,
    discoveryAttempts = 0,
    invalidSignature = false,
    oidcApp: INestApplication | undefined;
  try {
    process.env.OIDC_ISSUER = issuer;
    process.env.OIDC_CLIENT_ID = clientId;
    process.env.OIDC_CLIENT_SECRET = 'synthetic-secret';
    process.env.OIDC_REDIRECT_URI = redirectUri;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === `${issuer}/.well-known/openid-configuration`) {
        if (++discoveryAttempts === 1) return Response.json({}, { status: 503 });
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          end_session_endpoint: `${issuer}/end-session`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
        });
      }
      if (url === `${issuer}/jwks`)
        return Response.json({
          keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test-key' }],
        });
      if (url === `${issuer}/token`) {
        const form = new URLSearchParams(init?.body as string);
        assert.equal(form.get('grant_type'), 'authorization_code');
        assert.equal(form.get('redirect_uri'), redirectUri);
        assert.equal(form.get('code'), 'synthetic-code');
        assert.equal(
          createHash('sha256')
            .update(form.get('code_verifier') ?? '')
            .digest('base64url'),
          challenge,
        );
        const now = Math.floor(Date.now() / 1000);
        const payload = `${encode({ alg: 'RS256', kid: 'test-key' })}.${encode({
          iss: tokenIssuer,
          sub: subject,
          aud: tokenAudience,
          iat: now,
          exp: now + 300,
          nonce,
          name: 'Synthetic OIDC Traveller',
        })}`;
        tokenCalls++;
        return Response.json({
          access_token: 'synthetic-access-token',
          token_type: 'Bearer',
          id_token: `${payload}.${sign('RSA-SHA256', Buffer.from(invalidSignature ? `${payload}.` : payload), privateKey).toString('base64url')}`,
        });
      }
      throw new Error(`Unexpected synthetic OIDC request: ${url}`);
    };
    oidcApp = await createApp(db.config);
    const agent = request.agent(oidcApp.getHttpServer());
    await agent
      .get('/api/v1/auth/login')
      .expect(503)
      .expect(({ body }) => {
        assert.equal(body.error.code, 'IDENTITY_UNAVAILABLE');
        assert.equal(body.error.message, 'Sign-in is temporarily unavailable. Try again.');
      });
    await agent.get('/api/v1/auth/session').expect(401);
    const login = await agent.get('/api/v1/auth/login').expect(302);
    assert.equal(discoveryAttempts, 2);
    const authorization = new URL(login.headers.location);
    assert.equal(authorization.origin, issuer);
    assert.equal(authorization.searchParams.get('redirect_uri'), redirectUri);
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authorization.searchParams.get('ui_locales'), 'en');
    nonce = authorization.searchParams.get('nonce') ?? '';
    challenge = authorization.searchParams.get('code_challenge') ?? '';
    assert.ok(nonce && challenge);
    const state = authorization.searchParams.get('state');
    assert.ok(state);
    await agent
      .get(`/api/v1/auth/callback?code=synthetic-code&state=${state}`)
      .expect(302)
      .expect('Location', origin);
    await agent.get('/api/v1/auth/session').expect(200);
    await agent.get('/api/v1/cases').expect(403);
    const linked = await db.pool.query(
      'SELECT id,first_signin_at IS NOT NULL AND last_signin_at IS NOT NULL AS stamped FROM users WHERE issuer=$1 AND subject=$2',
      [issuer, subject],
    );
    assert.equal(linked.rowCount, 1);
    // Sign-in times feed the admin console's pending access list (ADR-051).
    assert.equal(linked.rows[0].stamped, true);
    assert.equal(
      (
        await db.pool.query('SELECT count(*)::int AS n FROM memberships WHERE user_id=$1', [
          linked.rows[0].id,
        ])
      ).rows[0].n,
      0,
    );
    await agent
      .get(`/api/v1/auth/callback?code=synthetic-code&state=${state}`)
      .expect(400)
      .expect(({ body }) => assert.equal(body.error.code, 'OIDC_STATE'));
    // Sign-out hands the browser the broker's end-session URL, so the broker session ends too.
    const { csrf } = (await agent.get('/api/v1/auth/session').expect(200)).body;
    await agent
      .delete('/api/v1/auth/session')
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .expect(200)
      .expect(({ body }) => assert.equal(body.brokerLogout, `${issuer}/end-session`));
    await agent.get('/api/v1/auth/session').expect(401);
    const rejected = request.agent(oidcApp.getHttpServer());
    const retry = await rejected.get('/api/v1/auth/login').expect(302);
    const rejectedAuthorization = new URL(retry.headers.location);
    challenge = rejectedAuthorization.searchParams.get('code_challenge') ?? '';
    nonce = 'incorrect-synthetic-nonce';
    await rejected
      .get(
        `/api/v1/auth/callback?code=synthetic-code&state=${rejectedAuthorization.searchParams.get('state')}`,
      )
      .expect(401)
      .expect(({ body }) => assert.equal(body.error.code, 'OIDC_VERIFICATION'));
    assert.equal(tokenCalls, 2);
    await rejected.get('/api/v1/auth/session').expect(401);
    const forged = request.agent(oidcApp.getHttpServer());
    const forgedLogin = await forged.get('/api/v1/auth/login?lang=lo').expect(302);
    const forgedAuthorization = new URL(forgedLogin.headers.location);
    // The app's language reaches the broker; anything but Lao asks for English.
    assert.equal(forgedAuthorization.searchParams.get('ui_locales'), 'lo en');
    challenge = forgedAuthorization.searchParams.get('code_challenge') ?? '';
    nonce = forgedAuthorization.searchParams.get('nonce') ?? '';
    invalidSignature = true;
    await forged
      .get(
        `/api/v1/auth/callback?code=synthetic-code&state=${forgedAuthorization.searchParams.get('state')}`,
      )
      .expect(401)
      .expect(({ body }) => assert.equal(body.error.code, 'OIDC_VERIFICATION'));
    assert.equal(tokenCalls, 3);
    await forged.get('/api/v1/auth/session').expect(401);
    const wrongIssuer = request.agent(oidcApp.getHttpServer());
    const wrongIssuerLogin = await wrongIssuer.get('/api/v1/auth/login?lang=fr').expect(302);
    assert.equal(new URL(wrongIssuerLogin.headers.location).searchParams.get('ui_locales'), 'en');
    const wrongIssuerAuthorization = new URL(wrongIssuerLogin.headers.location);
    challenge = wrongIssuerAuthorization.searchParams.get('code_challenge') ?? '';
    nonce = wrongIssuerAuthorization.searchParams.get('nonce') ?? '';
    invalidSignature = false;
    tokenIssuer = 'https://other-synthetic-issuer.example';
    await wrongIssuer
      .get(
        `/api/v1/auth/callback?code=synthetic-code&state=${wrongIssuerAuthorization.searchParams.get('state')}`,
      )
      .expect(401)
      .expect(({ body }) => assert.equal(body.error.code, 'OIDC_VERIFICATION'));
    assert.equal(tokenCalls, 4);
    await wrongIssuer.get('/api/v1/auth/session').expect(401);
    const wrongAudience = request.agent(oidcApp.getHttpServer());
    const wrongAudienceLogin = await wrongAudience.get('/api/v1/auth/login').expect(302);
    const wrongAudienceAuthorization = new URL(wrongAudienceLogin.headers.location);
    challenge = wrongAudienceAuthorization.searchParams.get('code_challenge') ?? '';
    nonce = wrongAudienceAuthorization.searchParams.get('nonce') ?? '';
    tokenIssuer = issuer;
    tokenAudience = 'other-synthetic-client';
    await wrongAudience
      .get(
        `/api/v1/auth/callback?code=synthetic-code&state=${wrongAudienceAuthorization.searchParams.get('state')}`,
      )
      .expect(401)
      .expect(({ body }) => assert.equal(body.error.code, 'OIDC_VERIFICATION'));
    assert.equal(tokenCalls, 5);
    await wrongAudience.get('/api/v1/auth/session').expect(401);
    assert.equal(discoveryAttempts, 2);
  } finally {
    try {
      await oidcApp?.close();
    } finally {
      globalThis.fetch = priorFetch;
      for (const [key, value] of Object.entries(priorEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }
});

test('QA-22/26 officer grants enforce the active role and selected agency at API and RLS layers', async () => {
  // A dedicated officer: this test changes its role and adds a second agency, which would
  // change the seeded officer for other test files running concurrently.
  const officer = randomUUID();
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic tourism officer')",
    [officer, officer],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'tourism')", [
    officer,
    (await actor(3)).tenant,
  ]);
  const operator = await actor(2),
    tourism = await actorId(officer),
    frozen = await submit(operator, await create(operator, 'group')),
    agency = randomUUID();
  const quoted = (
      await send(operator, 'post', `/cases/${frozen.id}/quotes`, {
        productId: 'gold-demo',
        insurerId: 'demo-a',
      }).expect(201)
    ).body,
    q = quoted.quotes[0];
  await send(operator, 'post', `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(operator, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await send(operator, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(
    201,
  );
  await send(operator, 'post', `/cases/${frozen.id}/simulate-bind`, {
    quoteId: q.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(409);
  const tour = (await submitTour(operator, frozen)).tour;
  // Submitting grants the review to the seeded officer; hand this one to the dedicated officer.
  const handed = await db.pool.query(
    'UPDATE review_grants SET reviewer_id=$1 WHERE snapshot_id=$2 AND reviewer_id=$3',
    [officer, tour.snapshotId, user(3)],
  );
  assert.equal(handed.rowCount, 1);
  const decision = {
    snapshotHash: tour.snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Synthetic scoped review',
  };
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Second synthetic agency','agency')",
    [agency],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'tourism')", [
    officer,
    agency,
  ]);
  const assertHidden = async (tenantId: string) => {
    assert.deepEqual(
      (await tourism.agent.get('/api/v1/reviews').set('X-Tenant-ID', tenantId).expect(200)).body,
      [],
    );
    const page = (
      await tourism.agent.get('/api/v1/reviews/page').set('X-Tenant-ID', tenantId).expect(200)
    ).body;
    assert.equal(page.total, 0);
    assert.deepEqual(page.items, []);
    for (const status of ['pending', 'decided']) {
      const filtered = (
        await tourism.agent
          .get(`/api/v1/reviews/page?status=${status}`)
          .set('X-Tenant-ID', tenantId)
          .expect(200)
      ).body;
      assert.equal(filtered.total, 0);
      assert.deepEqual(filtered.items, []);
    }
    await send(tourism, 'post', `/reviews/${tour.snapshotId}/decisions`, decision)
      .set('X-Tenant-ID', tenantId)
      .expect(404);
    await db.tx({ userId: officer, tenantId }, async (client) => {
      for (const table of ['review_grants', 'snapshots', 'decisions', 'audit_events']) {
        const column = table === 'snapshots' ? 'id' : 'snapshot_id';
        assert.equal(
          (await client.query(`SELECT 1 FROM ${table} WHERE ${column}=$1`, [tour.snapshotId]))
            .rowCount,
          0,
          table,
        );
      }
    });
  };
  try {
    await assertHidden(agency);
    await db.pool.query(
      "UPDATE memberships SET role='security' WHERE user_id=$1 AND tenant_id=$2",
      [officer, tourism.tenant],
    );
    await assertHidden(tourism.tenant);
    await db.pool.query("UPDATE memberships SET role='tourism' WHERE user_id=$1 AND tenant_id=$2", [
      officer,
      tourism.tenant,
    ]);
    const queue = (
      await tourism.agent.get('/api/v1/reviews').set('X-Tenant-ID', tourism.tenant).expect(200)
    ).body;
    assert.ok(queue.some((r: { id: string }) => r.id === tour.snapshotId));
    const page = (
      await tourism.agent.get('/api/v1/reviews/page').set('X-Tenant-ID', tourism.tenant).expect(200)
    ).body;
    assert.ok(page.items.some((r: { id: string }) => r.id === tour.snapshotId));
    await send(tourism, 'post', `/reviews/${tour.snapshotId}/decisions`, decision)
      .set('X-Tenant-ID', tourism.tenant)
      .expect(201);
    await assertHidden(agency);
  } finally {
    await db.pool.query("UPDATE memberships SET role='tourism' WHERE user_id=$1 AND tenant_id=$2", [
      officer,
      tourism.tenant,
    ]);
    await db.pool.query('DELETE FROM memberships WHERE user_id=$1 AND tenant_id=$2', [
      officer,
      agency,
    ]);
    await db.pool.query('DELETE FROM organisations WHERE id=$1', [agency]);
  }
});

test('QA-16 unknown and declined simulation never produce downloadable coverage', async () => {
  const a = await actor(1);
  for (const outcome of ['unknown', 'decline']) {
    const c = await submit(a, await create(a));
    const quoted = (
      await send(a, 'post', `/cases/${c.id}/quotes`, {
        productId: 'gold-demo',
        insurerId: 'demo-a',
      }).expect(201)
    ).body;
    const q = quoted.quotes[0];
    await send(a, 'post', `/quotes/${q.id}/accept`, {
      termsVersion: q.termsVersion,
      accepted: true,
    }).expect(201);
    const p = (
      await send(a, 'post', `/quotes/${q.id}/payment`, {
        idempotencyKey: randomUUID(),
        method: 'card',
      }).expect(201)
    ).body;
    await send(a, 'post', `/cases/${c.id}/quotes`, {
      productId: 'platinum-demo',
      insurerId: 'demo-a',
    }).expect(409);
    await send(a, 'post', `/payments/${p.id}/simulate`, { outcome: 'success' }).expect(201);
    await send(a, 'post', `/cases/${c.id}/simulate-bind`, {
      quoteId: q.id,
      idempotencyKey: randomUUID(),
      outcome,
    }).expect(201);
    await a.agent.get(`/api/v1/cases/${c.id}/evidence`).expect(409);
  }
});

test('QA-23 payment transition racing revision preserves a single current version', async () => {
  const a = await actor(1),
    c = await submit(a, await create(a));
  const q = (
    await send(a, 'post', `/cases/${c.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body.quotes[0];
  await send(a, 'post', `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(201);
  const p = (
    await send(a, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  const results = await Promise.all([
    send(a, 'post', `/payments/${p.id}/simulate`, { outcome: 'success' }),
    send(a, 'post', `/cases/${c.id}/revise`, { expectedVersion: c.version }),
  ]);
  const statuses = results.map((r) => r.status).sort();
  const record = (
    await db.pool.query(
      'SELECT c.status,p.status AS payment_status FROM cases c JOIN quotes q ON q.case_id=c.id JOIN payments p ON p.quote_id=q.id WHERE c.id=$1',
      [c.id],
    )
  ).rows[0];
  const changing = (
    await db.pool.query(
      "SELECT 1 FROM policy_replacements WHERE case_id=$1 AND status='open' AND from_snapshot=$2",
      [c.id, c.snapshotId],
    )
  ).rowCount;
  if (statuses[1] === 201) {
    // Paid first, then revised: the revision opens a change of the paid ePolicy, which stays
    // in force until the new version is paid (ADR-103).
    assert.equal(record.payment_status, 'SIMULATED_SUCCEEDED');
    assert.equal(changing, 1);
  } else {
    assert.deepEqual(statuses, [201, 409]);
    assert.equal(changing, 0);
    assert.ok(
      record.status === 'SUBMITTED'
        ? record.payment_status === 'SIMULATED_SUCCEEDED'
        : record.payment_status === 'PENDING',
    );
  }
});

test('PR-02 versioned profiles enforce membership, encryption, stale writes and frozen references', async () => {
  const customer = await actor(1),
    other = await actor(6),
    operator = await actor(2),
    preparer = await actor(7);
  assert.equal((await customer.agent.get('/api/v1/profile').expect(200)).body.version, 0);
  const details = {
    displayName: 'Synthetic Mali',
    contactEmail: 'synthetic@example.test',
    contactPhone: '000000',
    nationality: 'LA',
  };
  const attempts = await Promise.all([
    send(customer, 'put', '/profile', { expectedVersion: 0, details }),
    send(customer, 'put', '/profile', { expectedVersion: 0, details }),
  ]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const profile = (await customer.agent.get('/api/v1/profile').expect(200)).body;
  assert.equal(profile.version, 1);
  assert.deepEqual(profile.details, details);
  assert.equal((await other.agent.get('/api/v1/profile').expect(200)).body.details, null);
  await send(other, 'put', '/profile', {
    expectedVersion: 0,
    details: { ...details, displayName: 'Other owner' },
  }).expect(200);
  await db.tx({ userId: user(6), tenantId: other.tenant }, async (client) =>
    assert.equal(
      (
        await client.query("SELECT 1 FROM profile_versions WHERE owner_id=$1 AND kind='personal'", [
          user(1),
        ])
      ).rowCount,
      0,
    ),
  );
  const stored = (
    await db.pool.query(
      "SELECT payload FROM profile_versions WHERE owner_id=$1 AND kind='personal'",
      [user(1)],
    )
  ).rows[0].payload;
  assert.ok(!stored.includes('Synthetic Mali'));
  await assert.rejects(
    db.pool.query("UPDATE profile_versions SET payload='changed' WHERE owner_id=$1", [user(1)]),
    /Immutable/,
  );
  const company = {
    legalName: 'Synthetic Mekong Tours',
    contactEmail: 'office@example.test',
    contactPhone: '001122',
    registrationReference: 'DEMO-REG',
  };
  await send(preparer, 'put', '/profile', { expectedVersion: 0, details: company }).expect(200);
  assert.deepEqual((await operator.agent.get('/api/v1/profile').expect(200)).body.details, company);
  const frozen = await submit(customer, await create(customer));
  const snapshot = (
    await db.pool.query('SELECT payload FROM snapshots WHERE id=$1', [frozen.snapshotId])
  ).rows[0].payload;
  const frozenProfile = decrypt<{
    profile: { tenantId: string; kind: string; ownerId: string; version: number };
  }>(snapshot, `${customer.tenant}:${frozen.snapshotId}`, db.config.key).profile;
  assert.deepEqual(frozenProfile, {
    tenantId: customer.tenant,
    kind: 'personal',
    ownerId: user(1),
    version: 1,
  });
  await send(customer, 'put', '/profile', {
    expectedVersion: 1,
    details: { ...details, displayName: 'Synthetic updated' },
  }).expect(200);
  assert.equal(
    decrypt<{ profile: { version: number } }>(
      snapshot,
      `${customer.tenant}:${frozen.snapshotId}`,
      db.config.key,
    ).profile.version,
    1,
  );
});

test('role change cannot bind an individual case to a company profile', async () => {
  // A dedicated customer: a seeded one would lose its role in other test files running
  // concurrently on the same database (gop.test.ts signs in as the first traveller).
  const changed = randomUUID();
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic changed-role customer')",
    [changed, changed],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'customer')", [
    changed,
    '00000000-0000-4000-8000-000000000106',
  ]);
  const customer = await actorId(changed),
    c = await create(customer);
  await db.pool.query("UPDATE memberships SET role='submitter' WHERE user_id=$1 AND tenant_id=$2", [
    changed,
    customer.tenant,
  ]);
  try {
    const reassigned = await actorId(changed);
    await send(reassigned, 'post', `/cases/${c.id}/submit`, {
      expectedVersion: c.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(403);
    assert.equal(
      (await reassigned.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body.status,
      'DRAFT',
    );
  } finally {
    await db.pool.query(
      "UPDATE memberships SET role='customer' WHERE user_id=$1 AND tenant_id=$2",
      [changed, customer.tenant],
    );
  }
});

test('application pages filter inside tenant scope without truncating after 100 items', async () => {
  const own = await actor(6),
    other = await actor(1);
  const created = [];
  for (let i = 0; i < 25; i++) created.push(await create(own));
  const first = (await own.agent.get('/api/v1/cases/page?state=draft').expect(200)).body;
  assert.equal(first.items.length, 20);
  assert.equal(first.nextOffset, 20);
  const second = (await own.agent.get('/api/v1/cases/page?state=draft&offset=20').expect(200)).body;
  assert.equal(second.items.length, 5);
  assert.equal(second.nextOffset, null);
  assert.equal(
    new Set([...first.items, ...second.items].map((c: { id: string }) => c.id)).size,
    25,
  );
  const match = (await own.agent.get('/api/v1/cases/page?q=' + created[0].reference).expect(200))
    .body;
  assert.equal(match.total, 1);
  assert.equal(match.items[0].id, created[0].id);
  assert.equal(
    (await other.agent.get('/api/v1/cases/page?q=' + created[0].reference).expect(200)).body.total,
    0,
  );
  assert.equal((await own.agent.get('/api/v1/cases/page?q=%25').expect(200)).body.total, 0);
  await own.agent.get('/api/v1/cases/page?offset=10001').expect(400);
});

test('PR-06 import preview lineage is scoped, keyed and applied only with matching draft rows', async () => {
  const operator = await actor(2),
    preparer = await actor(7),
    unrelated = await actor(5),
    c = await create(operator, 'group');
  const csv =
    'name,nationality,birthDate,documentNumber\nSynthetic Import,LA,1990-01-01,TEST-IMPORT\n';
  await send(unrelated, 'post', '/imports/preview', {
    caseId: c.id,
    sourceKind: 'csv',
    csv,
  }).expect(404);
  const preview = (
    await send(preparer, 'post', '/imports/preview', {
      caseId: c.id,
      sourceKind: 'csv',
      csv,
    }).expect(201)
  ).body;
  assert.equal(preview.rows.length, 1);
  assert.equal(preview.errors.length, 0);
  const importRequest = {
    expectedVersion: 1,
    payload: { ...c.payload, travellers: preview.rows },
    importBatchId: preview.batchId,
  };
  const [savedResponse, simultaneousResponse] = await Promise.all([
    send(preparer, 'put', `/cases/${c.id}`, importRequest).expect(200),
    send(preparer, 'put', `/cases/${c.id}`, importRequest).expect(200),
  ]);
  const saved = savedResponse.body;
  assert.equal(simultaneousResponse.body.version, 2);
  assert.equal(saved.imports[0].appliedVersion, 2);
  assert.equal(saved.imports[0].sourceKind, 'csv');
  assert.equal(saved.imports[0].selectedSourceRows, null);
  assert.ok(!JSON.stringify(saved.imports).includes('TEST-IMPORT'));
  const replay = (await send(preparer, 'put', `/cases/${c.id}`, importRequest).expect(200)).body;
  assert.equal(replay.version, 2);
  assert.equal(replay.imports[0].appliedVersion, 2);
  assert.equal(
    (
      await db.pool.query(
        "SELECT count(*)::int AS n FROM audit_events WHERE case_id=$1 AND action='manifest.import.applied'",
        [c.id],
      )
    ).rows[0].n,
    1,
  );
  await send(operator, 'put', `/cases/${c.id}`, importRequest).expect(409);
  const stored = (
    await db.pool.query('SELECT source_digest,rows_digest FROM import_batches WHERE id=$1', [
      preview.batchId,
    ])
  ).rows[0];
  assert.ok(!JSON.stringify(stored).includes('TEST-IMPORT'));
  await assert.rejects(
    db.pool.query('DELETE FROM import_batches WHERE id=$1', [preview.batchId]),
    /Immutable/,
  );
  await send(preparer, 'put', `/cases/${c.id}`, {
    expectedVersion: 2,
    payload: saved.payload,
    importBatchId: preview.batchId,
  }).expect(409);
  const another = await send(operator, 'post', '/imports/preview', {
    caseId: c.id,
    sourceKind: 'csv',
    csv,
  }).expect(201);
  await send(operator, 'put', `/cases/${c.id}`, {
    expectedVersion: 2,
    payload: { ...saved.payload, travellers: [{ ...preview.rows[0], name: 'Changed row' }] },
    importBatchId: another.body.batchId,
  }).expect(409);
  const after = (await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body;
  assert.equal(after.version, 2);
  assert.equal(after.imports[0].appliedVersion, null);
  await db.tx({ userId: user(5), tenantId: unrelated.tenant }, async (client) =>
    assert.equal(
      (await client.query('SELECT 1 FROM import_batches WHERE id=$1', [preview.batchId])).rowCount,
      0,
    ),
  );
  const changed = (
    await send(preparer, 'put', `/cases/${c.id}`, {
      expectedVersion: 2,
      payload: { ...saved.payload, destination: 'Vang Vieng' },
    }).expect(200)
  ).body;
  assert.equal(changed.version, 3);
  await send(preparer, 'put', `/cases/${c.id}`, importRequest).expect(409);
});

test('case import history pages older batches without exposing another tenant or source values', async () => {
  const operator = await actor(2),
    unrelated = await actor(5),
    c = await create(operator, 'group'),
    csv =
      'name,nationality,birthDate,documentNumber\nSynthetic History,LA,1990-01-01,TEST-HISTORY\n';
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) {
    const preview = (
      await send(operator, 'post', '/imports/preview', {
        caseId: c.id,
        sourceKind: 'csv',
        csv,
      }).expect(201)
    ).body;
    ids.push(preview.batchId);
  }
  const detail = (await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body;
  assert.equal(detail.imports.length, 10);
  assert.ok(detail.importsNextCursor);
  await send(operator, 'post', '/imports/preview', {
    caseId: c.id,
    sourceKind: 'csv',
    csv,
  }).expect(201);
  const older = (
    await operator.agent
      .get(`/api/v1/cases/${c.id}/imports?cursor=${encodeURIComponent(detail.importsNextCursor)}`)
      .expect(200)
  ).body;
  assert.deepEqual(
    older.items.map((item: { id: string }) => item.id),
    ids.slice(0, 2).reverse(),
  );
  assert.equal(older.nextCursor, null);
  assert.ok(!JSON.stringify({ detail: detail.imports, older }).includes('TEST-HISTORY'));
  await unrelated.agent.get(`/api/v1/cases/${c.id}/imports`).expect(404);
  await operator.agent.get(`/api/v1/cases/${c.id}/imports?cursor=invalid`).expect(400);
  await operator.agent
    .get(
      `/api/v1/cases/${c.id}/imports?cursor=${encodeURIComponent('2026-02-30T00:00:00.000000Z|' + ids[0])}`,
    )
    .expect(400);
});
test('invalid manifest preview counts unique valid rows but cannot apply a partial roster', async () => {
  const operator = await actor(2),
    c = await create(operator, 'group');
  const preview = (
    await send(operator, 'post', '/imports/preview', {
      caseId: c.id,
      sourceKind: 'csv',
      csv: 'name,nationality,birthDate,documentNumber\nSynthetic A,LA,1990-01-01,TEST-DUPLICATE\nSynthetic B,LA,1990-01-01,TEST-DUPLICATE\n',
    }).expect(201)
  ).body;
  assert.equal(preview.rows.length, 1);
  assert.equal(preview.errors.length, 1);
  await send(operator, 'put', `/cases/${c.id}`, {
    expectedVersion: c.version,
    payload: { ...c.payload, travellers: preview.rows },
    importBatchId: preview.batchId,
  }).expect(409);
  const current = (await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body;
  assert.equal(current.version, c.version);
  assert.equal(current.imports[0].acceptedCount, 1);
  assert.equal(current.imports[0].errorCount, 1);
  assert.equal(current.imports[0].appliedVersion, null);
});
test('selected valid preview rows apply atomically while invalid and unselected rows stay out', async () => {
  const operator = await actor(2),
    preparer = await actor(7),
    c = await create(operator, 'group');
  const preview = (
    await send(operator, 'post', '/imports/preview', {
      caseId: c.id,
      sourceKind: 'csv',
      csv: [
        'name,nationality,birthDate,documentNumber',
        'Synthetic A,LA,1990-01-01,TEST-SELECT-A',
        'Invalid B,11,1990-01-01,TEST-SELECT-B',
        'Synthetic C,LA,1990-01-01,TEST-SELECT-C',
        'Synthetic D,LA,1990-01-01,TEST-SELECT-D',
      ].join('\n'),
    }).expect(201)
  ).body;
  assert.equal(preview.rows.length, 3);
  assert.equal(preview.errors.length, 1);
  assert.deepEqual(preview.sourceRows, [2, 4, 5]);
  assert.equal(preview.rowProofs.length, 3);
  const selected = [0, 2];
  const request = {
    expectedVersion: c.version,
    payload: { ...c.payload, travellers: selected.map((index) => preview.rows[index]) },
    importBatchId: preview.batchId,
    importSelection: selected.map((index) => ({
      index,
      sourceRow: preview.sourceRows[index],
      proof: preview.rowProofs[index],
    })),
  };
  await send(preparer, 'put', `/cases/${c.id}`, request).expect(409);
  await send(operator, 'put', `/cases/${c.id}`, {
    ...request,
    payload: {
      ...request.payload,
      travellers: [{ ...preview.rows[0], name: 'Changed A' }, preview.rows[2]],
    },
  }).expect(409);
  await send(operator, 'put', `/cases/${c.id}`, {
    ...request,
    importSelection: [request.importSelection[0], request.importSelection[0]],
  }).expect(409);
  await send(operator, 'put', `/cases/${c.id}`, {
    ...request,
    importSelection: [{ ...request.importSelection[0], sourceRow: 3 }, request.importSelection[1]],
  }).expect(409);
  const saved = (await send(operator, 'put', `/cases/${c.id}`, request).expect(200)).body;
  assert.deepEqual(
    saved.payload.travellers.map((traveller: { name: string }) => traveller.name),
    ['Synthetic A', 'Synthetic D'],
  );
  assert.equal(saved.version, c.version + 1);
  assert.equal(saved.imports[0].appliedVersion, saved.version);
  assert.deepEqual(saved.imports[0].selectedSourceRows, [2, 5]);
  const lineage = async () =>
    (
      await db.pool.query(
        'SELECT selected_source_rows,selection_digest FROM import_batches WHERE id=$1',
        [preview.batchId],
      )
    ).rows[0];
  const applied = await lineage();
  assert.deepEqual(applied.selected_source_rows, [2, 5]);
  assert.match(applied.selection_digest, /^[0-9a-f]{64}$/);
  assert.equal(
    (await send(operator, 'put', `/cases/${c.id}`, request).expect(200)).body.version,
    2,
  );
  const edited = (
    await send(operator, 'put', `/cases/${c.id}`, {
      expectedVersion: saved.version,
      payload: { ...saved.payload, destination: 'Updated after import' },
    }).expect(200)
  ).body;
  assert.deepEqual(edited.imports[0].selectedSourceRows, [2, 5]);
  assert.deepEqual(await lineage(), applied);
  await assert.rejects(
    db.tx({ userId: user(2), tenantId: operator.tenant }, (client) =>
      client.query('UPDATE import_batches SET selected_source_rows=$1 WHERE id=$2', [
        [4],
        preview.batchId,
      ]),
    ),
  );
  assert.deepEqual(await lineage(), applied);
  assert.equal(
    (
      await db.pool.query(
        "SELECT count(*)::int AS n FROM audit_events WHERE case_id=$1 AND action='manifest.import.applied'",
        [c.id],
      )
    ).rows[0].n,
    1,
  );
});
test('individual purchaser can import named friends without creating TeleTour access', async () => {
  const customer = await actor(1),
    other = await actor(6),
    c = await create(customer);
  const csv =
    'name,nationality,birthDate,documentNumber\nSynthetic Friend,LA,1990-01-01,TEST-FRIEND\n';
  await send(other, 'post', '/imports/preview', { caseId: c.id, sourceKind: 'csv', csv }).expect(
    404,
  );
  const preview = (
    await send(customer, 'post', '/imports/preview', {
      caseId: c.id,
      sourceKind: 'csv',
      csv,
    }).expect(201)
  ).body;
  const saved = (
    await send(customer, 'put', `/cases/${c.id}`, {
      expectedVersion: c.version,
      payload: { ...c.payload, travellers: preview.rows },
      importBatchId: preview.batchId,
    }).expect(200)
  ).body;
  assert.equal(saved.travellerCount, 1);
  assert.equal(saved.kind, 'individual');
  assert.equal(saved.imports[0].appliedVersion, 2);
});
test('proposed quote rejects an ineligible duration and persists the exact band total', async () => {
  const customer = await actor(1);
  const c = await submit(customer, await create(customer));
  await send(customer, 'post', `/cases/${c.id}/quotes`, {
    productId: 'platinum-demo',
    insurerId: 'demo-a',
  }).expect(422);
  const quoted = (
    await send(customer, 'post', `/cases/${c.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body;
  assert.equal(quoted.quotes[0].amountMinor, 6950000);
  assert.equal(quoted.quotes[0].synthetic, true);
});
test('Phase 0 portal roles hold only their own jurisdiction and get no case access', async () => {
  const operator = await actor(2),
    groupCase = await create(operator, 'group'),
    province = await actor(13),
    border = await actor(14);
  const provinceMe = (await province.agent.get('/api/v1/me').expect(200)).body;
  assert.equal(provinceMe.role, 'gov_province');
  assert.deepEqual(
    provinceMe.jurisdictions.map((j: { scope: string; code: string }) => [j.scope, j.code]),
    [['province', '6']],
  );
  const borderMe = (await border.agent.get('/api/v1/me').expect(200)).body;
  assert.deepEqual(
    borderMe.jurisdictions.map((j: { scope: string; code: string }) => [j.scope, j.code]),
    [['checkpoint', '20']],
  );
  // Every case, review and insurer action names its roles, so the new roles are refused.
  for (const officer of [province, border]) {
    for (const path of ['/cases', '/cases/page', '/reviews', '/reviews/page', '/insurer/tasks'])
      await officer.agent.get('/api/v1' + path).expect(403);
    await officer.agent.get(`/api/v1/cases/${groupCase.id}`).expect(403);
    await send(officer, 'post', '/cases', draft()).expect(403);
  }
  // A new-role membership inside the operator's own tenant still reads no cases (RLS).
  await db.pool.query(
    "INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'gov_province')",
    [user(13), operator.tenant],
  );
  try {
    await db.tx({ userId: user(13), tenantId: operator.tenant }, async (client) => {
      assert.equal((await client.query('SELECT 1 FROM cases')).rowCount, 0);
      assert.equal((await client.query('SELECT 1 FROM jurisdiction_assignments')).rowCount, 0);
    });
    await province.agent
      .get(`/api/v1/cases/${groupCase.id}`)
      .set('X-Tenant-ID', operator.tenant)
      .expect(403);
  } finally {
    await db.pool.query('DELETE FROM memberships WHERE user_id=$1 AND tenant_id=$2', [
      user(13),
      operator.tenant,
    ]);
  }
  // Each officer reads only their own assignment, and only in the selected tenant.
  await db.tx({ userId: user(13), tenantId: province.tenant }, async (client) => {
    const rows = (await client.query('SELECT user_id,code FROM jurisdiction_assignments')).rows;
    assert.deepEqual(rows, [{ user_id: user(13), code: '6' }]);
    const codes = await client.query("SELECT actor_jurisdiction_codes('province') AS code");
    assert.deepEqual(codes.rows, [{ code: '6' }]);
    const none = await client.query("SELECT actor_jurisdiction_codes('checkpoint') AS code");
    assert.equal(none.rowCount, 0);
    await assert.rejects(
      client.query(
        "INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version) VALUES($1,$2,$3,'province','1','Vientiane capital','test')",
        [randomUUID(), user(13), province.tenant],
      ),
      /permission denied/,
    );
  });
  await db.tx({ userId: user(13), tenantId: border.tenant }, async (client) =>
    assert.equal((await client.query('SELECT 1 FROM jurisdiction_assignments')).rowCount, 0),
  );
  await db.tx({ userId: user(14), tenantId: border.tenant }, async (client) => {
    const rows = (await client.query('SELECT user_id,code FROM jurisdiction_assignments')).rows;
    assert.deepEqual(rows, [{ user_id: user(14), code: '20' }]);
  });
  // A role holds only its matching scope, and a role change cannot strand an assignment.
  await assert.rejects(
    db.pool.query(
      "INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version) VALUES($1,$2,$3,'province','6','Louang Phabang','test')",
      [randomUUID(), user(14), border.tenant],
    ),
    /cannot hold a province jurisdiction/,
  );
  await assert.rejects(
    db.pool.query(
      "INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version) VALUES($1,$2,$3,'checkpoint','20','Boten','test')",
      [randomUUID(), user(2), operator.tenant],
    ),
    /cannot hold a checkpoint jurisdiction/,
  );
  await assert.rejects(
    db.pool.query("UPDATE memberships SET role='border' WHERE user_id=$1 AND tenant_id=$2", [
      user(13),
      province.tenant,
    ]),
    /Deactivate jurisdiction assignments/,
  );
});
test('Phase 0 feature flags default off and tenant rules never cross tenants', async () => {
  const submitter = await actor(2),
    unrelated = await actor(5),
    traveller = await actor(1);
  const operatorTenant = submitter.tenant;
  const flagsOf = async (a: Awaited<ReturnType<typeof actor>>, tenant?: string) => {
    const req = a.agent.get('/api/v1/me');
    if (tenant) req.set('X-Tenant-ID', tenant);
    return (await req.expect(200)).body.flags as Record<string, boolean>;
  };
  // (a) Seeded flags exist and are all off for every actor.
  for (const a of [submitter, unrelated, traveller]) {
    const flags = await flagsOf(a);
    for (const key of ['ui.portal-accent-band', 'portal.hospital', 'portal.border'])
      assert.equal(flags[key], false, key);
  }
  const key = `test.flag-${randomUUID().slice(0, 8)}`;
  await db.pool.query("INSERT INTO feature_flags(key,description) VALUES($1,'API test flag')", [
    key,
  ]);
  try {
    assert.equal((await flagsOf(submitter))[key], false);
    // (b) A tenant rule turns the flag on for that tenant only, whatever the role.
    await db.pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true)',
      [randomUUID(), key, operatorTenant],
    );
    assert.equal((await flagsOf(submitter))[key], true);
    assert.equal((await flagsOf(traveller, operatorTenant))[key], true, 'preparer in tenant');
    assert.equal((await flagsOf(traveller))[key], false, 'same user, own tenant');
    // (c) Cross-tenant negative: the rule is invisible and ineffective in another tenant,
    // even for the same role.
    assert.equal((await flagsOf(unrelated))[key], false);
    await db.tx({ userId: user(5), tenantId: unrelated.tenant }, async (client) => {
      const rules = await client.query('SELECT 1 FROM feature_flag_rules WHERE flag_key=$1', [key]);
      assert.equal(rules.rowCount, 0);
    });
    // Precedence in the database: tenant+role beats tenant, which beats role.
    await db.pool.query(
      "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,role,enabled) VALUES($1,$2,$3,'submitter',false),($4,$2,NULL,'preparer',false)",
      [randomUUID(), key, operatorTenant, randomUUID()],
    );
    assert.equal((await flagsOf(submitter))[key], false, 'tenant+role rule wins');
    assert.equal((await flagsOf(traveller, operatorTenant))[key], true, 'tenant beats role');
    await db.pool.query(
      "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,role,enabled) VALUES($1,$2,NULL,'submitter',true)",
      [randomUUID(), key],
    );
    assert.equal((await flagsOf(unrelated))[key], true, 'role rule applies across tenants');
    assert.equal((await flagsOf(submitter))[key], false, 'tenant+role still wins');
    // The same scope cannot hold two rules, including the NULL tenant case.
    await assert.rejects(
      db.pool.query(
        "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,role,enabled) VALUES($1,$2,NULL,'submitter',false)",
        [randomUUID(), key],
      ),
      /duplicate key/,
    );
    // (d) The runtime role reads flags but cannot change them.
    await db.tx({ userId: user(2), tenantId: operatorTenant }, async (client) => {
      for (const sql of [
        "INSERT INTO feature_flags(key,description) VALUES('test.denied','denied')",
        'UPDATE feature_flags SET default_enabled=true WHERE key=$1',
        'DELETE FROM feature_flags WHERE key=$1',
      ]) {
        await client.query('SAVEPOINT flag_write');
        await assert.rejects(
          client.query(sql, sql.includes('$1') ? [key] : []),
          /permission denied/,
          sql,
        );
        await client.query('ROLLBACK TO SAVEPOINT flag_write');
      }
      for (const [sql, params] of [
        [
          'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true)',
          [randomUUID(), key, operatorTenant],
        ],
        ['UPDATE feature_flag_rules SET enabled=true WHERE flag_key=$1', [key]],
        ['DELETE FROM feature_flag_rules WHERE flag_key=$1', [key]],
      ] as const) {
        await client.query('SAVEPOINT rule_write');
        await assert.rejects(client.query(sql, [...params]), /permission denied/, sql);
        await client.query('ROLLBACK TO SAVEPOINT rule_write');
      }
    });
  } finally {
    await db.pool.query('DELETE FROM feature_flags WHERE key=$1', [key]);
  }
});
test('in-app notifications: one per event and recipient, private to the user and tenant', async () => {
  const preparer = await actor(7),
    submitter = await actor(2),
    colleague = await actor(1),
    unrelated = await actor(5);
  const operatorTenant = submitter.tenant;
  // The preparer owns the group case; the submitter submits, quotes and pays for it.
  const draftCase = await create(preparer, 'group');
  const submitBody = {
    expectedVersion: draftCase.version,
    idempotencyKey: randomUUID(),
    attested: true,
  };
  const submitted = (
    await send(submitter, 'post', `/cases/${draftCase.id}/submit`, submitBody).expect(201)
  ).body;
  // A retried submit with the same key adds nothing.
  await send(submitter, 'post', `/cases/${draftCase.id}/submit`, submitBody).expect(201);
  const quote = (
    await send(submitter, 'post', `/cases/${draftCase.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body.quotes[0];
  await send(submitter, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(submitter, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  for (let i = 0; i < 2; i++)
    await send(submitter, 'post', `/payments/${payment.id}/simulate`, {
      outcome: 'success',
    }).expect(201);
  const rows = (
    await db.pool.query(
      'SELECT user_id,kind,source_id,params FROM notifications WHERE case_id=$1 ORDER BY kind,user_id',
      [draftCase.id],
    )
  ).rows;
  // Exactly one notification per event for each of the case owner and the acting user.
  const kinds = [
    'application.submitted',
    'insurer.prereview.queued',
    'payment.succeeded',
    'quote.offered',
  ];
  assert.deepEqual(
    rows.map((r) => [r.kind, r.user_id]),
    kinds.flatMap((kind) => [
      [kind, user(2)],
      [kind, user(7)],
    ]),
  );
  assert.equal(rows.find((r) => r.kind === 'quote.offered').source_id, quote.id);
  for (const r of rows) assert.deepEqual(r.params, { reference: submitted.reference });
  // ADR-092 (NT4): the insurer who has to act is told, once, with no case id (another tenant).
  const assigned = (
    await db.pool.query(
      "SELECT user_id,case_id FROM notifications WHERE kind='insurer.prereview.assigned' AND params->>'reference'=$1",
      [submitted.reference],
    )
  ).rows;
  assert.ok(assigned.some((r) => r.user_id === user(8)));
  assert.ok(assigned.every((r) => r.case_id === null && ![user(2), user(7)].includes(r.user_id)));
  // Each recipient sees only their own rows, newest first, with no personal data.
  const inbox = async (a: Awaited<ReturnType<typeof actor>>, query = '') =>
    (await a.agent.get('/api/v1/notifications' + query).expect(200)).body;
  const own = await inbox(preparer);
  const forCase = own.items.filter(
    (n: { params: { reference?: string } }) => n.params.reference === submitted.reference,
  );
  assert.deepEqual(forCase.map((n: { kind: string }) => n.kind).sort(), kinds);
  assert.ok(forCase.every((n: { readAt: string | null }) => n.readAt === null));
  assert.ok(
    forCase.every(
      (n: { titleKey: string; kind: string }) => n.titleKey === `notifications.${n.kind}`,
    ),
  );
  const text = JSON.stringify(own);
  for (const secret of [
    draftCase.payload.travellers[0].name,
    draftCase.payload.travellers[0].documentNumber,
    draftCase.payload.travellers[0].birthDate,
    'Phet',
    'Sone',
  ])
    assert.ok(!text.includes(secret), 'notification text must not carry personal data');
  const me = (await preparer.agent.get('/api/v1/me').expect(200)).body;
  assert.equal(me.unreadNotifications, own.unread);
  assert.equal(me.flags['ui.notifications'], false, 'the bell ships dark');
  assert.equal(me.flags['traveller.app'], false, 'the traveller app ships dark (ADR-024)');
  // Cross-user, same tenant: a colleague cannot list or mark someone else's notification.
  const submitterNote = (await inbox(submitter)).items.find(
    (n: { params: { reference?: string } }) => n.params.reference === submitted.reference,
  );
  const colleagueInbox = await inbox(colleague, ''); // own tenant
  assert.ok(!JSON.stringify(colleagueInbox).includes(submitted.reference));
  const inOperatorTenant = (
    await colleague.agent
      .get('/api/v1/notifications')
      .set('X-Tenant-ID', operatorTenant)
      .expect(200)
  ).body;
  assert.ok(!JSON.stringify(inOperatorTenant).includes(submitted.reference));
  await send(preparer, 'post', `/notifications/${submitterNote.id}/read`, {}).expect(404);
  // Cross-tenant: another operator cannot reach it either.
  await send(unrelated, 'post', `/notifications/${submitterNote.id}/read`, {}).expect(404);
  await send(unrelated, 'post', '/notifications/read-all', {}).expect(201);
  assert.equal(
    (await db.pool.query('SELECT read_at FROM notifications WHERE id=$1', [submitterNote.id]))
      .rows[0].read_at,
    null,
  );
  // Runtime role evidence: RLS hides other users' and other tenants' rows.
  for (const scope of [
    { userId: user(1), tenantId: operatorTenant },
    { userId: user(2), tenantId: unrelated.tenant },
    { userId: user(5), tenantId: unrelated.tenant },
  ])
    await db.tx(scope, async (client) => {
      assert.equal(
        (await client.query('SELECT 1 FROM notifications WHERE id=$1', [submitterNote.id]))
          .rowCount,
        0,
      );
      assert.equal(
        (
          await client.query('UPDATE notifications SET read_at=now() WHERE id=$1', [
            submitterNote.id,
          ])
        ).rowCount,
        0,
      );
    });
  await db
    .tx({ userId: user(2), tenantId: operatorTenant }, async (client) => {
      const attempt = async (sql: string, params: unknown[], pattern: RegExp) => {
        await client.query('SAVEPOINT n');
        await assert.rejects(client.query(sql, params), pattern, sql);
        await client.query('ROLLBACK TO SAVEPOINT n');
      };
      // Only read_at may change, never back to unread, and nothing may be deleted.
      for (const sql of [
        "UPDATE notifications SET kind='quote.offered' WHERE id=$1",
        'UPDATE notifications SET user_id=user_id WHERE id=$1',
        "UPDATE notifications SET params='{}' WHERE id=$1",
        'DELETE FROM notifications WHERE id=$1',
      ])
        await attempt(sql, [submitterNote.id], /permission denied/);
      await client.query('UPDATE notifications SET read_at=now() WHERE id=$1', [submitterNote.id]);
      await attempt(
        'UPDATE notifications SET read_at=NULL WHERE id=$1',
        [submitterNote.id],
        /only moves from unread to read/,
      );
      const insert =
        "INSERT INTO notifications(id,user_id,tenant_id,case_id,kind,title_key,source_id,params) VALUES($1,$2,$3,$4,'quote.offered','notifications.quote.offered',$5,$6)";
      // Not into another tenant, not for a non-member, not for an arbitrary colleague.
      await attempt(
        insert,
        [randomUUID(), user(5), unrelated.tenant, null, randomUUID(), '{}'],
        /row-level security/,
      );
      await attempt(
        insert,
        [randomUUID(), user(5), operatorTenant, null, randomUUID(), '{}'],
        /row-level security/,
      );
      await attempt(
        insert,
        [randomUUID(), user(1), operatorTenant, null, randomUUID(), '{}'],
        /row-level security/,
      );
      await attempt(
        insert,
        [randomUUID(), user(1), operatorTenant, draftCase.id, randomUUID(), '{}'],
        /row-level security/,
      );
      // Params hold the case reference only.
      await attempt(
        insert,
        [
          randomUUID(),
          user(2),
          operatorTenant,
          null,
          randomUUID(),
          JSON.stringify({ name: 'Synthetic Traveller' }),
        ],
        /check constraint/,
      );
      await attempt(
        insert,
        [
          randomUUID(),
          user(2),
          operatorTenant,
          null,
          randomUUID(),
          JSON.stringify({ reference: 'x' }),
        ],
        /check constraint/,
      );
      // The owner of a case the actor can see may be notified; a repeat adds nothing.
      const { notify } = await import('../server/notifications.js');
      const source = randomUUID();
      for (let i = 0; i < 2; i++)
        await notify(
          client,
          { tenantId: operatorTenant },
          {
            recipients: [user(7), user(7), user(5)],
            caseId: draftCase.id,
            kind: 'quote.offered',
            sourceId: source,
            reference: 'Synthetic Traveller',
          },
        );
      return source;
    })
    .then(async (source) => {
      // One row for the owner; the non-member is skipped and a non-reference param dropped.
      const written = (
        await db.pool.query('SELECT user_id,params FROM notifications WHERE source_id=$1', [source])
      ).rows;
      assert.deepEqual(written, [{ user_id: user(7), params: {} }]);
    });
  // Marking read: one, repeated (harmless), then all.
  const first = forCase[0];
  const before = (await inbox(preparer)).unread;
  const marked = (await send(preparer, 'post', `/notifications/${first.id}/read`, {}).expect(201))
    .body;
  assert.equal(marked.unread, before - 1);
  const again = (await send(preparer, 'post', `/notifications/${first.id}/read`, {}).expect(201))
    .body;
  assert.equal(again.readAt, marked.readAt);
  assert.equal(
    (await send(preparer, 'post', '/notifications/read-all', {}).expect(201)).body.unread,
    0,
  );
  assert.equal((await inbox(preparer)).unread, 0);
  // Input validation.
  await send(preparer, 'post', '/notifications/not-a-uuid/read', {}).expect(400);
  for (const query of ['?limit=0', '?limit=51', '?limit=x', '?cursor=abc', '?other=1'])
    await preparer.agent.get('/api/v1/notifications' + query).expect(400);
  // Keyset paging: newest first, no overlap, stable cursor.
  const page1 = await inbox(preparer, '?limit=2');
  assert.equal(page1.items.length, 2);
  assert.ok(page1.nextCursor);
  const page2 = await inbox(preparer, '?limit=2&cursor=' + encodeURIComponent(page1.nextCursor));
  const ids = new Set(page1.items.map((n: { id: string }) => n.id));
  assert.ok(page2.items.every((n: { id: string }) => !ids.has(n.id)));
  assert.ok(Date.parse(page1.items[1].createdAt) >= Date.parse(page2.items[0].createdAt));
});

test('uploads: allow-listed types, streamed size cap, scan gate and private per-tenant access', async () => {
  const preparer = await actor(7),
    submitter = await actor(2),
    unrelated = await actor(5);
  const operatorTenant = submitter.tenant;
  // Tiny synthetic files generated here; no real document is used.
  const pdf = Buffer.concat([
    Buffer.from('%PDF-1.7\n'),
    Buffer.from('synthetic test body\n%%EOF\n'),
  ]);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(24, 1),
  ]);
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const post = (
    a: Awaited<ReturnType<typeof actor>>,
    query: string,
    type: string,
    body: Buffer,
    tenant?: string,
  ) => {
    const req = a.agent
      .post('/api/v1/uploads' + query)
      .set('Origin', origin)
      .set('X-CSRF-Token', a.csrf)
      .set('Content-Type', type);
    if (tenant) req.set('X-Tenant-ID', tenant);
    return req.send(body);
  };
  const del = (a: Awaited<ReturnType<typeof actor>>, id: string, tenant?: string) => {
    const req = a.agent
      .delete(`/api/v1/uploads/${id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', a.csrf);
    if (tenant) req.set('X-Tenant-ID', tenant);
    return req;
  };
  const get = (a: Awaited<ReturnType<typeof actor>>, path: string, tenant?: string) => {
    const req = a.agent.get('/api/v1/uploads' + path);
    if (tenant) req.set('X-Tenant-ID', tenant);
    return req.buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
  };
  const json = (b: Buffer) => JSON.parse(b.toString('utf8'));
  // A second session for the preparer, used for a raw chunked request.
  let preparerCsrf = '';
  const sessionCookie = async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/dev')
      .set('Origin', origin)
      .send({ userId: user(7) })
      .expect(201);
    preparerCsrf = res.body.csrf;
    return String(res.headers['set-cookie'][0]).split(';')[0];
  };
  const chunkedUpload = async (cookie: string, chunks: Buffer[]) => {
    const server = createServer(app.getHttpAdapter().getInstance());
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const { port } = server.address() as AddressInfo;
      return await new Promise<{ status: number; body: string }>((done, failed) => {
        const req = httpRequest(
          {
            host: '127.0.0.1',
            port,
            method: 'POST',
            path: '/api/v1/uploads?purpose=licence',
            headers: {
              Origin: origin,
              Cookie: cookie,
              'X-CSRF-Token': preparerCsrf,
              'Content-Type': 'application/pdf',
              'Transfer-Encoding': 'chunked',
            },
          },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (c: string) => (body += c));
            res.on('end', () => done({ status: res.statusCode ?? 0, body }));
          },
        );
        req.on('error', failed);
        (async () => {
          for (const chunk of chunks) if (!req.write(chunk)) await once(req, 'drain');
          req.end();
        })().catch(failed);
      });
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  };
  // (a) Ships dark: while platform.uploads is off every route is 404, and nothing is stored.
  assert.equal(
    (await submitter.agent.get('/api/v1/me').expect(200)).body.flags['platform.uploads'],
    false,
  );
  const dark = await post(submitter, '?purpose=supporting_document', 'application/pdf', pdf).expect(
    404,
  );
  assert.equal(dark.body.error.code, 'NOT_FOUND');
  await get(submitter, `/${randomUUID()}`).expect(404);
  assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM uploads')).rows[0].n, 0);
  // A same-tenant member without case access (synthetic `staff` membership, ADR-019). A
  // dedicated user, not a seeded one: test files run concurrently on one database, and an
  // extra membership on a seeded user changes which role that user signs in with elsewhere.
  const staffUser = randomUUID();
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic uploads staff')",
    [staffUser, staffUser],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'staff')", [
    staffUser,
    operatorTenant,
  ]);
  const staff = await actorId(staffUser);
  // Test setup through the migration identity: enable the flag for two operator tenants.
  const rules = [randomUUID(), randomUUID()];
  await db.pool.query(
    "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'platform.uploads',$2,true),($3,'platform.uploads',$4,true)",
    [rules[0], operatorTenant, rules[1], unrelated.tenant],
  );
  try {
    // (b) Happy path without a case: PENDING, checksum and size from the stream.
    const own = (
      await post(preparer, '?purpose=supporting_document', 'application/pdf', pdf).expect(201)
    ).body;
    assert.equal(own.scanStatus, 'PENDING');
    assert.equal(own.sha256, sha(pdf));
    assert.equal(own.byteSize, pdf.length);
    assert.equal(own.mediaType, 'application/pdf');
    assert.equal(own.caseId, null);
    assert.equal(own.uploadedByMe, true);
    assert.ok(
      !('storageKey' in own) && !('storage_key' in own),
      'the storage key stays server-side',
    );
    const stored = (await db.pool.query('SELECT * FROM uploads WHERE id=$1', [own.id])).rows[0];
    assert.match(stored.storage_key, /^[0-9a-f]{64}$/);
    assert.equal(stored.uploaded_by, user(7));
    assert.equal(stored.tenant_id, operatorTenant);
    // The object is sealed at rest: the stored file is not the plaintext.
    const objectPath = join(uploadDir, stored.storage_key.slice(0, 2), stored.storage_key);
    const sealed = await readFile(objectPath);
    assert.ok(!sealed.includes(Buffer.from('synthetic test body')));
    // (c) Scan gate: PENDING cannot be downloaded.
    const pending = await get(preparer, `/${own.id}/content`).expect(409);
    assert.equal(json(pending.body).error.code, 'UPLOAD_SCAN_PENDING');
    // Metadata is readable by the uploader.
    assert.equal(json((await get(preparer, `/${own.id}`).expect(200)).body).id, own.id);
    // (d) Case-linked upload: visible to everyone who can see the case, with audit evidence.
    const groupCase = await create(preparer, 'group');
    const linked = (
      await post(preparer, `?purpose=licence&caseId=${groupCase.id}`, 'image/png', png).expect(201)
    ).body;
    assert.equal(linked.caseId, groupCase.id);
    const audits = (
      await db.pool.query(
        'SELECT action,actor_id FROM audit_events WHERE case_id=$1 ORDER BY created_at',
        [groupCase.id],
      )
    ).rows;
    assert.ok(audits.some((a) => a.action === 'upload.created' && a.actor_id === user(7)));
    // TEST-ONLY scanner simulation: no scanner identity exists yet (ADR-023 PENDING), so the
    // migration identity marks both files CLEAN. Every authorization check below runs as the
    // runtime role through the API or db.tx.
    await db.pool.query("UPDATE uploads SET scan_status='CLEAN' WHERE id = ANY($1)", [
      [own.id, linked.id],
    ]);
    // (e) Download: exact bytes, stored type, generic attachment name, no sniffing or caching.
    const download = await get(preparer, `/${own.id}/content`).expect(200);
    assert.ok(Buffer.compare(download.body, pdf) === 0);
    assert.equal(sha(download.body), own.sha256);
    assert.equal(download.headers['content-type'], 'application/pdf');
    assert.equal(
      download.headers['content-disposition'],
      `attachment; filename="etravel-file-${own.id.slice(0, 8)}.pdf"`,
    );
    assert.equal(download.headers['x-content-type-options'], 'nosniff');
    assert.equal(download.headers['cache-control'], 'no-store');
    // A case colleague (submitter) reads the case-linked file but not the preparer's own one.
    const colleague = await get(submitter, `/${linked.id}/content`).expect(200);
    assert.ok(Buffer.compare(colleague.body, png) === 0);
    assert.equal(colleague.headers['content-type'], 'image/png');
    await get(submitter, `/${own.id}`).expect(404);
    await get(submitter, `/${own.id}/content`).expect(404);
    // (f) Same tenant, no case access: neither file is visible.
    for (const id of [own.id, linked.id]) {
      await get(staff, `/${id}`, operatorTenant).expect(404);
      await get(staff, `/${id}/content`, operatorTenant).expect(404);
    }
    await post(
      staff,
      `?purpose=licence&caseId=${groupCase.id}`,
      'image/png',
      png,
      operatorTenant,
    ).expect(404);
    // (g) Another tenant: 404 through the API and zero rows as the runtime role.
    for (const id of [own.id, linked.id]) {
      await get(unrelated, `/${id}`).expect(404);
      await get(unrelated, `/${id}/content`).expect(404);
      await del(unrelated, id).expect(404);
    }
    await post(unrelated, `?purpose=licence&caseId=${groupCase.id}`, 'image/png', png).expect(404);
    for (const scope of [
      { userId: user(5), tenantId: unrelated.tenant },
      { userId: user(7), tenantId: unrelated.tenant },
      { userId: staffUser, tenantId: operatorTenant },
    ])
      await db.tx(scope, async (client) => {
        assert.equal(
          (await client.query('SELECT 1 FROM uploads WHERE id = ANY($1)', [[own.id, linked.id]]))
            .rowCount,
          0,
        );
        assert.equal(
          (
            await client.query('UPDATE uploads SET deleted_at=now() WHERE id = ANY($1)', [
              [own.id, linked.id],
            ])
          ).rowCount,
          0,
        );
      });
    // (h) Runtime role limits: no scan result, no other column, no DELETE, no foreign rows.
    await db.tx({ userId: user(7), tenantId: operatorTenant }, async (client) => {
      const attempt = async (sql: string, params: unknown[], pattern: RegExp) => {
        await client.query('SAVEPOINT u');
        await assert.rejects(client.query(sql, params), pattern, sql);
        await client.query('ROLLBACK TO SAVEPOINT u');
      };
      for (const sql of [
        "UPDATE uploads SET scan_status='CLEAN' WHERE id=$1",
        "UPDATE uploads SET sha256=repeat('0',64) WHERE id=$1",
        'UPDATE uploads SET case_id=NULL WHERE id=$1',
        'DELETE FROM uploads WHERE id=$1',
      ])
        await attempt(sql, [own.id], /permission denied/);
      const insert =
        "INSERT INTO uploads(id,tenant_id,case_id,uploaded_by,purpose,media_type,byte_size,sha256,storage_key) VALUES($1,$2,$3,$4,'licence','application/pdf',10,repeat('a',64),$5)";
      const key = () => randomBytesHex();
      await attempt(
        "INSERT INTO uploads(id,tenant_id,uploaded_by,purpose,media_type,byte_size,sha256,storage_key,scan_status) VALUES($1,$2,$3,'licence','application/pdf',10,repeat('a',64),$4,'CLEAN')",
        [randomUUID(), operatorTenant, user(7), key()],
        /permission denied/,
      );
      await attempt(
        insert,
        [randomUUID(), unrelated.tenant, null, user(7), key()],
        /row-level security/,
      );
      await attempt(
        insert,
        [randomUUID(), operatorTenant, null, user(2), key()],
        /row-level security/,
      );
      // Allow-list, size cap and key shape hold in the database too.
      await attempt(
        "INSERT INTO uploads(id,tenant_id,uploaded_by,purpose,media_type,byte_size,sha256,storage_key) VALUES($1,$2,$3,'licence','text/html',10,repeat('a',64),$4)",
        [randomUUID(), operatorTenant, user(7), key()],
        /check constraint/,
      );
      await attempt(
        "INSERT INTO uploads(id,tenant_id,uploaded_by,purpose,media_type,byte_size,sha256,storage_key) VALUES($1,$2,$3,'licence','application/pdf',10485761,repeat('a',64),$4)",
        [randomUUID(), operatorTenant, user(7), key()],
        /check constraint/,
      );
      await attempt(
        "INSERT INTO uploads(id,tenant_id,uploaded_by,purpose,media_type,byte_size,sha256,storage_key) VALUES($1,$2,$3,'licence','application/pdf',10,repeat('a',64),'../../etc/passwd')",
        [randomUUID(), operatorTenant, user(7)],
        /check constraint/,
      );
    });
    // The scan result moves once, even for the migration identity.
    await assert.rejects(
      db.pool.query("UPDATE uploads SET scan_status='REJECTED' WHERE id=$1", [own.id]),
      /only moves once/,
    );
    await assert.rejects(
      db.pool.query("UPDATE uploads SET purpose='licence' WHERE id=$1", [own.id]),
      /immutable/,
    );
    // (i) Type and size enforcement through the API.
    const notAllowed = await post(
      preparer,
      '?purpose=licence',
      'text/html',
      Buffer.from('<html>'),
    ).expect(415);
    assert.equal(notAllowed.body.error.code, 'UPLOAD_TYPE_NOT_ALLOWED');
    for (const [type, body] of [
      ['application/pdf', png],
      ['image/png', pdf],
      ['image/jpeg', pdf],
      ['image/png', png.subarray(0, 4)],
    ] as const) {
      const mismatch = await post(preparer, '?purpose=licence', type, body).expect(415);
      assert.equal(mismatch.body.error.code, 'UPLOAD_TYPE_MISMATCH', type);
    }
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, 2)]);
    const jpegUpload = (
      await post(
        preparer,
        '?purpose=supporting_document',
        'image/jpeg; charset=binary',
        jpeg,
      ).expect(201)
    ).body;
    assert.equal(jpegUpload.mediaType, 'image/jpeg');
    const empty = await post(
      preparer,
      '?purpose=licence',
      'application/pdf',
      Buffer.alloc(0),
    ).expect(400);
    assert.equal(empty.body.error.code, 'UPLOAD_EMPTY');
    const over = Buffer.concat([pdf, Buffer.alloc(10 * 1024 * 1024 + 1 - pdf.length, 0x20)]);
    const tooLarge = await post(preparer, '?purpose=licence', 'application/pdf', over).expect(413);
    assert.equal(tooLarge.body.error.code, 'UPLOAD_TOO_LARGE');
    // Without a Content-Length (chunked), the cap is enforced while streaming.
    const streamed = await chunkedUpload(await sessionCookie(), [
      pdf,
      ...Array.from({ length: 11 }, () => Buffer.alloc(1024 * 1024, 0x20)),
    ]);
    assert.equal(streamed.status, 413);
    assert.equal(JSON.parse(streamed.body).error.code, 'UPLOAD_TOO_LARGE');
    const exact = over.subarray(0, 10 * 1024 * 1024);
    const atCap = (await post(preparer, '?purpose=licence', 'application/pdf', exact).expect(201))
      .body;
    assert.equal(atCap.byteSize, 10 * 1024 * 1024);
    for (const query of [
      '',
      '?purpose=passport',
      '?purpose=licence&caseId=x',
      '?purpose=licence&name=a.pdf',
    ])
      await post(preparer, query, 'application/pdf', pdf).expect(400);
    // Writes need the CSRF token.
    await preparer.agent
      .post('/api/v1/uploads?purpose=licence')
      .set('Origin', origin)
      .set('Content-Type', 'application/pdf')
      .send(pdf)
      .expect(403);
    // Rejected uploads leave no row and no object behind: one object per accepted upload.
    const accepted = (
      await db.pool.query('SELECT storage_key FROM uploads ORDER BY storage_key')
    ).rows.map((r) => r.storage_key);
    const objects = (
      await Promise.all(
        (await readdir(uploadDir)).map(async (dir) =>
          (await readdir(join(uploadDir, dir))).filter((f) => !f.endsWith('.partial')),
        ),
      )
    )
      .flat()
      .sort();
    assert.deepEqual(objects, accepted);
    assert.equal(accepted.length, 4);
    // (j) Soft delete: only the uploader; afterwards nobody sees it, and it is audited.
    await del(submitter, linked.id).expect(404);
    assert.deepEqual((await del(preparer, linked.id).expect(200)).body, {
      id: linked.id,
      deleted: true,
    });
    await get(preparer, `/${linked.id}`).expect(404);
    await get(submitter, `/${linked.id}/content`).expect(404);
    await del(preparer, linked.id).expect(404);
    const deleted = (await db.pool.query('SELECT deleted_at FROM uploads WHERE id=$1', [linked.id]))
      .rows[0];
    assert.ok(deleted.deleted_at, 'the row is kept with its deletion time');
    assert.ok(
      (
        await db.pool.query(
          "SELECT 1 FROM audit_events WHERE case_id=$1 AND action='upload.deleted'",
          [groupCase.id],
        )
      ).rowCount,
    );
    await db.tx({ userId: user(7), tenantId: operatorTenant }, async (client) => {
      await client.query('SAVEPOINT u');
      await assert.rejects(
        client.query('UPDATE uploads SET deleted_at=NULL WHERE id=$1', [linked.id]),
        /cannot be undone/,
      );
      await client.query('ROLLBACK TO SAVEPOINT u');
    });
  } finally {
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id = ANY($1)', [rules]);
    await db.pool.query('DELETE FROM memberships WHERE user_id=$1 AND tenant_id=$2', [
      staffUser,
      operatorTenant,
    ]);
  }
  // The rule is gone, so the routes are dark again.
  assert.equal(
    (await preparer.agent.get('/api/v1/me').expect(200)).body.flags['platform.uploads'],
    false,
  );
});
function randomBytesHex() {
  return createHash('sha256').update(randomUUID()).digest('hex');
}

test('case audit trail pages newest first, filters by group and never crosses tenants', async () => {
  const a = await actor(1),
    other = await actor(6),
    reviewer = await actor(3),
    c = await create(a);
  type Page = {
    items: { id: string; action: string; createdAt: string; actor: string }[];
    nextCursor: string | null;
  };
  const audit = async (query = '', who = a) =>
    (await who.agent.get(`/api/v1/cases/${c.id}/audit${query}`).expect(200)).body as Page;
  let version = c.version;
  for (let i = 0; i < 7; i++)
    version = (
      await send(a, 'put', `/cases/${c.id}`, { expectedVersion: version, payload: draft() }).expect(
        200,
      )
    ).body.version;
  await submit(a, { id: c.id, version });
  const all = await audit('?limit=100');
  assert.equal(all.items.length, 9);
  assert.equal(all.nextCursor, null);
  assert.deepEqual(
    all.items.map((e) => e.action),
    ['snapshot.submitted.demo', ...Array(7).fill('draft.updated'), 'application.created'],
  );
  for (let i = 1; i < all.items.length; i++)
    assert.ok(all.items[i - 1].createdAt >= all.items[i].createdAt, 'newest first');
  assert.ok(all.items.every((e) => e.actor === 'Mali · traveller' && Object.keys(e).length === 4));
  // The detail payload carries the same first page and still has no cursor for nine events.
  const detail = (await a.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body;
  assert.deepEqual(detail.audit, all.items);
  assert.equal(detail.auditNextCursor, null);

  // Keyset pages of 4 cover every event exactly once, even when a newer event arrives mid-walk.
  const first = await audit('?limit=4');
  assert.equal(first.items.length, 4);
  assert.ok(first.nextCursor && !first.nextCursor.includes(first.items[3].id));
  // A newer event written as the runtime role (RLS WITH CHECK pins the actor) must not shift pages.
  await db.tx({ userId: user(1), tenantId: a.tenant }, (client) =>
    client.query(
      "INSERT INTO audit_events(id,tenant_id,case_id,actor_id,action) VALUES($1,$2,$3,$4,'draft.updated')",
      [randomUUID(), a.tenant, c.id, user(1)],
    ),
  );
  const walked = [...first.items];
  let cursor = first.nextCursor;
  while (cursor) {
    const page = await audit(`?limit=4&cursor=${encodeURIComponent(cursor)}`);
    walked.push(...page.items);
    cursor = page.nextCursor;
  }
  assert.deepEqual(
    walked.map((e) => e.id),
    all.items.map((e) => e.id),
  );
  const defaultPage = await audit();
  assert.equal(defaultPage.items.length, 10);
  assert.equal(defaultPage.items[1].id, all.items[0].id);

  const application = await audit('?group=application&limit=3');
  assert.ok(application.nextCursor);
  assert.equal(application.items.length, 3);
  assert.ok(application.items.every((e) => e.action === 'draft.updated'));
  const applicationAll = await audit('?group=application');
  assert.ok(
    applicationAll.items.every((e) => /^(application|draft|manifest|revision)\./.test(e.action)),
  );
  assert.equal(applicationAll.items.at(-1)!.action, 'application.created');
  assert.deepEqual(
    (await audit('?group=submission')).items.map((e) => e.action),
    ['snapshot.submitted.demo'],
  );
  assert.deepEqual(await audit('?group=review'), { items: [], nextCursor: null });

  const forged = Buffer.from(`2026-02-30T00:00:00.000000Z|${all.items[0].id}`).toString(
    'base64url',
  );
  for (const bad of [
    '?limit=0',
    '?limit=101',
    '?limit=ten',
    '?limit=2.5',
    '?group=bogus',
    '?group=application&group=review',
    '?cursor=not-a-cursor',
    `?cursor=${forged}`,
    `?cursor=${encodeURIComponent(`2026-01-01T00:00:00.000000Z|${all.items[0].id}`)}`,
    '?action=draft',
  ])
    await a.agent.get(`/api/v1/cases/${c.id}/audit${bad}`).expect(400);
  await a.agent.get('/api/v1/cases/not-a-uuid/audit').expect(400);

  // Another tenant gets the same 404 as case detail, with or without a valid cursor.
  await other.agent.get(`/api/v1/cases/${c.id}/audit`).expect(404);
  await other.agent
    .get(`/api/v1/cases/${c.id}/audit?cursor=${encodeURIComponent(first.nextCursor)}`)
    .expect(404);
  await other.agent.get(`/api/v1/cases/${c.id}/audit`).set('X-Tenant-ID', a.tenant).expect(403);
  await reviewer.agent.get(`/api/v1/cases/${c.id}/audit`).expect(403);
  await request(app.getHttpServer()).get(`/api/v1/cases/${c.id}/audit`).expect(401);
  // RLS itself hides the rows from the runtime role in another tenant's context.
  await db.tx({ userId: user(6), tenantId: other.tenant }, async (client) => {
    const role = (
      await client.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')
    ).rows[0];
    assert.deepEqual(role, { rolsuper: false, rolbypassrls: false });
    assert.equal(
      (await client.query('SELECT 1 FROM audit_events WHERE case_id=$1', [c.id])).rowCount,
      0,
    );
  });
  await db.tx({ userId: user(1), tenantId: a.tenant }, async (client) =>
    assert.ok(
      Number(
        (await client.query('SELECT count(*) FROM audit_events WHERE case_id=$1', [c.id])).rows[0]
          .count,
      ) === 10,
    ),
  );
});

async function acceptedPayment(a: Awaited<ReturnType<typeof actor>>, method: 'card' | 'lao_qr') {
  const c = await submit(a, await create(a));
  const q = (
    await send(a, 'post', `/cases/${c.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body.quotes[0];
  await send(a, 'post', `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(201);
  const p = (
    await send(a, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method,
    }).expect(201)
  ).body;
  return { c, q, p };
}

test('ADR-027 LaoQR attempts: idempotent, expire, retry after failure and never pay twice', async () => {
  const a = await actor(1);
  const { c, p } = await acceptedPayment(a, 'lao_qr');
  assert.deepEqual(p.attempts, []);
  const key = randomUUID();
  const first = (
    await send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: key }).expect(201)
  ).body;
  assert.equal(first.status, 'PENDING');
  assert.equal(first.attemptNo, 1);
  assert.equal(first.method, 'lao_qr');
  assert.equal(first.amountMinor, p.amountMinor);
  assert.equal(first.synthetic, true);
  assert.match(first.reference, /^DEMO-[0-9A-F]{8}-01$/);
  assert.ok(first.qrPayload.startsWith('ETRAVEL-DEMO|v0|'), 'placeholder, not an EMVCo payload');
  assert.ok(first.qrPayload.includes(`amt=${p.amountMinor}`));
  assert.ok(Date.parse(first.expiresAt) > Date.parse(first.serverTime));
  // The same key replays the same attempt; the key cannot be reused for another command.
  const replay = (
    await send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: key }).expect(201)
  ).body;
  assert.equal(replay.id, first.id);
  const conflict = await send(a, 'post', `/cases/${c.id}/simulate-bind`, {
    quoteId: p.quoteId,
    idempotencyKey: key,
    outcome: 'confirm',
  }).expect(409);
  assert.equal(conflict.body.error.code, 'IDEMPOTENCY_CONFLICT');
  // Only one open attempt per payment.
  const open = await send(a, 'post', `/payments/${p.id}/attempts`, {
    idempotencyKey: randomUUID(),
  }).expect(409);
  assert.equal(open.body.error.code, 'PAYMENT_ATTEMPT_OPEN');

  // Expiry by the clock: the attempt reads EXPIRED and can no longer be paid.
  await db.pool.query(
    "UPDATE payment_attempts SET expires_at=now()-interval '1 second' WHERE id=$1",
    [first.id],
  );
  const expired = (await a.agent.get(`/api/v1/payment-attempts/${first.id}`).expect(200)).body;
  assert.equal(expired.status, 'EXPIRED');
  const late = await send(a, 'post', `/payment-attempts/${first.id}/simulate`, {
    outcome: 'success',
  }).expect(409);
  assert.equal(late.body.error.code, 'PAYMENT_ATTEMPT_EXPIRED');
  await assert.rejects(
    db.pool.query("UPDATE payment_attempts SET expires_at=now()+interval '1 hour' WHERE id=$1", [
      first.id,
    ]),
    /cannot be extended/,
  );

  // A new QR after expiry, then a failure: the intent stays PENDING and can be retried.
  const second = (
    await send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: randomUUID() }).expect(
      201,
    )
  ).body;
  assert.equal(second.attemptNo, 2);
  assert.notEqual(second.reference, first.reference);
  const failed = (
    await send(a, 'post', `/payment-attempts/${second.id}/simulate`, { outcome: 'failure' }).expect(
      201,
    )
  ).body;
  assert.equal(failed.status, 'FAILED');
  assert.equal(failed.noCoverage, true);
  await send(a, 'post', `/payment-attempts/${second.id}/simulate`, { outcome: 'failure' }).expect(
    201,
  );
  const terminal = await send(a, 'post', `/payment-attempts/${second.id}/simulate`, {
    outcome: 'success',
  }).expect(409);
  assert.equal(terminal.body.error.code, 'PAYMENT_ATTEMPT_TERMINAL');
  let detail = (await a.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body;
  assert.equal(detail.payments[0].status, 'PENDING');
  assert.deepEqual(
    detail.payments[0].attempts.map((x: { status: string }) => x.status),
    ['FAILED', 'EXPIRED'],
  );

  // Simulated expiry, then a success.
  const third = (
    await send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: randomUUID() }).expect(
      201,
    )
  ).body;
  assert.equal(
    (
      await send(a, 'post', `/payment-attempts/${third.id}/simulate`, { outcome: 'expire' }).expect(
        201,
      )
    ).body.status,
    'EXPIRED',
  );
  const fourth = (
    await send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: randomUUID() }).expect(
      201,
    )
  ).body;
  // Two racing successes on the same attempt settle the payment exactly once.
  const racing = await Promise.all([
    send(a, 'post', `/payment-attempts/${fourth.id}/simulate`, { outcome: 'success' }),
    send(a, 'post', `/payment-attempts/${fourth.id}/simulate`, { outcome: 'success' }),
  ]);
  assert.deepEqual(
    racing.map((r) => r.status),
    [201, 201],
  );
  assert.equal(racing[0].body.status, 'SUCCEEDED');
  assert.ok(racing[0].body.completedAt);
  detail = (await a.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body;
  assert.equal(detail.payments[0].status, 'SIMULATED_SUCCEEDED');
  assert.equal(detail.bind, null, 'payment never binds the insurer');
  assert.equal(detail.insuranceStage, 'PAID_AWAITING_INSURER');
  // Nothing more can be charged: no new attempt, no other outcome, no desk overwrite.
  assert.equal(
    (
      await send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: randomUUID() }).expect(
        409,
      )
    ).body.error.code,
    'PAYMENT_TERMINAL',
  );
  await send(a, 'post', `/payment-attempts/${fourth.id}/simulate`, { outcome: 'failure' }).expect(
    409,
  );
  await send(a, 'post', `/payments/${p.id}/simulate`, { outcome: 'failure' }).expect(409);
  const counts = (
    await db.pool.query(
      "SELECT (SELECT count(*) FROM payment_attempts WHERE payment_id=$1 AND status='SUCCEEDED')::int AS succeeded, (SELECT count(*) FROM audit_events WHERE case_id=$2 AND action='payment.simulated_succeeded')::int AS settled",
      [p.id, c.id],
    )
  ).rows[0];
  assert.deepEqual(counts, { succeeded: 1, settled: 1 });
  await assert.rejects(
    db.pool.query("UPDATE payment_attempts SET status='SUCCEEDED' WHERE id=$1", [second.id]),
    /only moves once/,
  );
  await assert.rejects(db.pool.query('DELETE FROM payment_attempts WHERE id=$1', [first.id]));
});

test('G3/G8 (ADR-104): a declined card retries in place, can switch to LaoQR, and the payer is told', async () => {
  const a = await actor(1);
  const { c, q, p } = await acceptedPayment(a, 'card');
  const notes = async () =>
    (
      await db.pool.query(
        "SELECT kind,source_id FROM notifications WHERE case_id=$1 AND kind LIKE 'payment.%' ORDER BY created_at",
        [c.id],
      )
    ).rows as { kind: string; source_id: string }[];
  const card = (
    await send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: randomUUID() }).expect(
      201,
    )
  ).body;
  // While an attempt is open the method cannot change.
  const locked = await send(a, 'post', `/quotes/${q.id}/payment`, {
    idempotencyKey: randomUUID(),
    method: 'lao_qr',
  }).expect(409);
  assert.equal(locked.body.error.code, 'PAYMENT_METHOD_LOCK');
  await send(a, 'post', `/payment-attempts/${card.id}/simulate`, { outcome: 'failure' }).expect(
    201,
  );
  assert.deepEqual(
    (await notes()).map((n) => [n.kind, n.source_id]),
    [['payment.failed', card.id]],
  );
  // Declined: the same payment switches to LaoQR, no revision needed.
  const switched = (
    await send(a, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'lao_qr',
    }).expect(201)
  ).body;
  assert.equal(switched.id, p.id);
  assert.equal(switched.method, 'lao_qr');
  assert.equal(switched.status, 'PENDING');
  const qr = (
    await send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: randomUUID() }).expect(
      201,
    )
  ).body;
  assert.equal(qr.method, 'lao_qr');
  await send(a, 'post', `/payment-attempts/${qr.id}/simulate`, { outcome: 'success' }).expect(201);
  assert.deepEqual(
    (await notes()).map((n) => n.kind),
    ['payment.failed', 'payment.succeeded'],
  );
  // Paid: the method is locked for good.
  const after = await send(a, 'post', `/quotes/${q.id}/payment`, {
    idempotencyKey: randomUUID(),
    method: 'card',
  }).expect(409);
  assert.equal(after.body.error.code, 'PAYMENT_METHOD_LOCK');
  const trail = (await a.agent.get(`/api/v1/cases/${c.id}/audit`).expect(200)).body.items.map(
    (e: { action: string }) => e.action,
  );
  assert.ok(trail.includes('payment.method_changed.demo'));
});

test('audit F2: the one-shot payment simulator records a decline on an attempt and keeps the payment open', async () => {
  const a = await actor(1);
  const { p } = await acceptedPayment(a, 'lao_qr');
  const declined = (
    await send(a, 'post', `/payments/${p.id}/simulate`, { outcome: 'failure' }).expect(201)
  ).body;
  assert.equal(declined.status, 'PENDING');
  const attempt = (await a.agent.get(`/api/v1/payment-attempts/${declined.attemptId}`).expect(200))
    .body;
  assert.equal(attempt.status, 'FAILED');
  // The payment is still open: a second decline and then a success go through, once each.
  await send(a, 'post', `/payments/${p.id}/simulate`, { outcome: 'failure' }).expect(201);
  const paid = (
    await send(a, 'post', `/payments/${p.id}/simulate`, { outcome: 'success' }).expect(201)
  ).body;
  assert.equal(paid.status, 'SIMULATED_SUCCEEDED');
  await send(a, 'post', `/payments/${p.id}/simulate`, { outcome: 'success' }).expect(201);
  const late = await send(a, 'post', `/payments/${p.id}/simulate`, { outcome: 'failure' }).expect(
    409,
  );
  assert.equal(late.body.error.code, 'PAYMENT_TERMINAL');
  const counts = (
    await db.pool.query(
      "SELECT count(*) FILTER (WHERE status='FAILED')::int AS failed, count(*) FILTER (WHERE status='SUCCEEDED')::int AS succeeded FROM payment_attempts WHERE payment_id=$1",
      [p.id],
    )
  ).rows[0];
  assert.deepEqual(counts, { failed: 2, succeeded: 1 });
});

test('ADR-027 card attempts carry no QR and racing new attempts open only one', async () => {
  const a = await actor(1);
  const { p } = await acceptedPayment(a, 'card');
  const results = await Promise.all([
    send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: randomUUID() }),
    send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: randomUUID() }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const card = results.find((r) => r.status === 201)!.body;
  assert.equal(card.method, 'card');
  assert.equal(card.qrPayload, null);
  await send(a, 'post', `/payment-attempts/${card.id}/simulate`, { outcome: 'bogus' }).expect(400);
});

test('ADR-027 payment attempts stay inside the purchaser tenant and role', async () => {
  const a = await actor(1),
    other = await actor(6);
  const { p } = await acceptedPayment(a, 'lao_qr');
  const attempt = (
    await send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: randomUUID() }).expect(
      201,
    )
  ).body;
  await other.agent.get(`/api/v1/payment-attempts/${attempt.id}`).expect(404);
  await send(other, 'post', `/payments/${p.id}/attempts`, {
    idempotencyKey: randomUUID(),
  }).expect(404);
  await send(other, 'post', `/payment-attempts/${attempt.id}/simulate`, {
    outcome: 'success',
  }).expect(404);
  await other.agent
    .get(`/api/v1/payment-attempts/${attempt.id}`)
    .set('X-Tenant-ID', a.tenant)
    .expect(403);
  // Runtime role, other tenant: the row is invisible and cannot be written.
  await db.tx({ userId: user(6), tenantId: other.tenant }, async (client) => {
    assert.equal(
      (await client.query('SELECT 1 FROM payment_attempts WHERE id=$1', [attempt.id])).rowCount,
      0,
    );
    assert.equal(
      (
        await client.query("UPDATE payment_attempts SET status='SUCCEEDED' WHERE id=$1", [
          attempt.id,
        ])
      ).rowCount,
      0,
    );
  });
  const state = (await a.agent.get(`/api/v1/payment-attempts/${attempt.id}`).expect(200)).body;
  assert.equal(state.status, 'PENDING');
});

test('offline wallet (ADR-028): paid trips only, minimal fields, own tenant only, individual QR', async () => {
  const a = await actor(1),
    other = await actor(6),
    operator = await actor(2);
  const wallet = async (who = a) => (await who.agent.get('/api/v1/wallet').expect(200)).body;
  const draftCase = await create(a);
  const c = await submit(a, await create(a));
  const q = (
    await send(a, 'post', `/cases/${c.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-b',
    }).expect(201)
  ).body.quotes[0];
  await send(a, 'post', `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(201);
  const p = (
    await send(a, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  // Quoted and accepted, not yet paid: no card.
  assert.ok(!(await wallet()).cards.some((x: { caseId: string }) => x.caseId === c.id));
  await send(a, 'post', `/payments/${p.id}/simulate`, { outcome: 'success' }).expect(201);
  let card = (await wallet()).cards.find((x: { caseId: string }) => x.caseId === c.id);
  assert.equal(card.paymentStatus, 'SIMULATED_SUCCEEDED');
  assert.equal(card.insurerStatus, null);
  assert.equal(card.bindAuthority, null);
  assert.equal(card.kind, 'individual');
  assert.equal(card.ePolicyStatus, 'NOT_ISSUED');
  assert.equal(card.insurerHotline, null);
  assert.equal(card.synthetic, true);
  assert.equal(card.packageName, 'Gold');
  assert.equal(card.insurerName, 'Placeholder insurer B');
  assert.deepEqual(card.travellers, [
    { name: 'Synthetic Traveller', verificationToken: null, cancelled: false },
  ]);
  assert.equal(card.cancelled, false);
  await send(a, 'post', `/cases/${c.id}/simulate-bind`, {
    quoteId: q.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(201);
  const body = await wallet();
  card = body.cards.find((x: { caseId: string }) => x.caseId === c.id);
  assert.equal(card.insurerStatus, 'SIMULATED_CONFIRMED');
  assert.equal(card.bindAuthority, 'simulated');
  const token = card.travellers[0].verificationToken;
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!body.cards.some((x: { caseId: string }) => x.caseId === draftCase.id));
  // Never document numbers or birth dates: the client stores this payload on the phone.
  const text = JSON.stringify(body);
  assert.ok(!text.includes(c.payload.travellers[0].documentNumber));
  assert.ok(!text.includes('birthDate') && !text.includes('1990-01-01'));
  // The QR reuses the existing verification handle: detail and verify agree.
  const detail = (await a.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body;
  assert.deepEqual(
    detail.verification.map((h: { token: string }) => h.token),
    [token],
  );
  const verified = (await send(a, 'post', '/verification/check', { token }).expect(201)).body;
  assert.equal(verified.insurance.status, 'DEMO_CONFIRMED');
  assert.equal(verified.teletour.status, 'NOT_APPLICABLE');
  assert.equal(verified.noCoverage, true);
  // Another traveller's tenant sees neither the card nor the QR status.
  assert.ok(!(await wallet(other)).cards.some((x: { caseId: string }) => x.caseId === c.id));
  await send(other, 'post', '/verification/check', { token }).expect(404);
  // The wallet is a traveller view only.
  await operator.agent.get('/api/v1/wallet').expect(403);
  await request(app.getHttpServer()).get('/api/v1/wallet').expect(401);
});

// Phase 1 step 8 (ADR-031): contact requests and the public QR verify view.
async function withFlagRule<T>(flag: string, tenantId: string, run: () => Promise<T>) {
  const id = randomUUID();
  await db.pool.query(
    'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true)',
    [id, flag, tenantId],
  );
  try {
    return await run();
  } finally {
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=$1', [id]);
  }
}
test('help contact: own requests only, encrypted, validated, rate-limited, traveller app only', async () => {
  const mali = await actor(1),
    dao = await actor(6),
    operator = await actor(2);
  const body = {
    topic: 'payment',
    message: 'Synthetic question about a demonstration payment state.',
    caseReference: 'et-2026-abcd1234',
    replyChannel: 'email',
  };
  // Flag off for the actor: the route does not exist for them.
  await send(mali, 'post', '/support/requests', body).expect(404);
  await mali.agent.get('/api/v1/support/requests').expect(404);
  await withFlagRule('traveller.app', mali.tenant, () =>
    withFlagRule('traveller.app', dao.tenant, () =>
      withFlagRule('traveller.app', operator.tenant, async () => {
        const created = (await send(mali, 'post', '/support/requests', body).expect(201)).body;
        assert.equal(created.status, 'RECEIVED');
        assert.equal(created.caseReference, 'ET-2026-ABCD1234');
        assert.equal(created.message, body.message);
        // Stored sealed: the plain message is not in the row.
        const stored = (
          await db.pool.query('SELECT * FROM support_requests WHERE id=$1', [created.id])
        ).rows[0];
        assert.equal(stored.user_id, user(1));
        assert.ok(!stored.message_cipher.includes('Synthetic question'));
        const own = (await mali.agent.get('/api/v1/support/requests').expect(200)).body.items;
        assert.deepEqual(
          own.map((r: { id: string }) => r.id),
          [created.id],
        );
        // Cross-user and cross-tenant negatives at the API and the RLS layer.
        const other = (await dao.agent.get('/api/v1/support/requests').expect(200)).body.items;
        assert.ok(!other.some((r: { id: string }) => r.id === created.id));
        await db.tx({ userId: user(6), tenantId: dao.tenant }, async (client) => {
          assert.equal(
            (await client.query('SELECT 1 FROM support_requests WHERE id=$1', [created.id]))
              .rowCount,
            0,
          );
          await assert.rejects(
            client.query(
              "INSERT INTO support_requests(id,tenant_id,user_id,topic,message_cipher,reply_channel) VALUES($1,$2,$3,'other',repeat('x',40),'email')",
              [randomUUID(), mali.tenant, user(1)],
            ),
            /row-level security/,
          );
        });
        // Same user in another tenant (preparer membership): not a traveller, and their own
        // rows from the customer tenant are not visible there.
        await mali.agent
          .get('/api/v1/support/requests')
          .set('X-Tenant-ID', operator.tenant)
          .expect(403);
        await db.tx({ userId: user(1), tenantId: operator.tenant }, async (client) => {
          assert.equal(
            (await client.query('SELECT 1 FROM support_requests WHERE id=$1', [created.id]))
              .rowCount,
            0,
          );
        });
        await send(operator, 'post', '/support/requests', body).expect(403);
        // The runtime role cannot change or delete a request.
        await db.tx({ userId: user(1), tenantId: mali.tenant }, async (client) => {
          await assert.rejects(
            client.query("UPDATE support_requests SET topic='other' WHERE id=$1", [created.id]),
            /permission denied/,
          );
        });
        // Validation: unknown fields (attachments), lengths, topic, channel, reference.
        for (const bad of [
          { ...body, attachment: 'data:application/pdf;base64,AAAA' },
          { ...body, message: 'short' },
          { ...body, message: 'x'.repeat(2001) },
          { ...body, topic: 'refund' },
          { ...body, replyChannel: 'whatsapp' },
          { ...body, caseReference: 'P1234567' },
        ])
          await send(mali, 'post', '/support/requests', bad)
            .expect(400)
            .expect(({ body: res }) => assert.equal(res.error.code, 'VALIDATION_ERROR'));
        // CSRF still applies.
        await mali.agent
          .post('/api/v1/support/requests')
          .set('Origin', origin)
          .send(body)
          .expect(403);
        // Five per rolling hour per sender; Dao's own budget is separate.
        for (let i = 0; i < 4; i++)
          await send(mali, 'post', '/support/requests', { ...body, caseReference: '' }).expect(201);
        await send(mali, 'post', '/support/requests', body)
          .expect(429)
          .expect(({ body: res }) => assert.equal(res.error.code, 'SUPPORT_RATE_LIMIT'));
        await send(dao, 'post', '/support/requests', { ...body, replyChannel: 'either' }).expect(
          201,
        );
        assert.equal(
          (await mali.agent.get('/api/v1/support/requests').expect(200)).body.items.length,
          5,
        );
      }),
    ),
  );
});
test('public QR verify: masked, flag-gated per handle tenant, unknown and expired handles', async () => {
  const operator = await actor(2),
    group = await submit(operator, await create(operator, 'group'));
  const quote = (
    await send(operator, 'post', `/cases/${group.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body.quotes[0];
  await send(operator, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(operator, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await send(operator, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(
    201,
  );
  const token = (
    await send(operator, 'post', `/cases/${group.id}/verification-handles`, {}).expect(201)
  ).body.verification[0].token as string;
  const traveller = group.payload.travellers[0];
  const anonymous = () =>
    request(app.getHttpServer()).post('/api/v1/public/verification').set('Origin', origin);
  const platform = app.get(Platform);
  // Flag off for the holder's tenant: the same answer as an unknown reference.
  const off = await anonymous().send({ token }).expect(404);
  const unknown = await anonymous()
    .send({ token: 'A'.repeat(43) })
    .expect(404);
  assert.deepEqual(off.body, unknown.body);
  await anonymous().send({ token: 'not-a-token' }).expect(404);
  await anonymous().send({}).expect(404);
  await withFlagRule('traveller.public-verify', operator.tenant, async () => {
    const realNow = platform.now;
    try {
      platform.now = () => new Date('2026-11-30T12:00:00Z');
      const res = await anonymous().send({ token }).expect(201);
      assert.equal(res.headers['cache-control'], 'no-store');
      const view = res.body;
      assert.equal(view.validity, 'VALID');
      assert.equal(view.traveller.maskedName, 'S*** T***');
      assert.deepEqual(view.trip, { startDate: '2026-12-01', endDate: '2026-12-01' });
      assert.equal(view.insurance.status, 'ISSUANCE_PENDING');
      assert.equal(view.teletour.status, 'NOT_SUBMITTED');
      assert.equal(view.noCoverage, true);
      assert.equal(view.demonstration, true);
      const text = JSON.stringify(view);
      for (const secret of [
        traveller.name,
        'Synthetic',
        traveller.documentNumber,
        traveller.birthDate,
        group.reference,
        group.id,
        'Luang Prabang',
        traveller.membershipId,
      ])
        assert.ok(!text.includes(secret), `public view leaks ${secret}`);
      assert.deepEqual(Object.keys(view).sort(), [
        'checkedAt',
        'demonstration',
        'insurance',
        'noCoverage',
        'noPermit',
        'teletour',
        'traveller',
        'trip',
        'validity',
      ]);
      // After the trip's last day (Asia/Vientiane), the handle reads as expired.
      platform.now = () => new Date('2026-12-02T00:30:00Z');
      assert.equal((await anonymous().send({ token }).expect(201)).body.validity, 'EXPIRED');
      // Unknown handles stay 404 while the flag is on.
      await anonymous()
        .send({ token: 'B'.repeat(43) })
        .expect(404);
    } finally {
      platform.now = realNow;
    }
  });
  // Another tenant's flag rule does not open this tenant's handles.
  await withFlagRule(
    'traveller.public-verify',
    '00000000-0000-4000-8000-000000000106',
    async () => {
      await anonymous().send({ token }).expect(404);
    },
  );
  // Signed-in verification is unchanged and still returns statuses only.
  const signedIn = (await send(operator, 'post', '/verification/check', { token }).expect(201))
    .body;
  assert.equal(signedIn.insurance.status, 'ISSUANCE_PENDING');
  assert.equal(signedIn.traveller, undefined);
  // The public endpoint has its own per-address limit.
  const limit = platform.publicVerifyLimiter.limit;
  await platform.publicVerifyLimiter.reset(platform.db);
  platform.publicVerifyLimiter.limit = 2;
  try {
    await anonymous().send({ token }).expect(404);
    await anonymous().send({ token }).expect(404);
    await anonymous()
      .send({ token })
      .expect(429)
      .expect(({ body }) => assert.equal(body.error.code, 'RATE_LIMIT'));
  } finally {
    platform.publicVerifyLimiter.limit = limit;
    await platform.publicVerifyLimiter.reset(platform.db);
  }
});

// TeleTour contract upgrade (ADR-036): sequential with the queue tests above.
teletourFlows(() => ({ app, db }));

test('audit 2026-12-10: TRUST_PROXY_HOPS sets Express trust proxy; bad values refuse startup', async () => {
  const { trustProxyHops } = await import('../server/config.js');
  assert.equal(trustProxyHops(undefined), 0);
  assert.equal(trustProxyHops(''), 0);
  assert.equal(trustProxyHops('1'), 1);
  for (const bad of ['-1', '4', '1.5', 'true', 'loopback'])
    assert.throws(() => trustProxyHops(bad), /TRUST_PROXY_HOPS/);
  assert.equal(app.getHttpAdapter().getInstance().get('trust proxy'), 0);
  const config = loadConfig();
  const proxied = await createApp({
    ...config,
    origin,
    devLogin: true,
    uploadDir,
    trustProxyHops: 1,
  });
  try {
    assert.equal(proxied.getHttpAdapter().getInstance().get('trust proxy'), 1);
    // S3 (ADR-097): behind a trusted proxy the development sign-in never answers, even from
    // a loopback socket with a loopback X-Forwarded-For.
    await request(proxied.getHttpServer())
      .post('/api/v1/auth/dev')
      .set('Origin', origin)
      .set('X-Forwarded-For', '127.0.0.1')
      .send({ userId: '00000000-0000-4000-8000-000000002901' })
      .expect(404);
  } finally {
    await proxied.close();
  }
  // Startup refuses DEV_LOGIN with a trusted proxy hop.
  const saved = { dev: process.env.DEV_LOGIN, hops: process.env.TRUST_PROXY_HOPS };
  try {
    process.env.DEV_LOGIN = 'true';
    process.env.TRUST_PROXY_HOPS = '1';
    assert.throws(() => loadConfig(), /DEV_LOGIN=true refuses TRUST_PROXY_HOPS/);
    process.env.DEV_LOGIN = 'false';
    assert.equal(loadConfig().trustProxyHops, 1);
  } finally {
    if (saved.dev === undefined) delete process.env.DEV_LOGIN;
    else process.env.DEV_LOGIN = saved.dev;
    if (saved.hops === undefined) delete process.env.TRUST_PROXY_HOPS;
    else process.env.TRUST_PROXY_HOPS = saved.hops;
  }
});

test('S3 (ADR-097): the development sign-in reads the socket address, not X-Forwarded-For', async () => {
  // With trust proxy 0 a forged header changes nothing: the loopback socket still decides.
  await request(app.getHttpServer())
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .set('X-Forwarded-For', '203.0.113.9')
    .send({ userId: '00000000-0000-4000-8000-000000002901' })
    .expect(201);
});

// Test finding 4 (15 Dec 2026): the insurer and package pick is kept on the case, so a new
// session (another browser) sees it; another tenant cannot read or set it.
test('cover choice is saved on the case and scoped to its tenant', async () => {
  const a = await actor(1),
    b = await actor(6),
    c = await create(a);
  assert.equal((await a.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body.coverChoice, null);
  const choice = { insurerId: 'demo-c', productId: 'gold-demo' };
  await send(a, 'put', `/cases/${c.id}/cover-choice`, choice).expect(200);
  const again = await actor(1);
  assert.deepEqual(
    (await again.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body.coverChoice,
    choice,
  );
  await send(b, 'put', `/cases/${c.id}/cover-choice`, choice).expect(404);
  await send(a, 'put', `/cases/${c.id}/cover-choice`, { ...choice, extra: 1 }).expect(400);
  await send(a, 'put', `/cases/${c.id}/cover-choice`, {
    insurerId: 'x'.repeat(65),
    productId: '',
  }).expect(400);
});

// Phase 3 (test findings 1, 2 and N8): DEMO_WORKFLOWS runs the simulated workflows apart from
// DEV_LOGIN's account picker, so real sign-in can still use the demonstration workflows.
test('DEMO_WORKFLOWS is separate from DEV_LOGIN; off, the browser is told and payment refuses', async () => {
  const saved = { dev: process.env.DEV_LOGIN, demo: process.env.DEMO_WORKFLOWS };
  try {
    process.env.DEV_LOGIN = 'false';
    process.env.DEMO_WORKFLOWS = 'true';
    let c = loadConfig();
    assert.deepEqual([c.devLogin, c.demoWorkflows], [false, true]);
    delete process.env.DEMO_WORKFLOWS;
    assert.equal(loadConfig().demoWorkflows, false);
    process.env.DEV_LOGIN = 'true';
    assert.equal(loadConfig().demoWorkflows, true);
    process.env.DEMO_WORKFLOWS = 'false';
    c = loadConfig();
    assert.deepEqual([c.devLogin, c.demoWorkflows], [true, false]);
  } finally {
    for (const [name, value] of [
      ['DEV_LOGIN', saved.dev],
      ['DEMO_WORKFLOWS', saved.demo],
    ] as const)
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
  const real = await createApp({ ...loadConfig(), origin, devLogin: true, demoWorkflows: false });
  try {
    const agent = request.agent(real.getHttpServer());
    await agent
      .post('/api/v1/auth/dev')
      .set('Origin', origin)
      .send({ userId: user(1) })
      .expect(201);
    const me = (await agent.get('/api/v1/me').expect(200)).body;
    assert.equal(me.demoWorkflows, false);
    const a = { agent, csrf: me.csrf, tenant: me.tenantId };
    // A draft still saves; submitting (and so paying) needs the demonstration workflows.
    const draft = await create(a);
    const refused = await send(a, 'post', `/cases/${draft.id}/submit`, {
      expectedVersion: draft.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(503);
    assert.equal(refused.body.error.code, 'PARTNER_CONTRACT_REQUIRED');
  } finally {
    await real.close();
  }
  assert.equal(
    (await (await actor(1)).agent.get('/api/v1/me').expect(200)).body.demoWorkflows,
    true,
  );
});
