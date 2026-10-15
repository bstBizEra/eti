import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import type { Application } from '../shared/contracts.js';

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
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
  const frozen = await submit(operator, c),
    decision = {
      snapshotHash: frozen.snapshotHash,
      outcome: 'DEMO_APPROVED',
      reason: 'Synthetic review completed',
    };
  await send(operator, 'post', `/cases/${c.id}/quotes`, { productId: 'essential-demo' }).expect(
    409,
  );
  await send(security, 'post', `/reviews/${frozen.snapshotId}/decisions`, decision).expect(409);
  const queue = (await tourism.agent.get('/api/v1/reviews').expect(200)).body,
    assigned = queue.find((r: { id: string }) => r.id === frozen.snapshotId);
  assert.equal(assigned.payload.travellers[0].documentNumber, undefined);
  assert.equal(assigned.payload.travellers[0].birthDate, undefined);
  assert.equal(assigned.payload.companyLicence.number, undefined);
  await send(other, 'post', `/reviews/${frozen.snapshotId}/decisions`, decision).expect(403);
  await send(tourism, 'post', `/reviews/${frozen.snapshotId}/decisions`, decision).expect(201);
  await send(tourism, 'post', `/reviews/${frozen.snapshotId}/decisions`, decision).expect(409);
  await send(security, 'post', `/reviews/${frozen.snapshotId}/decisions`, decision).expect(201);
  const quoted = (
      await send(operator, 'post', `/cases/${c.id}/quotes`, { productId: 'essential-demo' }).expect(
        201,
      )
    ).body,
    q = quoted.quotes[0];
  await send(operator, 'post', `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(operator, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body;
  const second = (
    await send(operator, 'post', `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body;
  assert.equal(payment.id, second.id);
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
  const bound = (await send(operator, 'post', `/cases/${c.id}/simulate-bind`, bind).expect(201))
    .body;
  assert.equal(bound.noCoverage, true);
  await send(operator, 'post', `/cases/${c.id}/simulate-bind`, bind).expect(201);
  const evidence = (await operator.agent.get(`/api/v1/cases/${c.id}/evidence`).expect(200)).body;
  assert.equal(evidence.noCoverage, true);
  assert.ok(!JSON.stringify(evidence).includes('documentNumber'));
  assert.equal(
    (await db.pool.query('SELECT count(*) FROM bind_attempts WHERE quote_id=$1', [q.id])).rows[0]
      .count,
    '1',
  );
});
test('QA-12/14 revision invalidates old quote and current review grants', async () => {
  const a = await actor(1),
    c = await submit(a, await create(a));
  const quoted = (
      await send(a, 'post', `/cases/${c.id}/quotes`, { productId: 'essential-demo' }).expect(201)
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
  await send(tourism, 'post', `/reviews/${group.snapshotId}/decisions`, {
    snapshotHash: group.snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Stale review',
  }).expect(404);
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

test('QA-22/26 officer grants enforce the active role and selected agency at API and RLS layers', async () => {
  const operator = await actor(2),
    tourism = await actor(3),
    frozen = await submit(operator, await create(operator, 'group')),
    agency = randomUUID();
  const decision = {
    snapshotHash: frozen.snapshotHash,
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
    await send(tourism, 'post', `/reviews/${frozen.snapshotId}/decisions`, decision)
      .set('X-Tenant-ID', tenantId)
      .expect(404);
    await db.tx({ userId: user(3), tenantId }, async (client) => {
      for (const table of ['review_grants', 'snapshots', 'decisions', 'audit_events']) {
        const column = table === 'snapshots' ? 'id' : 'snapshot_id';
        assert.equal(
          (await client.query(`SELECT 1 FROM ${table} WHERE ${column}=$1`, [frozen.snapshotId]))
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
    assert.ok(queue.some((r: { id: string }) => r.id === frozen.snapshotId));
    await send(tourism, 'post', `/reviews/${frozen.snapshotId}/decisions`, decision)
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
      await send(a, 'post', `/cases/${c.id}/quotes`, { productId: 'essential-demo' }).expect(201)
    ).body;
    const q = quoted.quotes[0];
    await send(a, 'post', `/quotes/${q.id}/accept`, {
      termsVersion: q.termsVersion,
      accepted: true,
    }).expect(201);
    const p = (
      await send(a, 'post', `/quotes/${q.id}/payment`, { idempotencyKey: randomUUID() }).expect(201)
    ).body;
    await send(a, 'post', `/cases/${c.id}/quotes`, { productId: 'plus-demo' }).expect(409);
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
    await send(a, 'post', `/cases/${c.id}/quotes`, { productId: 'essential-demo' }).expect(201)
  ).body.quotes[0];
  await send(a, 'post', `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(201);
  const p = (
    await send(a, 'post', `/quotes/${q.id}/payment`, { idempotencyKey: randomUUID() }).expect(201)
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
