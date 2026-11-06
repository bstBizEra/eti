import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import request from 'supertest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { Platform } from '../server/platform.js';
import type { Application } from '../shared/contracts.js';
import { decrypt, encrypt, contentHash, insuredHash, hash } from '../server/domain.js';

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
async function pdfText(buffer: Buffer) {
  const loading = getDocument({ data: new Uint8Array(buffer) });
  try {
    const page = await (await loading.promise).getPage(1);
    return (await page.getTextContent()).items
      .map((item) => ('str' in item ? item.str : ''))
      .join('');
  } finally {
    await loading.destroy();
  }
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
});
after(async () => {
  await app?.close();
});
async function actor(n: number) {
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: user(n) })
    .expect(201);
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
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'customer')", [
    user(6),
    a.tenant,
  ]);
  try {
    await b.agent.get(`/api/v1/cases/${c.id}`).set('X-Tenant-ID', a.tenant).expect(404);
    await db.tx({ userId: user(6), tenantId: a.tenant }, async (client) =>
      assert.equal((await client.query('SELECT 1 FROM cases WHERE id=$1', [c.id])).rowCount, 0),
    );
  } finally {
    await db.pool.query('DELETE FROM memberships WHERE user_id=$1 AND tenant_id=$2', [
      user(6),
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
  await send(operator, 'post', `/quotes/${q.id}/payment`, {
    idempotencyKey: randomUUID(),
    method: 'card',
  }).expect(409);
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
  await send(operator, 'post', `/cases/${c.id}/simulate-bind`, bind).expect(409);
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
  await send(security, 'post', `/reviews/${tour.snapshotId}/decisions`, decision).expect(201);
  assert.equal(
    (await send(operator, 'post', '/verification/check', { token }).expect(201)).body.teletour
      .status,
    'TOURISM_REVIEW',
  );
  await send(operator, 'post', `/cases/${c.id}/simulate-bind`, bind).expect(409);
  const queue = (await tourism.agent.get('/api/v1/reviews').expect(200)).body,
    assigned = queue.find((r: { id: string }) => r.id === tour.snapshotId);
  assert.equal(assigned.payload, undefined);
  assert.equal(assigned.travellerCount, 2);
  const assignedDetail = (await tourism.agent.get(`/api/v1/reviews/${tour.snapshotId}`).expect(200))
    .body;
  assert.equal(assignedDetail.payload.travellers, undefined);
  assert.equal(assignedDetail.payload.companyLicence.number, undefined);
  assert.deepEqual(
    assignedDetail.payload.vehicles.map(
      (vehicle: { assignedCount: number }) => vehicle.assignedCount,
    ),
    [1, 1],
  );
  assert.equal(assignedDetail.payload.vehicles[0].number, undefined);
  assert.equal(assignedDetail.payload.vehicles[0].travellerIds, undefined);
  await send(other, 'post', `/reviews/${tour.snapshotId}/decisions`, decision).expect(403);
  await send(tourism, 'post', `/reviews/${tour.snapshotId}/decisions`, decision).expect(201);
  await send(tourism, 'post', `/reviews/${tour.snapshotId}/decisions`, decision).expect(409);
  await send(security, 'post', `/reviews/${tour.snapshotId}/decisions`, decision).expect(409);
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

test('TeleTour-only parallel reviews allow security first but require both decisions', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    security = await actor(4);
  const tour = await submitTour(operator, await create(operator, 'group'));
  const decision = {
    snapshotHash: tour.tour.snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Synthetic parallel review',
  };
  await send(security, 'post', `/reviews/${tour.tour.snapshotId}/decisions`, decision).expect(201);
  const pending = (await operator.agent.get(`/api/v1/cases/${tour.id}`).expect(200)).body;
  assert.equal(pending.tour.status, 'TOURISM_REVIEW');
  assert.equal(pending.demoBindReady, false);
  assert.equal(pending.quotes.length, 0);
  await send(tourism, 'post', `/reviews/${tour.tour.snapshotId}/decisions`, decision).expect(201);
  const approved = (await operator.agent.get(`/api/v1/cases/${tour.id}`).expect(200)).body;
  assert.equal(approved.tour.status, 'DEMO_APPROVED');
  assert.equal(approved.snapshotId, null);
  const verified = (
    await send(operator, 'post', '/verification/check', {
      token: tour.verification[0].token,
    }).expect(201)
  ).body;
  assert.equal(verified.teletour.status, 'DEMO_APPROVED');
  assert.equal(verified.noPermit, true);
  assert.equal(verified.insurance.status, 'NOT_STARTED');
});

test('joint local Telex sample needs both same-version officer endorsements, with no insurance purchase', async () => {
  for (const order of [
    [4, 3],
    [3, 4],
  ]) {
    const operator = await actor(2),
      first = await actor(order[0]),
      second = await actor(order[1]),
      other = await actor(5),
      wrongRole = await actor(6);
    const c = await submitTour(operator, await create(operator, 'group'));
    const id = c.tour.snapshotId,
      snapshotHash = c.tour.snapshotHash;
    const decision = {
      snapshotHash,
      outcome: 'DEMO_APPROVED',
      reason: 'Synthetic parallel approval',
    };
    await send(first, 'post', `/reviews/${id}/endorsements`, { snapshotHash }).expect(409);
    await send(operator, 'post', `/cases/${c.id}/sample-teletour`, {}).expect(409);
    await send(first, 'post', `/reviews/${id}/decisions`, decision).expect(201);
    const endorsed = await Promise.all([
      send(first, 'post', `/reviews/${id}/endorsements`, { snapshotHash }).expect(201),
      send(first, 'post', `/reviews/${id}/endorsements`, { snapshotHash }).expect(201),
    ]);
    assert.equal(endorsed[0].body.id, endorsed[1].body.id);
    await send(operator, 'post', `/cases/${c.id}/sample-teletour`, {}).expect(409);
    await send(wrongRole, 'post', `/reviews/${id}/endorsements`, { snapshotHash }).expect(403);
    await send(second, 'post', `/reviews/${id}/decisions`, decision).expect(201);
    await send(second, 'post', `/reviews/${id}/endorsements`, {
      snapshotHash: '0'.repeat(64),
    }).expect(409);
    await send(second, 'post', `/reviews/${id}/endorsements`, { snapshotHash }).expect(201);
    const autoIssued = (await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body;
    assert.match(autoIssued.tour.sample.number, /^SAMPLE-TELEX-\d{8}$/);
    assert.equal(
      (
        await db.pool.query(
          'SELECT code,amount_minor FROM teletour_demo_fees WHERE snapshot_id=$1',
          [id],
        )
      ).rows[0].code,
      'DEMO_FREE',
    );
    const [issued, retried] = await Promise.all([
      send(operator, 'post', `/cases/${c.id}/sample-teletour`, {}).expect(201),
      send(operator, 'post', `/cases/${c.id}/sample-teletour`, {}).expect(201),
    ]);
    assert.equal(issued.body.number, retried.body.number);
    assert.match(issued.body.number, /^SAMPLE-TELEX-\d{8}$/);
    assert.equal(issued.body.feeCode, 'DEMO_FREE');
    assert.equal(issued.body.noPermit, true);
    await send(other, 'post', `/cases/${c.id}/sample-teletour`, {}).expect(404);
    await other.agent.get(`/api/v1/cases/${c.id}/sample-teletour.pdf`).expect(404);
    const detail = (await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body;
    assert.equal(detail.tour.sample.number, issued.body.number);
    assert.equal(detail.quotes.length, 0);
    await db.tx({ userId: user(5), tenantId: other.tenant }, async (client) => {
      assert.equal(
        (await client.query('SELECT 1 FROM teletour_endorsements WHERE snapshot_id=$1', [id]))
          .rowCount,
        0,
      );
      assert.equal(
        (await client.query('SELECT 1 FROM sample_teletour_documents WHERE case_id=$1', [c.id]))
          .rowCount,
        0,
      );
    });
    const pdf = await operator.agent.get(`/api/v1/cases/${c.id}/sample-teletour.pdf`).expect(200);
    assert.match(pdf.headers['content-type'], /application\/pdf/);
    const content = await pdfText(pdf.body);
    assert.match(content, /SAMPLE - NO PERMIT/);
    assert.match(content, /DEMO_FREE/);
    assert.match(content, new RegExp(`Source snapshot: ${id} \/ v1`));
    assert.match(content, /MoCT: DEMO_APPROVED \/ ENDORSED/);
    assert.match(content, /MoPS: DEMO_APPROVED \/ ENDORSED/);
    assert.match(content, new RegExp(`/#tour/${c.id}`));
  }
});

test('an older two-endorsement TeleTour version recovers one local sample', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    security = await actor(4),
    c = await submitTour(operator, await create(operator, 'group'));
  const id = c.tour.snapshotId,
    snapshotHash = c.tour.snapshotHash;
  for (const reviewer of [tourism, security])
    await send(reviewer, 'post', `/reviews/${id}/decisions`, {
      snapshotHash,
      outcome: 'DEMO_APPROVED',
      reason: 'Synthetic legacy approval',
    }).expect(201);
  for (const [stage, reviewerId] of [
    ['tourism', user(3)],
    ['security', user(4)],
  ])
    await db.pool.query(
      'INSERT INTO teletour_endorsements(id,snapshot_id,tenant_id,reviewer_id,stage,snapshot_hash) VALUES($1,$2,$3,$4,$5,$6)',
      [randomUUID(), id, operator.tenant, reviewerId, stage, snapshotHash],
    );
  assert.equal(
    (await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body.tour.sample,
    null,
  );
  const recovered = await Promise.all([
    send(operator, 'post', `/cases/${c.id}/sample-teletour`, {}).expect(201),
    send(operator, 'post', `/cases/${c.id}/sample-teletour`, {}).expect(201),
  ]);
  assert.equal(recovered[0].body.number, recovered[1].body.number);
  assert.match(recovered[0].body.number, /^SAMPLE-TELEX-\d{8}$/);
});

test('returned TeleTour cannot be endorsed or issued as a joint sample', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    security = await actor(4);
  const c = await submitTour(operator, await create(operator, 'group'));
  const id = c.tour.snapshotId,
    snapshotHash = c.tour.snapshotHash;
  await send(tourism, 'post', `/reviews/${id}/decisions`, {
    snapshotHash,
    outcome: 'RETURNED',
    reason: 'Synthetic correction required',
  }).expect(201);
  await send(security, 'post', `/reviews/${id}/decisions`, {
    snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Synthetic review',
  }).expect(201);
  await send(security, 'post', `/reviews/${id}/endorsements`, { snapshotHash }).expect(409);
  await send(operator, 'post', `/cases/${c.id}/sample-teletour`, {}).expect(409);
});

test('group insurance sample waits for matching joint Telex sample after payment and bind', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    security = await actor(4);
  const c = await submit(operator, await create(operator, 'group'));
  const quoted = (
    await send(operator, 'post', `/cases/${c.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body;
  const q = quoted.quotes[0];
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
  await send(operator, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(
    201,
  );
  const submitted = await submitTour(operator, c);
  const id = submitted.tour.snapshotId,
    snapshotHash = submitted.tour.snapshotHash;
  const decision = { snapshotHash, outcome: 'DEMO_APPROVED', reason: 'Synthetic group review' };
  await send(tourism, 'post', `/reviews/${id}/decisions`, decision).expect(201);
  await send(security, 'post', `/reviews/${id}/decisions`, decision).expect(201);
  await send(operator, 'post', `/cases/${c.id}/simulate-bind`, {
    quoteId: q.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(201);
  await send(operator, 'post', `/cases/${c.id}/sample-policy`, {}).expect(409);
  await send(tourism, 'post', `/reviews/${id}/endorsements`, { snapshotHash }).expect(201);
  await send(security, 'post', `/reviews/${id}/endorsements`, { snapshotHash }).expect(201);
  assert.ok((await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body.tour.sample);
  const policy = (await send(operator, 'post', `/cases/${c.id}/sample-policy`, {}).expect(201))
    .body;
  const verified = (
    await send(operator, 'post', '/verification/check', { token: policy.token }).expect(201)
  ).body;
  assert.equal(verified.insurance.status, 'SAMPLE_ONLY');
  assert.equal(verified.teletour.status, 'SAMPLE_ONLY');
  assert.equal(verified.noPermit, true);
});

test('officer reads one assigned snapshot through compact queue, detail and paged roster', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    security = await actor(4),
    outsider = await actor(5);
  const payload = draft('group');
  payload.travellers = Array.from({ length: 25 }, (_, index) => ({
    name: `Synthetic Guest ${String(index + 1).padStart(2, '0')}`,
    nationality: index === 24 ? 'CN' : 'LA',
    birthDate: '1990-01-01',
    documentNumber: `TEST-ROSTER-${index + 1}`,
  }));
  const group = (await send(operator, 'post', '/cases', payload).expect(201)).body;
  const tour = tourPayload(group);
  tour.vehicles![0].capacity = 25;
  tour.vehicles![0].travellerIds = group.payload.travellers.map(
    (row: { membershipId: string }) => row.membershipId,
  );
  const id = (await submitTour(operator, group, tour)).tour.snapshotId;
  const queue = (await tourism.agent.get('/api/v1/reviews/page').expect(200)).body.items.find(
    (item: { id: string }) => item.id === id,
  );
  assert.equal(queue.travellerCount, 25);
  assert.equal(queue.destination, 'Luang Prabang');
  assert.equal(queue.payload, undefined);
  const detail = (await tourism.agent.get(`/api/v1/reviews/${id}`).expect(200)).body;
  assert.equal(detail.snapshotHash, queue.snapshotHash);
  assert.equal(detail.payload.travellers, undefined);
  const first = (await tourism.agent.get(`/api/v1/reviews/${id}/travellers`).expect(200)).body;
  assert.equal(first.total, 25);
  assert.equal(first.items.length, 20);
  assert.equal(first.nextOffset, 20);
  assert.deepEqual(first.items[0], { name: 'Synthetic Guest 01', nationality: 'LA' });
  const second = (await tourism.agent.get(`/api/v1/reviews/${id}/travellers?offset=20`).expect(200))
    .body;
  assert.equal(second.items.length, 5);
  assert.equal(second.nextOffset, null);
  const match = (await tourism.agent.get(`/api/v1/reviews/${id}/travellers?q=CN`).expect(200)).body;
  assert.equal(match.total, 1);
  assert.equal(match.items[0].name, 'Synthetic Guest 25');
  assert.ok(!JSON.stringify({ queue, detail, first, second, match }).includes('documentNumber'));
  await tourism.agent
    .get(`/api/v1/reviews/${id}/travellers?q=TEST-ROSTER`)
    .expect(200)
    .then(({ body }) => assert.equal(body.total, 0));
  await outsider.agent.get(`/api/v1/reviews/${id}`).expect(403);
  await outsider.agent.get(`/api/v1/reviews/${id}/travellers`).expect(403);
  await security.agent.get(`/api/v1/reviews/${id}`).expect(200);
  await db.pool.query(
    "UPDATE review_grants SET active=false WHERE snapshot_id=$1 AND stage='tourism'",
    [id],
  );
  await tourism.agent.get(`/api/v1/reviews/${id}`).expect(404);
  await tourism.agent.get(`/api/v1/reviews/${id}/travellers`).expect(404);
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

test('officer purpose and age filters stay inside the assigned queue', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    other = await actor(5);
  const c = await submitTour(operator, await create(operator, 'group'));
  const recent = (
    await tourism.agent
      .get('/api/v1/reviews/page?purpose=teletour&age=recent&reference=' + c.reference)
      .expect(200)
  ).body;
  assert.equal(recent.purpose, 'teletour');
  assert.equal(recent.age, 'recent');
  assert.equal(recent.total, 1);
  assert.equal(recent.items[0].id, c.tour.snapshotId);
  assert.ok(recent.items[0].createdAt);
  const older = (
    await tourism.agent
      .get('/api/v1/reviews/page?purpose=teletour&age=older&reference=' + c.reference)
      .expect(200)
  ).body;
  assert.equal(older.total, 0);
  await tourism.agent.get('/api/v1/reviews/page?purpose=other').expect(400);
  await tourism.agent.get('/api/v1/reviews/page?age=other').expect(400);
  assert.equal(
    (await other.agent.get('/api/v1/reviews/page?reference=' + c.reference).expect(403)).body.error
      .code,
    'ROLE_DENIED',
  );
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

test('group QR reports failed payment and terminal synthetic bind outcomes', async () => {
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
    assert.equal(
      verified.insurance.status,
      { failure: 'PAYMENT_FAILED', decline: 'DEMO_DECLINED', unknown: 'BIND_UNKNOWN' }[outcome],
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
  const operator = await actor(2),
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
  try {
    await db.pool.query(
      "UPDATE memberships SET role='customer' WHERE user_id=$1 AND tenant_id=$2",
      [user(2), operator.tenant],
    );
    await send(operator, 'post', `/cases/${group.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(403);
  } finally {
    await db.pool.query(
      "UPDATE memberships SET role='submitter' WHERE user_id=$1 AND tenant_id=$2",
      [user(2), operator.tenant],
    );
  }
});
test('QA-26 revoked membership takes effect on next request', async () => {
  const a = await actor(6);
  try {
    await db.pool.query('UPDATE memberships SET active=false WHERE user_id=$1', [user(6)]);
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
    await db.pool.query('UPDATE memberships SET active=true WHERE user_id=$1', [user(6)]);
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
  const a = await actor(6);
  await db.pool.query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE user_id=$1", [
    user(6),
  ]);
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
    const linked = await db.pool.query('SELECT id FROM users WHERE issuer=$1 AND subject=$2', [
      issuer,
      subject,
    ]);
    assert.equal(linked.rowCount, 1);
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
    const forgedLogin = await forged.get('/api/v1/auth/login').expect(302);
    const forgedAuthorization = new URL(forgedLogin.headers.location);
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
    const wrongIssuerLogin = await wrongIssuer.get('/api/v1/auth/login').expect(302);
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
  const operator = await actor(2),
    tourism = await actor(3),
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
    user(3),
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
    await db.tx({ userId: user(3), tenantId }, async (client) => {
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
      [user(3), tourism.tenant],
    );
    await assertHidden(tourism.tenant);
    await db.pool.query("UPDATE memberships SET role='tourism' WHERE user_id=$1 AND tenant_id=$2", [
      user(3),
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
      user(3),
      tourism.tenant,
    ]);
    await db.pool.query('DELETE FROM memberships WHERE user_id=$1 AND tenant_id=$2', [
      user(3),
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
    await send(a, 'post', `/cases/${c.id}/sample-policy`, {}).expect(409);
  }
});

test('one owner-scoped individual sample PDF follows the current simulated payment and bind', async () => {
  const customer = await actor(1),
    other = await actor(6);
  const c = await submit(customer, await create(customer));
  await send(customer, 'post', `/cases/${c.id}/sample-policy`, {}).expect(409);
  await customer.agent.get(`/api/v1/cases/${c.id}/sample-policy.pdf`).expect(409);
  const quoted = (
    await send(customer, 'post', `/cases/${c.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body;
  const q = quoted.quotes[0];
  await send(customer, 'post', `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(customer, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'lao_qr',
    }).expect(201)
  ).body;
  await send(customer, 'post', `/cases/${c.id}/sample-policy`, {}).expect(409);
  await send(customer, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(
    201,
  );
  await send(customer, 'post', `/cases/${c.id}/sample-policy`, {}).expect(409);
  await send(customer, 'post', `/cases/${c.id}/simulate-bind`, {
    quoteId: q.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(201);
  const [first, retry] = await Promise.all([
    send(customer, 'post', `/cases/${c.id}/sample-policy`, {}).expect(201),
    send(customer, 'post', `/cases/${c.id}/sample-policy`, {}).expect(201),
  ]);
  assert.equal(first.body.number, retry.body.number);
  assert.match(first.body.number, /^SAMPLE-\d{8}_001$/);
  assert.equal(first.body.noCoverage, true);
  assert.equal(
    (await customer.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body.samplePolicy.number,
    first.body.number,
  );
  await send(other, 'post', `/cases/${c.id}/sample-policy`, {}).expect(404);
  await other.agent.get(`/api/v1/cases/${c.id}/sample-policy.pdf`).expect(404);
  const pdf = await customer.agent.get(`/api/v1/cases/${c.id}/sample-policy.pdf`).expect(200);
  assert.match(pdf.headers['content-type'], /application\/pdf/);
  assert.ok(pdf.body.subarray(0, 8).toString().startsWith('%PDF-1.4'));
  const content = await pdfText(pdf.body);
  assert.match(content, /SAMPLE - NO COVERAGE/);
  assert.match(content, new RegExp(first.body.number));
  assert.match(content, new RegExp(`Source snapshot: ${c.snapshotId} / v${c.version}`));
  assert.match(content, /Insurance: SAMPLE_ONLY; TeleTour: NOT_APPLICABLE/);
  const verified = (
    await send(customer, 'post', '/verification/check', { token: first.body.token }).expect(201)
  ).body;
  assert.equal(verified.insurance.status, 'SAMPLE_ONLY');
  assert.equal(verified.noCoverage, true);
  assert.equal(
    (
      await db.pool.query(
        "SELECT count(*)::int AS n FROM audit_events WHERE case_id=$1 AND action='sample.policy.downloaded'",
        [c.id],
      )
    ).rows[0].n,
    1,
  );
});

test('sample policy commands are disabled without the local demonstration flag', async () => {
  const platform = new Platform(new Database({ ...db.config, devLogin: false }));
  const context = { userId: user(1), tenantId: (await actor(1)).tenant, role: 'customer' as const };
  await assert.rejects(
    platform.issueSamplePolicy(context, randomUUID()),
    /isolated demonstration environment/,
  );
  await assert.rejects(
    platform.samplePolicyPdf(context, randomUUID()),
    /isolated demonstration environment/,
  );
});

test('requested local payment methods persist only one synthetic intent per quote', async () => {
  const customer = await actor(1);
  for (const method of ['lao_qr', 'visa', 'mastercard', 'alipay', 'wechat', 'lapnet']) {
    const c = await submit(customer, await create(customer));
    const q = (
      await send(customer, 'post', `/cases/${c.id}/quotes`, {
        productId: 'gold-demo',
        insurerId: 'demo-a',
      }).expect(201)
    ).body.quotes[0];
    await send(customer, 'post', `/quotes/${q.id}/accept`, {
      termsVersion: q.termsVersion,
      accepted: true,
    }).expect(201);
    const key = randomUUID();
    const first = (
      await send(customer, 'post', `/quotes/${q.id}/payment`, {
        idempotencyKey: key,
        method,
      }).expect(201)
    ).body;
    const retry = (
      await send(customer, 'post', `/quotes/${q.id}/payment`, {
        idempotencyKey: key,
        method,
      }).expect(201)
    ).body;
    assert.equal(first.id, retry.id);
    assert.equal(first.method, method);
    assert.equal(first.synthetic, true);
    assert.equal(first.status, 'PENDING');
    assert.equal(
      (await db.pool.query('SELECT count(*)::int AS count FROM payments WHERE quote_id=$1', [q.id]))
        .rows[0].count,
      1,
    );
    await send(customer, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: method === 'visa' ? 'mastercard' : 'visa',
    }).expect(409);
  }
  await send(customer, 'post', '/quotes/00000000-0000-4000-8000-000000000000/payment', {
    idempotencyKey: randomUUID(),
    method: 'unknown',
  }).expect(400);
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
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const record = (
    await db.pool.query(
      'SELECT c.status,p.status AS payment_status FROM cases c JOIN quotes q ON q.case_id=c.id JOIN payments p ON p.quote_id=q.id WHERE c.id=$1',
      [c.id],
    )
  ).rows[0];
  assert.ok(
    record.status === 'SUBMITTED'
      ? record.payment_status === 'SIMULATED_SUCCEEDED'
      : record.payment_status === 'PENDING',
  );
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

test('runtime role cannot add itself to an established tenant', async () => {
  const operator = await actor(2),
    other = await actor(6);
  await db.tx({ userId: user(6), tenantId: other.tenant }, async (client) => {
    await assert.rejects(
      client.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
        user(6),
        operator.tenant,
        'submitter',
      ]),
      /row-level security/i,
    );
  });
});

test('local registration isolates individual and agency accounts and versions synthetic KYC', async () => {
  const handle = `demo_${randomUUID().slice(0, 8)}`;
  const individual = request.agent(app.getHttpServer());
  const challenge = (await individual.get('/api/v1/auth/register').expect(200)).body;
  const registration = {
    handle,
    name: 'Synthetic New Traveller',
    kind: 'individual',
    password: 'Synthetic local passphrase 2026',
  };
  await individual
    .post('/api/v1/auth/register')
    .set('Origin', 'http://wrong.invalid')
    .set('X-CSRF-Token', challenge.csrf)
    .send(registration)
    .expect(403);
  await individual
    .post('/api/v1/auth/register')
    .set('Origin', origin)
    .send(registration)
    .expect(403);
  const registered = await individual
    .post('/api/v1/auth/register')
    .set('Origin', origin)
    .set('X-CSRF-Token', challenge.csrf)
    .send(registration)
    .expect(201);
  assert.equal(registered.body.role, 'customer');
  const person = (await individual.get('/api/v1/me').expect(200)).body;
  assert.equal(person.tenantId, registered.body.tenantId);
  const demoActors = (await request(app.getHttpServer()).get('/api/v1/auth/actors').expect(200))
    .body;
  assert.ok(!demoActors.some((actor: { id: string }) => actor.id === person.userId));
  await request(app.getHttpServer())
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: person.userId })
    .expect(401);
  const duplicate = request.agent(app.getHttpServer());
  const duplicateChallenge = (await duplicate.get('/api/v1/auth/register').expect(200)).body;
  const repeated = await Promise.all([
    duplicate
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .set('X-CSRF-Token', duplicateChallenge.csrf)
      .send(registration),
    duplicate
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .set('X-CSRF-Token', duplicateChallenge.csrf)
      .send(registration),
  ]);
  assert.deepEqual(repeated.map((result) => result.status).sort(), [409, 409]);
  const details = {
    displayName: 'Synthetic New Traveller',
    fullNameLao: 'ທົດລອງ',
    fullNameEnglish: 'Synthetic New Traveller',
    address: 'Sample address',
    location: 'Vientiane',
    contactEmail: '',
    contactPhone: '',
    nationality: 'LA',
  };
  await individual
    .put('/api/v1/profile')
    .set('Origin', origin)
    .set('X-CSRF-Token', person.csrf)
    .send({ expectedVersion: 0, details })
    .expect(200);
  assert.deepEqual((await individual.get('/api/v1/profile').expect(200)).body.details, details);
  const pendingKyc = (await individual.get('/api/v1/kyc').expect(200)).body;
  assert.equal(pendingKyc.status, 'DEMO_PENDING');
  assert.equal(pendingKyc.version, 1);
  const completed = await individual
    .post('/api/v1/kyc')
    .set('Origin', origin)
    .set('X-CSRF-Token', person.csrf)
    .send({ expectedVersion: 1 })
    .expect(201);
  assert.equal(completed.body.status, 'DEMO_COMPLETE');
  assert.equal(completed.body.version, 2);
  await individual
    .post('/api/v1/kyc')
    .set('Origin', origin)
    .set('X-CSRF-Token', person.csrf)
    .send({ expectedVersion: 1 })
    .expect(409);

  const agency = request.agent(app.getHttpServer());
  const agencyChallenge = (await agency.get('/api/v1/auth/register').expect(200)).body;
  const agencyResult = await agency
    .post('/api/v1/auth/register')
    .set('Origin', origin)
    .set('X-CSRF-Token', agencyChallenge.csrf)
    .send({
      handle: `agency_${randomUUID().slice(0, 8)}`,
      name: 'Synthetic Agent',
      kind: 'agency',
      agencyName: 'Synthetic Travel Agency',
      password: 'Synthetic agency passphrase 2026',
    })
    .expect(201);
  assert.equal(agencyResult.body.role, 'submitter');
  const agencyMe = (await agency.get('/api/v1/me').expect(200)).body;
  assert.notEqual(agencyMe.tenantId, person.tenantId);
  assert.equal((await agency.get('/api/v1/profile').expect(200)).body.kind, 'company');
  assert.equal(
    (await individual.get('/api/v1/profile').set('X-Tenant-ID', agencyMe.tenantId).expect(403)).body
      .error.code,
    'NO_MEMBERSHIP',
  );
  await db.tx({ userId: agencyMe.userId, tenantId: agencyMe.tenantId }, async (client) => {
    assert.equal(
      (await client.query('SELECT 1 FROM kyc_versions WHERE tenant_id=$1', [person.tenantId]))
        .rowCount,
      0,
    );
  });
  await agency
    .put('/api/v1/profile')
    .set('Origin', origin)
    .set('X-CSRF-Token', agencyMe.csrf)
    .send({
      expectedVersion: 0,
      details: {
        legalName: 'Synthetic Travel Agency',
        travelAgentName: 'Synthetic Agent',
        address: 'Sample address',
        location: 'Vientiane',
        licenceNumber: 'TEST-LICENCE',
        licenceEndDate: '2027-12-31',
        contactEmail: '',
        contactPhone: '',
        registrationReference: '',
      },
    })
    .expect(200);

  const racingHandle = `race_${randomUUID().slice(0, 8)}`;
  const contenders = [request.agent(app.getHttpServer()), request.agent(app.getHttpServer())];
  const tokens = await Promise.all(
    contenders.map(
      async (client) => (await client.get('/api/v1/auth/register').expect(200)).body.csrf,
    ),
  );
  const race = await Promise.all(
    contenders.map((client, index) =>
      client
        .post('/api/v1/auth/register')
        .set('Origin', origin)
        .set('X-CSRF-Token', tokens[index])
        .send({
          handle: racingHandle,
          name: 'Synthetic Race',
          kind: 'individual',
          password: 'Synthetic racing passphrase 2026',
        }),
    ),
  );
  assert.deepEqual(race.map((result) => result.status).sort(), [201, 409]);
  assert.equal(
    (
      await db.pool.query("SELECT 1 FROM users WHERE issuer='local-development' AND subject=$1", [
        `registered:${racingHandle}`,
      ])
    ).rowCount,
    1,
  );
});

test('registered local accounts re-enter with their own password after sign-out', async () => {
  const first = request.agent(app.getHttpServer());
  const second = request.agent(app.getHttpServer());
  const handle = `resume_${randomUUID().slice(0, 8)}`;
  const otherHandle = `other_${randomUUID().slice(0, 8)}`;
  const password = 'Synthetic traveller passphrase 2026';
  for (const [agent, accountHandle, secret] of [
    [first, handle, password],
    [second, otherHandle, 'Another synthetic passphrase 2026'],
  ] as const) {
    const challenge = (await agent.get('/api/v1/auth/register').expect(200)).body;
    await agent
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .set('X-CSRF-Token', challenge.csrf)
      .send({
        handle: accountHandle,
        name: 'Synthetic Account',
        kind: 'individual',
        password: secret,
      })
      .expect(201);
  }
  const firstMe = (await first.get('/api/v1/me').expect(200)).body;
  const otherMe = (await second.get('/api/v1/me').expect(200)).body;
  await first
    .delete('/api/v1/auth/session')
    .set('Origin', origin)
    .set('X-CSRF-Token', firstMe.csrf)
    .expect(200);
  await first.get('/api/v1/me').expect(401);
  const challenge = (await first.get('/api/v1/auth/reenter').expect(200)).body;
  await first
    .post('/api/v1/auth/reenter')
    .set('Origin', 'http://wrong.invalid')
    .set('X-CSRF-Token', challenge.csrf)
    .send({ handle, password })
    .expect(403);
  await first
    .post('/api/v1/auth/reenter')
    .set('Origin', origin)
    .send({ handle, password })
    .expect(403);
  await first
    .post('/api/v1/auth/reenter')
    .set('Origin', origin)
    .set('X-CSRF-Token', challenge.csrf)
    .send({ handle, password: 'wrong password value' })
    .expect(401);
  await first
    .post('/api/v1/auth/reenter')
    .set('Origin', origin)
    .set('X-CSRF-Token', challenge.csrf)
    .send({ handle: otherHandle, password })
    .expect(401);
  await first.get('/api/v1/me').expect(401);
  await first
    .post('/api/v1/auth/reenter')
    .set('Origin', origin)
    .set('X-CSRF-Token', challenge.csrf)
    .send({ handle, password })
    .expect(201);
  const resumed = (await first.get('/api/v1/me').expect(200)).body;
  assert.equal(resumed.userId, firstMe.userId);
  assert.equal(resumed.tenantId, firstMe.tenantId);
  assert.notEqual(resumed.tenantId, otherMe.tenantId);
  await db.tx({ userId: resumed.userId, tenantId: resumed.tenantId }, async (client) => {
    assert.equal(
      (await client.query('SELECT 1 FROM local_credentials WHERE user_id=$1', [otherMe.userId]))
        .rowCount,
      0,
    );
  });
  assert.equal(
    (await first.get('/api/v1/profile').set('X-Tenant-ID', otherMe.tenantId).expect(403)).body.error
      .code,
    'NO_MEMBERSHIP',
  );
  await db.pool.query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE user_id=$1", [
    firstMe.userId,
  ]);
  await first.get('/api/v1/me').expect(401);
  const expiredChallenge = (await first.get('/api/v1/auth/reenter').expect(200)).body;
  await first
    .post('/api/v1/auth/reenter')
    .set('Origin', origin)
    .set('X-CSRF-Token', expiredChallenge.csrf)
    .send({ handle, password })
    .expect(201);
  assert.equal((await first.get('/api/v1/me').expect(200)).body.userId, firstMe.userId);
  const limited = request.agent(app.getHttpServer());
  const limitedChallenge = (await limited.get('/api/v1/auth/reenter').expect(200)).body;
  for (let attempt = 0; attempt < 5; attempt++)
    await limited
      .post('/api/v1/auth/reenter')
      .set('Origin', origin)
      .set('X-CSRF-Token', limitedChallenge.csrf)
      .send({ handle: `missing_${handle}_${attempt}`, password: 'wrong local passphrase' })
      .expect(401);
  await limited
    .post('/api/v1/auth/reenter')
    .set('Origin', origin)
    .set('X-CSRF-Token', limitedChallenge.csrf)
    .send({ handle, password })
    .expect(201);
  const locked = request.agent(app.getHttpServer());
  const lockedChallenge = (await locked.get('/api/v1/auth/reenter').expect(200)).body;
  for (let attempt = 0; attempt < 5; attempt++)
    await locked
      .post('/api/v1/auth/reenter')
      .set('Origin', origin)
      .set('X-CSRF-Token', lockedChallenge.csrf)
      .send({ handle, password: 'wrong local passphrase' })
      .expect(401);
  await locked
    .post('/api/v1/auth/reenter')
    .set('Origin', origin)
    .set('X-CSRF-Token', lockedChallenge.csrf)
    .send({ handle, password })
    .expect(429);
  assert.equal(
    (
      await db.pool.query(
        'SELECT 1 FROM local_credentials c JOIN users u ON u.id=c.user_id WHERE u.subject=$1 AND c.verifier::text LIKE $2',
        [`registered:${handle}`, `%${password}%`],
      )
    ).rowCount,
    0,
  );
});

test('local registration is absent when development login is disabled', async () => {
  const withoutLocal = await createApp({ ...db.config, devLogin: false });
  try {
    await request(withoutLocal.getHttpServer()).get('/api/v1/auth/register').expect(404);
    await request(withoutLocal.getHttpServer()).get('/api/v1/auth/reenter').expect(404);
    await request(withoutLocal.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({})
      .expect(404);
    await request(withoutLocal.getHttpServer())
      .post('/api/v1/auth/reenter')
      .set('Origin', origin)
      .send({})
      .expect(404);
  } finally {
    await withoutLocal.close();
  }
});

test('role change cannot bind an individual case to a company profile', async () => {
  const customer = await actor(1),
    c = await create(customer);
  await db.pool.query("UPDATE memberships SET role='submitter' WHERE user_id=$1 AND tenant_id=$2", [
    user(1),
    customer.tenant,
  ]);
  try {
    const reassigned = await actor(1);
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
      [user(1), customer.tenant],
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

test('10,000-row local import saves atomically and 10,001 rows or oversized text do not change the draft', async () => {
  const operator = await actor(2);
  const c = await create(operator, 'group');
  const header = 'name,nationality,birthDate,documentNumber\n';
  const rows = Array.from(
    { length: 10000 },
    (_, index) => `Synthetic Person ${index},LA,1990-01-01,TEST-LARGE-${index}\n`,
  );
  const csv = header + rows.join('');
  const preview = (
    await send(operator, 'post', '/imports/preview', {
      caseId: c.id,
      sourceKind: 'csv',
      csv,
    }).expect(201)
  ).body;
  assert.equal(preview.rows.length, 10000);
  assert.equal(preview.errors.length, 0);
  const saved = (
    await send(operator, 'put', `/cases/${c.id}`, {
      expectedVersion: c.version,
      payload: { ...c.payload, travellers: preview.rows },
      importBatchId: preview.batchId,
    }).expect(200)
  ).body;
  assert.equal(saved.payload.travellers.length, 10000);
  assert.equal(saved.imports[0].appliedVersion, c.version + 1);
  const excess = await send(operator, 'post', '/imports/preview', {
    caseId: c.id,
    sourceKind: 'csv',
    csv: csv + rows[0],
  }).expect(201);
  assert.equal(excess.body.rows.length, 0);
  assert.match(excess.body.errors[0].message, /10,000/);
  await send(operator, 'post', '/imports/preview', {
    caseId: c.id,
    sourceKind: 'csv',
    csv: ' '.repeat(2_000_001),
  }).expect(400);
  assert.equal(
    (await operator.agent.get(`/api/v1/cases/${c.id}`).expect(200)).body.version,
    c.version + 1,
  );
  const tour = tourPayload(saved);
  tour.vehicles = Array.from({ length: 10 }, (_, index) => ({
    number: `TEST-BUS-${index}`,
    expiresOn: '2027-01-01',
    capacity: 1000,
    travellerIds: saved.payload.travellers
      .slice(index * 1000, (index + 1) * 1000)
      .map((row: { membershipId: string }) => row.membershipId),
  }));
  const submitted = await submitTour(operator, saved, tour);
  assert.equal(submitted.verification.length, 10000);
  assert.equal(submitted.tour.payload.travellers.length, 10000);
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
