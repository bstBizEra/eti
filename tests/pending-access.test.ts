import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import type { AdminGrantResult, AdminPendingAccessList } from '../shared/admin.js';

// Pending access for broker sign-ins (ADR-051, migration 042): an operations admin lists
// people who signed in through the configured OIDC issuer and hold no membership, and grants
// one of them staff or finance through operations_invite_member. Every actor here is a
// dedicated user with a single membership in a dedicated tenant, so concurrent test files
// never see a changed seeded user.

// Read per request by server/admin.ts; this file runs in its own process.
const broker = 'https://synthetic-broker.example';
process.env.OIDC_ISSUER = broker;

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const ops = randomUUID(),
  otherOps = randomUUID(),
  agency = randomUUID();
const ids = {
  admin: randomUUID(),
  staff: randomUUID(),
  finance: randomUUID(),
  otherAdmin: randomUUID(),
  agencyAdmin: randomUUID(),
};
// Broker users (no membership unless stated) and a non-broker user.
const people = {
  first: randomUUID(),
  second: randomUUID(),
  third: randomUUID(),
  racing: randomUUID(),
  elsewhere: randomUUID(),
  local: randomUUID(),
};
const ruleIds: string[] = [];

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
    [ops, 'Pending access test operations', 'operations'],
    [otherOps, 'Pending access test other operations', 'operations'],
    [agency, 'Pending access test agency', 'operator'],
  ])
    await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
      id,
      name,
      kind,
    ]);
  for (const [user, tenant, role] of [
    [ids.admin, ops, 'admin'],
    [ids.staff, ops, 'staff'],
    [ids.finance, ops, 'finance'],
    [ids.otherAdmin, otherOps, 'admin'],
    [ids.agencyAdmin, agency, 'admin'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Pending access test actor')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
  }
  for (const [id, name] of [
    [people.first, 'Synthetic Broker First'],
    [people.second, 'Synthetic Broker Second'],
    [people.third, 'Synthetic Broker Third'],
    [people.racing, 'Synthetic Broker Racing'],
    [people.elsewhere, 'Synthetic Broker Elsewhere'],
  ])
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name,first_signin_at,last_signin_at) VALUES($1,$2,$3,$4,now()-interval '2 days',now())",
      [id, broker, `synthetic-subject-${id}`, name],
    );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'preparer')", [
    people.elsewhere,
    agency,
  ]);
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic Local Pending')",
    [people.local, people.local],
  );
});
after(async () => {
  if (ruleIds.length)
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [ruleIds]);
  await app?.close();
});

async function flagOn(tenantId: string) {
  const id = randomUUID();
  ruleIds.push(id);
  await db.pool.query(
    "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'admin.console',$2,true)",
    [id, tenantId],
  );
}
async function actor(userId: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf as string };
}
type Actor = Awaited<ReturnType<typeof actor>>;
const list = (a: Actor) => a.agent.get('/api/v1/admin/pending-access');
const grant = (a: Actor, userId: string, body: unknown) =>
  a.agent
    .post(`/api/v1/admin/pending-access/${userId}/grant`)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);
const memberships = async (userId: string) =>
  (await db.pool.query('SELECT tenant_id,role,active FROM memberships WHERE user_id=$1', [userId]))
    .rows as { tenant_id: string; role: string; active: boolean }[];
const audits = async (userId: string) =>
  (
    await db.pool.query(
      'SELECT tenant_id,actor_id,action FROM admin_audit_events WHERE target_user_id=$1',
      [userId],
    )
  ).rows as { tenant_id: string; actor_id: string; action: string }[];

test('ADR-051: pending access is hidden (404) while admin.console is off', async () => {
  const a = await actor(ids.admin);
  await list(a).expect(404);
  await grant(a, people.first, { role: 'staff' }).expect(404);
  assert.deepEqual(await memberships(people.first), []);
});

test('ADR-051: admins see broker sign-ins with no membership, and nothing else', async () => {
  await flagOn(ops);
  const body = (await list(await actor(ids.admin)).expect(200)).body as AdminPendingAccessList;
  assert.equal(body.signInConfigured, true);
  const mine = body.items.filter((p) => Object.values(people).includes(p.userId));
  assert.deepEqual(
    mine.map((p) => p.userId).sort(),
    [people.first, people.racing, people.second, people.third].sort(),
  );
  for (const p of mine) {
    assert.deepEqual(Object.keys(p).sort(), ['firstSignInAt', 'lastSignInAt', 'name', 'userId']);
    assert.ok(p.firstSignInAt && p.lastSignInAt && p.firstSignInAt < p.lastSignInAt);
  }
  // Never the issuer subject: only id, display name and times leave the server.
  assert.ok(!JSON.stringify(body).includes('synthetic-subject-'));
  assert.ok(!body.items.some((p) => p.userId === people.elsewhere || p.userId === people.local));
});

test('ADR-051: only operations admins may list or grant', async () => {
  await flagOn(agency);
  for (const id of [ids.staff, ids.finance]) {
    const a = await actor(id);
    const refused = await list(a).expect(403);
    assert.equal(refused.body.error.code, 'ROLE_DENIED');
    await grant(a, people.first, { role: 'staff' }).expect(403);
  }
  // An admin role in a tenant that is not an operations organisation.
  const z = await actor(ids.agencyAdmin);
  assert.equal((await list(z).expect(403)).body.error.code, 'OPERATIONS_ONLY');
  await grant(z, people.first, { role: 'staff' }).expect(403);
  // Anonymous, and a write without the CSRF token.
  await request(app.getHttpServer()).get('/api/v1/admin/pending-access').expect(401);
  const a = await actor(ids.admin);
  await a.agent
    .post(`/api/v1/admin/pending-access/${people.first}/grant`)
    .set('Origin', origin)
    .send({ role: 'staff' })
    .expect(403);
  // A tenant header naming another operations tenant: no membership there.
  await a.agent.get('/api/v1/admin/pending-access').set('X-Tenant-ID', otherOps).expect(403);
  assert.deepEqual(await memberships(people.first), []);
});

test('ADR-051: a grant makes one membership, is audited and is idempotent', async () => {
  const a = await actor(ids.admin);
  const first = (await grant(a, people.first, { role: 'staff' }).expect(201))
    .body as AdminGrantResult;
  assert.deepEqual(first, { userId: people.first, role: 'staff', status: 'GRANTED' });
  const again = (await grant(a, people.first, { role: 'staff' }).expect(201))
    .body as AdminGrantResult;
  assert.equal(again.status, 'ALREADY_GRANTED');
  assert.deepEqual(await memberships(people.first), [
    { tenant_id: ops, role: 'staff', active: true },
  ]);
  assert.deepEqual(await audits(people.first), [
    { tenant_id: ops, actor_id: ids.admin, action: 'member.access_granted' },
  ]);
  // A different role is not a repeat: role changes go through Members.
  assert.equal(
    (await grant(a, people.first, { role: 'finance' }).expect(409)).body.error.code,
    'ALREADY_MEMBER',
  );
  // Finance works the same way; the granted people leave the pending list.
  await grant(a, people.second, { role: 'finance' }).expect(201);
  assert.deepEqual(await memberships(people.second), [
    { tenant_id: ops, role: 'finance', active: true },
  ]);
  const left = ((await list(a).expect(200)).body as AdminPendingAccessList).items.map(
    (p) => p.userId,
  );
  assert.ok(!left.includes(people.first) && !left.includes(people.second));
  // The console's own trail shows the grant.
  const feed = (await a.agent.get('/api/v1/admin/audit').expect(200)).body as {
    items: { action: string; subject?: string }[];
  };
  assert.ok(
    feed.items.some(
      (e) => e.action === 'member.access_granted' && e.subject === 'Synthetic Broker First',
    ),
  );
});

test('ADR-051: concurrent grants for one person make one membership', async () => {
  const a = await actor(ids.admin);
  const results = await Promise.all(
    [1, 2, 3].map(async () => (await grant(a, people.racing, { role: 'staff' })).body),
  );
  assert.deepEqual(results.map((r: AdminGrantResult) => r.status).sort(), [
    'ALREADY_GRANTED',
    'ALREADY_GRANTED',
    'GRANTED',
  ]);
  assert.equal((await memberships(people.racing)).length, 1);
  assert.equal((await audits(people.racing)).length, 1);
});

test('ADR-051: refusals: admin role, unknown, non-broker, already a member, other tenant', async () => {
  const a = await actor(ids.admin);
  // Admin still needs the four-eyes request (ADR-033); no shortcut here.
  await grant(a, people.third, { role: 'admin' }).expect(400);
  await grant(a, people.third, { role: 'staff', extra: true }).expect(400);
  await grant(a, 'not-a-uuid', { role: 'staff' }).expect(400);
  assert.equal(
    (await grant(a, randomUUID(), { role: 'staff' }).expect(404)).body.error.code,
    'NOT_FOUND',
  );
  for (const id of [people.local, ids.staff, ids.admin])
    assert.equal(
      (await grant(a, id, { role: 'staff' }).expect(409)).body.error.code,
      'NOT_BROKER_USER',
    );
  assert.equal(
    (await grant(a, people.elsewhere, { role: 'staff' }).expect(409)).body.error.code,
    'ALREADY_MEMBER',
  );
  assert.deepEqual(await memberships(people.local), []);
  assert.deepEqual(await memberships(people.elsewhere), [
    { tenant_id: agency, role: 'preparer', active: true },
  ]);
  // A second operations tenant grants first; this tenant then cannot take the person over.
  await flagOn(otherOps);
  const z = await actor(ids.otherAdmin);
  await grant(z, people.third, { role: 'finance' }).expect(201);
  assert.equal(
    (await grant(a, people.third, { role: 'finance' }).expect(409)).body.error.code,
    'ALREADY_MEMBER',
  );
  assert.deepEqual(await memberships(people.third), [
    { tenant_id: otherOps, role: 'finance', active: true },
  ]);
  assert.deepEqual(await audits(people.third), [
    { tenant_id: otherOps, actor_id: ids.otherAdmin, action: 'member.access_granted' },
  ]);
});

test('ADR-051: the runtime role sees nothing without an operations admin context', async () => {
  const probe = randomUUID();
  await db.pool.query(
    'INSERT INTO users(id,issuer,subject,name,first_signin_at,last_signin_at) VALUES($1,$2,$3,$4,now(),now())',
    [probe, broker, `synthetic-subject-${probe}`, 'Synthetic Broker Probe'],
  );
  for (const userId of [ids.staff, ids.finance, ids.agencyAdmin])
    await db.tx({ userId, tenantId: userId === ids.agencyAdmin ? agency : ops }, async (c) => {
      assert.equal(
        (await c.query('SELECT * FROM operations_pending_access($1)', [broker])).rowCount,
        0,
      );
      assert.equal(
        (await c.query('SELECT operations_access_status($1,$2) AS s', [probe, broker])).rows[0].s,
        null,
      );
      await assert.rejects(
        c.query("SELECT operations_invite_member($1,'staff')", [probe]),
        /Only an operations admin/,
      );
    });
  await db.tx({ userId: ids.admin, tenantId: ops }, async (c) => {
    assert.equal(
      (await c.query('SELECT operations_access_status($1,$2) AS s', [probe, broker])).rows[0].s,
      'pending',
    );
    // The runtime role may stamp last_signin_at only; identity columns stay read-only.
    await assert.rejects(
      c.query("UPDATE users SET name='Changed' WHERE id=$1", [probe]),
      /permission denied/,
    );
  });
  assert.deepEqual(await memberships(probe), []);
});
