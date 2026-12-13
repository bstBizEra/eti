import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { useFixtureClock } from './fixtureClock.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import type { Application } from '../shared/contracts.js';
import type { AdminCase, AdminExceptionQueue, AdminUsers } from '../shared/admin.js';
import type { AuditPage } from '../shared/audit.js';
import { integrationNames, type IntegrationState } from '../server/integrations.js';

// Admin console v1 (ADR-033, migration 027): eTravel operations staff only, behind
// `admin.console`; masked personal data with an audited, time-limited reveal; four-eyes
// admin grants. Negatives cover every other role, a non-operations tenant and a second
// operations tenant, at the API and at the runtime database role.

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const operations = '00000000-0000-4000-8000-000000002900';
const admin = 2901,
  staff = 2902,
  secondAdmin = 2903,
  finance = 2904;
// Tenants of every non-console seeded role: traveller, operator, tourism, security,
// insurer, province officer, border officer.
const otherTenants = [101, 102, 103, 104, 201, 301, 302].map(user);
const ruleIds: string[] = [];
before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  useFixtureClock(app);
  db = app.get(Database);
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
    "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'admin.console',$2,true) ON CONFLICT DO NOTHING",
    [id, tenantId],
  );
}
async function actor(n: number | string) {
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: typeof n === 'number' ? user(n) : n })
    .expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return {
    agent,
    csrf: body.csrf as string,
    tenant: body.tenantId as string,
    userId: body.userId as string,
    flags: body.flags as Record<string, boolean>,
  };
}
type Actor = Awaited<ReturnType<typeof actor>>;
const send = (a: Actor, method: 'post' | 'put', path: string, body: unknown = {}) =>
  a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);
const get = (a: Actor, path: string) => a.agent.get('/api/v1' + path);

function draft(): Application {
  return {
    kind: 'individual',
    destination: 'Luang Prabang',
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    travellers: [
      {
        name: 'Synthetic Console Traveller',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: 'TEST-' + randomUUID().slice(0, 8).toUpperCase(),
      },
    ],
    itinerary: [],
  };
}
async function submitted(a: Actor) {
  const c = (await send(a, 'post', '/cases', draft()).expect(201)).body;
  return (
    await send(a, 'post', `/cases/${c.id}/submit`, {
      expectedVersion: c.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body as { id: string; reference: string; payload: Application };
}
async function payment(a: Actor) {
  const c = await submitted(a);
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
      method: 'lao_qr',
    }).expect(201)
  ).body;
  const attempt = (
    await send(a, 'post', `/payments/${p.id}/attempts`, { idempotencyKey: randomUUID() }).expect(
      201,
    )
  ).body;
  return { c, q, p, attempt };
}

test('ADR-033: the console ships dark; /admin stays the planned placeholder while off', async () => {
  const a = await actor(admin);
  assert.equal(a.flags['admin.console'], false);
  for (const path of ['/admin/exceptions', '/admin/users', '/admin/audit', '/admin/integrations'])
    await get(a, path).expect(404);
  await send(a, 'post', '/admin/users', { name: 'Nobody Invited', role: 'staff' }).expect(404);
});

test('ADR-033: every non-console role and anonymous requests are refused', async () => {
  await flagOn(operations);
  for (const tenant of otherTenants) await flagOn(tenant);
  await request(app.getHttpServer()).get('/api/v1/admin/exceptions').expect(401);
  const somebody = randomUUID();
  // customer, submitter, preparer, tourism, security, insurer, province officer, border
  for (const n of [1, 2, 7, 3, 4, 8, 13, 14]) {
    const a = await actor(n);
    assert.equal(a.flags['admin.console'], true, `flag on for role ${n}'s tenant`);
    for (const path of [
      '/admin/exceptions',
      '/admin/users',
      '/admin/audit',
      `/admin/cases/${somebody}`,
    ]) {
      const refused = await get(a, path).expect(403);
      assert.equal(refused.body.error.code, 'ROLE_DENIED', `${n} ${path}`);
    }
    await send(a, 'post', `/admin/cases/${somebody}/reveals`, {
      reason: 'Synthetic reason long enough',
    }).expect(403);
    await send(a, 'post', '/admin/users', { name: 'Nobody Invited', role: 'staff' }).expect(403);
    // The runtime role sees nothing through the operations functions either.
    const rows = await db.tx({ userId: a.userId, tenantId: a.tenant }, async (client) => ({
      exceptions: (await client.query('SELECT * FROM operations_exceptions()')).rowCount,
      reveals: (await client.query('SELECT * FROM pii_reveals')).rowCount,
      audit: (await client.query('SELECT * FROM admin_audit_events')).rowCount,
      requests: (await client.query('SELECT * FROM admin_role_requests')).rowCount,
    }));
    assert.deepEqual(rows, { exceptions: 0, reveals: 0, audit: 0, requests: 0 });
  }
  // Staff and finance use the console but not user management.
  for (const n of [staff, finance]) {
    const a = await actor(n);
    await get(a, '/admin/exceptions').expect(200);
    await get(a, '/admin/users').expect(403);
    await send(a, 'post', '/admin/users', { name: 'Nobody Invited', role: 'staff' }).expect(403);
  }
  await get(await actor(finance), '/admin/audit').expect(403);
});

test('ADR-033: an admin role outside an operations organisation is refused', async () => {
  const id = randomUUID(),
    org = randomUUID();
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic operator-tenant admin')",
    [id, id],
  );
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic operator org','operator')",
    [org],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'admin')", [
    id,
    org,
  ]);
  await flagOn(org);
  const a = await actor(id);
  const refused = await get(a, '/admin/exceptions').expect(403);
  assert.equal(refused.body.error.code, 'OPERATIONS_ONLY');
  await get(a, '/admin/users').expect(403);
  const seen = await db.tx({ userId: id, tenantId: org }, async (client) => ({
    exceptions: (await client.query('SELECT * FROM operations_exceptions()')).rowCount,
    members: (await client.query('SELECT * FROM memberships')).rowCount,
  }));
  assert.deepEqual(seen, { exceptions: 0, members: 1 }, 'only its own membership row');
});

test('ADR-033: the exception queue links failed, expired, unanswered and stuck cases', async () => {
  await flagOn(operations);
  const mali = await actor(1);
  const failed = await payment(mali);
  await send(mali, 'post', `/payment-attempts/${failed.attempt.id}/simulate`, {
    outcome: 'failure',
  }).expect(201);
  const expired = await payment(mali);
  await db.pool.query(
    "UPDATE payment_attempts SET expires_at=now()-interval '1 second' WHERE id=$1",
    [expired.attempt.id],
  );
  const unanswered = await payment(mali);
  await send(mali, 'post', `/payment-attempts/${unanswered.attempt.id}/simulate`, {
    outcome: 'success',
  }).expect(201);
  await send(mali, 'post', `/cases/${unanswered.c.id}/simulate-bind`, {
    quoteId: unanswered.q.id,
    idempotencyKey: randomUUID(),
    outcome: 'unknown',
  }).expect(201);
  const stuck = await submitted(mali);
  await db.pool.query("UPDATE cases SET updated_at=now()-interval '3 days' WHERE id=$1", [
    stuck.id,
  ]);
  const fresh = await submitted(mali);
  for (const n of [admin, staff, finance]) {
    const queue = (await get(await actor(n), '/admin/exceptions').expect(200))
      .body as AdminExceptionQueue;
    const kindOf = (id: string) => queue.items.filter((i) => i.caseId === id).map((i) => i.kind);
    assert.deepEqual(kindOf(failed.c.id), ['payment_failed']);
    assert.deepEqual(kindOf(expired.c.id), ['payment_expired']);
    assert.deepEqual(kindOf(unanswered.c.id), ['partner_unavailable']);
    assert.deepEqual(kindOf(stuck.id), ['stuck']);
    assert.deepEqual(kindOf(fresh.id), []);
    const item = queue.items.find((i) => i.caseId === failed.c.id)!;
    assert.equal(item.reference, failed.c.reference);
    assert.equal(item.caseKind, 'individual');
    assert.equal(queue.synthetic, true);
    // The queue carries no traveller identity.
    assert.ok(!JSON.stringify(queue).includes('Synthetic Console Traveller'));
  }
});

test('ADR-033: personal data is masked unless this actor has an unexpired, reasoned reveal', async () => {
  await flagOn(operations);
  const mali = await actor(1);
  const c = await submitted(mali);
  const traveller = c.payload.travellers[0];
  const a = await actor(admin),
    s = await actor(staff),
    f = await actor(finance);
  const masked = (await get(a, `/admin/cases/${c.id}`).expect(200)).body as AdminCase;
  assert.equal(masked.reference, c.reference);
  assert.equal(masked.revealedUntil, null);
  assert.equal(masked.canReveal, true);
  assert.deepEqual(masked.travellers[0], {
    name: 'S*** C*** T***',
    nationality: 'LA',
    birthDate: '****-**-**',
    documentNumber: '***' + traveller.documentNumber.slice(-2),
  });
  for (const raw of [traveller.name, traveller.documentNumber, traveller.birthDate])
    assert.ok(!JSON.stringify(masked).includes(raw), 'masked response carries no raw value');

  // No reason, a blank or too-short reason, or unknown fields: refused, nothing revealed.
  for (const body of [{}, { reason: '' }, { reason: '   short   ' }, { reason: 'x'.repeat(501) }])
    await send(a, 'post', `/admin/cases/${c.id}/reveals`, body).expect(400);
  await send(a, 'post', `/admin/cases/${c.id}/reveals`, {
    reason: 'Valid reason text',
    minutes: 60,
  }).expect(400);
  // Finance never reveals; an unknown case is 404.
  await send(f, 'post', `/admin/cases/${c.id}/reveals`, {
    reason: 'Finance wants to look at names',
  }).expect(403);
  assert.equal(
    ((await get(f, `/admin/cases/${c.id}`).expect(200)).body as AdminCase).canReveal,
    false,
  );
  await send(a, 'post', `/admin/cases/${randomUUID()}/reveals`, {
    reason: 'Checking a case that does not exist',
  }).expect(404);
  assert.equal(
    Number(
      (await db.pool.query('SELECT count(*) FROM pii_reveals WHERE case_id=$1', [c.id])).rows[0]
        .count,
    ),
    0,
  );

  const reason = 'Traveller called about a failed payment (synthetic test)';
  const shown = (await send(a, 'post', `/admin/cases/${c.id}/reveals`, { reason }).expect(201))
    .body as AdminCase;
  assert.equal(shown.travellers[0].name, traveller.name);
  assert.equal(shown.travellers[0].documentNumber, traveller.documentNumber);
  assert.equal(shown.travellers[0].birthDate, traveller.birthDate);
  const minutes = (Date.parse(shown.revealedUntil!) - Date.now()) / 60000;
  assert.ok(minutes > 9 && minutes <= 10.1, 'reveal lasts about ten minutes');
  assert.equal(
    ((await get(a, `/admin/cases/${c.id}`).expect(200)).body as AdminCase).travellers[0].name,
    traveller.name,
  );
  // A reveal is per actor: a colleague still sees masked data.
  assert.equal(
    ((await get(s, `/admin/cases/${c.id}`).expect(200)).body as AdminCase).travellers[0].name,
    'S*** C*** T***',
  );
  // The reveal and its reason are in the console audit, readable by admin and staff.
  for (const reader of [a, s]) {
    const trail = (await get(reader, '/admin/audit?limit=100').expect(200)).body as AuditPage;
    const event = trail.items.find((e) => e.action === 'pii.revealed' && e.subject === c.reference);
    assert.ok(event, 'reveal audited with the case reference');
    assert.equal(event.actor, 'Anousone · eTravel admin');
  }
  const stored = (
    await db.pool.query(
      "SELECT reason FROM admin_audit_events WHERE action='pii.revealed' AND case_id=$1",
      [c.id],
    )
  ).rows;
  assert.deepEqual(stored, [{ reason }]);

  // Extending a reveal is refused by the database, even for the migration identity.
  await assert.rejects(
    db.pool.query(
      "UPDATE pii_reveals SET expires_at=expires_at+interval '1 hour' WHERE case_id=$1",
      [c.id],
    ),
    /cannot be extended/,
  );
  // Expiry re-masks: the API checks the reveal on every read.
  await db.pool.query(
    "UPDATE pii_reveals SET expires_at=now()-interval '1 second' WHERE case_id=$1",
    [c.id],
  );
  const after = (await get(a, `/admin/cases/${c.id}`).expect(200)).body as AdminCase;
  assert.equal(after.revealedUntil, null);
  assert.equal(after.travellers[0].name, 'S*** C*** T***');
  assert.ok(!JSON.stringify(after).includes(traveller.documentNumber));

  // Hiding early ends the reveal at once and is audited.
  await send(a, 'post', `/admin/cases/${c.id}/reveals`, { reason }).expect(201);
  const hidden = (await send(a, 'post', `/admin/cases/${c.id}/reveals/end`).expect(201))
    .body as AdminCase;
  assert.equal(hidden.revealedUntil, null);
  assert.equal(hidden.travellers[0].name, 'S*** C*** T***');
  const actions = (
    await db.pool.query(
      'SELECT action FROM admin_audit_events WHERE case_id=$1 ORDER BY created_at',
      [c.id],
    )
  ).rows.map((r) => r.action);
  assert.deepEqual(actions, ['pii.revealed', 'pii.revealed', 'pii.reveal_ended']);

  // A delegated issue (migration 068, UX test N3) reads as eTravel with its trigger, not as
  // the person whose session wrote the row. Inserted directly: the console only reads.
  const someone = (
    await db.pool.query('SELECT actor_id,tenant_id FROM audit_events WHERE case_id=$1 LIMIT 1', [
      c.id,
    ])
  ).rows[0];
  await db.pool.query(
    "INSERT INTO audit_events(id,tenant_id,case_id,actor_id,action) VALUES($1,$2,$3,$4,'bind.delegated_demo.simulated_confirmed')",
    [randomUUID(), someone.tenant_id, c.id, someone.actor_id],
  );
  // The case's own trail is readable by admin and staff, not finance.
  const caseTrail = (await get(a, `/admin/cases/${c.id}/audit`).expect(200)).body as AuditPage;
  assert.ok(caseTrail.items.some((e) => e.action.startsWith('snapshot')));
  const issue = caseTrail.items.find((e) => e.action === 'bind.delegated_demo.simulated_confirmed');
  assert.equal(issue?.actor, 'eTravel · delegated issue');
  assert.equal(issue?.systemTrigger, c.kind === 'group' ? 'teletour_approval' : 'payment');
  assert.ok(caseTrail.items.filter((e) => e !== issue).every((e) => !e.systemTrigger));
  await get(s, `/admin/cases/${c.id}/audit?group=submission`).expect(200);
  await get(f, `/admin/cases/${c.id}/audit`).expect(403);
  await get(a, `/admin/cases/${c.id}/audit?group=bogus`).expect(400);
  // The traveller's own view of the case is unchanged by console activity.
  await get(mali, `/cases/${c.id}`).expect(200);
});

test('ADR-033: admins invite, change and revoke roles; admin needs a second admin', async () => {
  await flagOn(operations);
  const a = await actor(admin),
    b = await actor(secondAdmin);
  const listed = (await get(a, '/admin/users').expect(200)).body as AdminUsers;
  const names = listed.members.map((m) => m.name);
  for (const seeded of [
    'Anousone · eTravel admin',
    'Souk · eTravel staff',
    'Vanh · eTravel finance',
  ])
    assert.ok(names.includes(seeded));
  assert.ok(listed.members.every((m) => Array.isArray(m.jurisdictions)));
  // Only members of the operations tenant are listed.
  assert.ok(!names.includes('Mali · traveller'));

  const name = `Synthetic Invitee ${randomUUID().slice(0, 6)}`;
  const { userId } = (await send(a, 'post', '/admin/users', { name, role: 'staff' }).expect(201))
    .body as { userId: string };
  // An admin role is never granted directly, and unknown roles are refused.
  await send(a, 'post', '/admin/users', { name: 'Direct Admin', role: 'admin' }).expect(400);
  await send(a, 'put', `/admin/users/${userId}/role`, { role: 'admin' }).expect(400);
  await send(a, 'put', `/admin/users/${userId}/role`, { role: 'customer' }).expect(400);
  await send(a, 'put', `/admin/users/${userId}/role`, { role: 'finance' }).expect(200);
  let member = ((await get(a, '/admin/users').expect(200)).body as AdminUsers).members.find(
    (m) => m.userId === userId,
  )!;
  assert.deepEqual(
    { role: member.role, active: member.active, invited: member.invited },
    { role: 'finance', active: true, invited: true },
  );
  // Nobody changes their own access.
  const self = await send(a, 'post', `/admin/users/${a.userId}/revoke`).expect(403);
  assert.equal(self.body.error.code, 'SELF_CHANGE');
  await send(a, 'put', `/admin/users/${a.userId}/role`, { role: 'staff' }).expect(403);

  // Four-eyes: the requester cannot approve; a second admin can.
  const reason = 'Cover the operations desk (synthetic test)';
  await send(a, 'post', `/admin/users/${userId}/admin-requests`, { reason: 'short' }).expect(400);
  const { id: requestId } = (
    await send(a, 'post', `/admin/users/${userId}/admin-requests`, { reason }).expect(201)
  ).body as { id: string };
  await send(a, 'post', `/admin/users/${userId}/admin-requests`, { reason }).expect(409);
  // ADR-094: every other active admin is told a request waits; the requester is not.
  const waiting = (
    await db.pool.query(
      "SELECT user_id FROM notifications WHERE kind='approval.admin.pending' AND source_id=$1",
      [requestId],
    )
  ).rows.map((r) => r.user_id);
  assert.ok(waiting.includes(b.userId));
  assert.ok(!waiting.includes(a.userId));
  const own = await send(a, 'post', `/admin/admin-requests/${requestId}/decision`, {
    approve: true,
  }).expect(403);
  assert.equal(own.body.error.code, 'FOUR_EYES_REQUIRED');
  // Staff cannot decide at all.
  await send(await actor(staff), 'post', `/admin/admin-requests/${requestId}/decision`, {
    approve: true,
  }).expect(403);
  await send(b, 'post', `/admin/admin-requests/${requestId}/decision`, { approve: true }).expect(
    201,
  );
  await send(b, 'post', `/admin/admin-requests/${requestId}/decision`, { approve: true }).expect(
    409,
  );
  const users = (await get(b, '/admin/users').expect(200)).body as AdminUsers;
  member = users.members.find((m) => m.userId === userId)!;
  assert.equal(member.role, 'admin');
  const decided = users.requests.find((r) => r.id === requestId)!;
  assert.equal(decided.status, 'APPROVED');
  assert.equal(decided.decidedByName, 'Chanthala · second eTravel admin');

  // ADR-091: an admin is never demoted or revoked by one admin alone.
  for (const refused of [
    await send(a, 'put', `/admin/users/${userId}/role`, { role: 'staff' }).expect(409),
    await send(a, 'post', `/admin/users/${userId}/revoke`).expect(409),
  ])
    assert.equal(refused.body.error.code, 'FOUR_EYES_REQUIRED');
  await send(a, 'post', `/admin/users/${userId}/admin-requests`, {
    reason,
    removeTo: 'customer',
  }).expect(400);
  const { id: removalId } = (
    await send(a, 'post', `/admin/users/${userId}/admin-requests`, {
      reason: 'Hand the desk back (synthetic test)',
      removeTo: 'staff',
    }).expect(201)
  ).body as { id: string };
  await send(b, 'post', `/admin/users/${userId}/admin-requests`, {
    reason: 'A second request while one waits',
    removeTo: 'revoked',
  }).expect(409);
  assert.equal(
    (
      await send(a, 'post', `/admin/admin-requests/${removalId}/decision`, {
        approve: true,
      }).expect(403)
    ).body.error.code,
    'FOUR_EYES_REQUIRED',
  );
  const pendingRemoval = (
    (await get(b, '/admin/users').expect(200)).body as AdminUsers
  ).requests.find((r) => r.id === removalId)!;
  assert.deepEqual(
    { action: pendingRemoval.action, removeTo: pendingRemoval.removeTo },
    { action: 'REMOVE', removeTo: 'staff' },
  );
  await send(b, 'post', `/admin/admin-requests/${removalId}/decision`, { approve: true }).expect(
    201,
  );
  // Demoted to staff by the approval; staff is then revoked by one admin as before.
  await send(a, 'post', `/admin/users/${userId}/revoke`).expect(201);
  member = ((await get(a, '/admin/users').expect(200)).body as AdminUsers).members.find(
    (m) => m.userId === userId,
  )!;
  assert.equal(member.active, false);
  await send(a, 'put', `/admin/users/${userId}/role`, { role: 'finance' }).expect(409);
  const trail = (
    await db.pool.query(
      'SELECT action,actor_id FROM admin_audit_events WHERE target_user_id=$1 ORDER BY created_at,action',
      [userId],
    )
  ).rows;
  assert.deepEqual(
    trail.map((r) => r.action),
    [
      'member.invited',
      'member.role_finance',
      'role.admin_requested',
      'role.admin_approved',
      'role.admin_removal_requested',
      'role.admin_removal_approved',
      'member.revoked',
    ],
  );
  assert.equal(trail[5].actor_id, b.userId);
  assert.equal(trail[3].actor_id, b.userId);
  const feed = (await get(a, '/admin/audit?limit=100').expect(200)).body as AuditPage;
  assert.ok(feed.items.some((e) => e.action === 'member.invited' && e.subject === name));
});

test('ADR-033: the database itself enforces four-eyes, tenant and self-change rules', async () => {
  await flagOn(operations);
  const a = await actor(admin);
  const { userId } = (
    await send(a, 'post', '/admin/users', { name: 'Synthetic DB Check', role: 'staff' }).expect(201)
  ).body as { userId: string };
  const asAdmin = <T>(fn: Parameters<Database['tx']>[1]) =>
    db.tx({ userId: user(admin), tenantId: operations }, fn) as Promise<T>;
  // The runtime role still cannot write memberships directly (tests/signin.test.ts).
  for (const sql of [
    `UPDATE memberships SET role='admin' WHERE user_id='${userId}'`,
    `INSERT INTO memberships(user_id,tenant_id,role) VALUES('${userId}','${user(102)}','staff')`,
  ])
    await assert.rejects(
      asAdmin(async (client) => client.query(sql)),
      /permission denied/,
      sql,
    );
  // The write function refuses promotion without a second admin's approval, the actor's own
  // row, and roles outside operations; another tenant's member is simply not found.
  const call = (target: string, role: string, active = true) =>
    asAdmin(async (client) =>
      client.query('SELECT operations_set_member($1,$2,$3) AS done', [target, role, active]),
    );
  await assert.rejects(call(userId, 'admin'), /approved by a second admin/);
  await assert.rejects(call(user(admin), 'staff'), /own membership/);
  // ADR-091: another admin is not demoted or revoked without an approved removal.
  await assert.rejects(call(user(secondAdmin), 'staff'), /Removing an admin/);
  await assert.rejects(call(user(secondAdmin), 'admin', false), /Removing an admin/);
  await assert.rejects(call(userId, 'customer'), /admin, staff or finance/);
  const elsewhere = (await call(user(2), 'staff', false)) as unknown as {
    rows: { done: boolean }[];
  };
  assert.equal(elsewhere.rows[0].done, false);
  assert.equal(
    (await db.pool.query('SELECT active FROM memberships WHERE user_id=$1', [user(2)])).rows[0]
      .active,
    true,
  );
  await assert.rejects(
    asAdmin(async (client) =>
      client.query("SELECT operations_invite_member($1,'admin')", [userId]),
    ),
    /admin needs a second admin/,
  );
  // A self-approved request cannot exist.
  await assert.rejects(
    asAdmin(async (client) => {
      const id = randomUUID();
      await client.query(
        "INSERT INTO admin_role_requests(id,tenant_id,target_user_id,requested_by,reason,status) VALUES($1,$2,$3,$4,'Self approval attempt','PENDING')",
        [id, operations, userId, user(admin)],
      );
      await client.query(
        "UPDATE admin_role_requests SET status='APPROVED',decided_by=$2 WHERE id=$1",
        [id, user(admin)],
      );
    }),
    /check constraint/,
  );
  // Staff cannot call the write functions at all.
  await assert.rejects(
    db.tx({ userId: user(staff), tenantId: operations }, async (client) =>
      client.query("SELECT operations_set_member($1,'finance',true)", [userId]),
    ),
    /Only an operations admin/,
  );
  // Audit rows are append-only.
  await assert.rejects(
    db.pool.query("UPDATE admin_audit_events SET action='member.edited' WHERE target_user_id=$1", [
      userId,
    ]),
    /Immutable record/,
  );
});

test('ADR-091: an admin steps down only through an approved removal; the last admin stays', async () => {
  // A separate operations tenant with exactly two admins, so seeded admins stay untouched.
  const tenant = randomUUID(),
    p = randomUUID(),
    q = randomUUID();
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic two-admin operations','operations')",
    [tenant],
  );
  for (const [id, label] of [
    [p, 'Synthetic admin P'],
    [q, 'Synthetic admin Q'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3)",
      [id, id, label],
    );
    await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'admin')", [
      id,
      tenant,
    ]);
  }
  await flagOn(tenant);
  const ap = await actor(p),
    aq = await actor(q);
  // P alone cannot remove Q, at the API or through the write function.
  await send(ap, 'post', `/admin/users/${q}/revoke`).expect(409);
  await send(ap, 'put', `/admin/users/${q}/role`, { role: 'finance' }).expect(409);
  await assert.rejects(
    db.tx({ userId: p, tenantId: tenant }, async (client) =>
      client.query("SELECT operations_set_member($1,'admin',false)", [q]),
    ),
    /Removing an admin/,
  );
  // P asks to revoke Q; Q asks to demote P. Each waits for someone other than its requester.
  const { id: removeQ } = (
    await send(ap, 'post', `/admin/users/${q}/admin-requests`, {
      reason: 'Q leaves the operations desk',
      removeTo: 'revoked',
    }).expect(201)
  ).body as { id: string };
  const { id: removeP } = (
    await send(aq, 'post', `/admin/users/${p}/admin-requests`, {
      reason: 'P moves to the finance desk',
      removeTo: 'finance',
    }).expect(201)
  ).body as { id: string };
  // Q agrees to step down: P asked, so the target deciding is the second pair of eyes.
  await send(aq, 'post', `/admin/admin-requests/${removeQ}/decision`, { approve: true }).expect(
    201,
  );
  const after = (
    await db.pool.query('SELECT user_id,role,active FROM memberships WHERE tenant_id=$1', [tenant])
  ).rows;
  assert.deepEqual(Object.fromEntries(after.map((r) => [r.user_id, [r.role, r.active]])), {
    [p]: ['admin', true],
    [q]: ['admin', false],
  });
  // P is now the last active admin: agreeing to Q's request to demote P is refused.
  const last = await send(ap, 'post', `/admin/admin-requests/${removeP}/decision`, {
    approve: true,
  }).expect(409);
  assert.equal(last.body.error.code, 'LAST_ADMIN');
  assert.equal(
    (await db.pool.query('SELECT status FROM admin_role_requests WHERE id=$1', [removeP])).rows[0]
      .status,
    'PENDING',
  );
  await send(ap, 'post', `/admin/admin-requests/${removeP}/decision`, { approve: false }).expect(
    201,
  );
  const trail = (
    await db.pool.query(
      'SELECT action FROM admin_audit_events WHERE tenant_id=$1 ORDER BY created_at,action',
      [tenant],
    )
  ).rows.map((r) => r.action);
  assert.deepEqual(trail, [
    'role.admin_removal_requested',
    'role.admin_removal_requested',
    'role.admin_removal_approved',
    'role.admin_removal_rejected',
  ]);
});

test('ADR-033: a second operations tenant cannot see or change this one', async () => {
  await flagOn(operations);
  const other = randomUUID(),
    otherAdmin = randomUUID();
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic second operations','operations')",
    [other],
  );
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic other ops admin')",
    [otherAdmin, otherAdmin],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'admin')", [
    otherAdmin,
    other,
  ]);
  await flagOn(other);
  const a = await actor(admin);
  const z = await actor(otherAdmin);
  const { userId } = (
    await send(a, 'post', '/admin/users', { name: 'Synthetic Cross Check', role: 'staff' }).expect(
      201,
    )
  ).body as { userId: string };
  const { id: requestId } = (
    await send(a, 'post', `/admin/users/${userId}/admin-requests`, {
      reason: 'Cross-tenant negative check',
    }).expect(201)
  ).body as { id: string };
  const theirs = (await get(z, '/admin/users').expect(200)).body as AdminUsers;
  assert.deepEqual(
    theirs.members.map((m) => m.name),
    ['Synthetic other ops admin'],
  );
  assert.deepEqual(theirs.requests, []);
  await send(z, 'post', `/admin/users/${userId}/revoke`).expect(404);
  await send(z, 'put', `/admin/users/${userId}/role`, { role: 'finance' }).expect(404);
  await send(z, 'post', `/admin/users/${userId}/admin-requests`, {
    reason: 'Cross-tenant negative check',
  }).expect(404);
  await send(z, 'post', `/admin/admin-requests/${requestId}/decision`, { approve: true }).expect(
    404,
  );
  const feed = (await get(z, '/admin/audit').expect(200)).body as AuditPage;
  assert.ok(!feed.items.some((e) => e.subject === 'Synthetic Cross Check'));
  // A tenant header naming the other tenant is refused: no membership there.
  await a.agent.get('/api/v1/admin/users').set('X-Tenant-ID', other).expect(403);
  await send(await actor(secondAdmin), 'post', `/admin/admin-requests/${requestId}/decision`, {
    approve: false,
  }).expect(201);
});

test('ADR-047: integration modes are read-only, console roles and operations tenant only', async () => {
  const path = '/admin/integrations';
  await request(app.getHttpServer())
    .get('/api/v1' + path)
    .expect(401);
  await flagOn(operations);
  for (const tenant of otherTenants) await flagOn(tenant);
  for (const n of [admin, staff, finance]) {
    const body = (await get(await actor(n), path).expect(200)).body as {
      items: IntegrationState[];
      anyLive: boolean;
    };
    assert.equal(body.anyLive, false);
    assert.deepEqual(
      body.items.map((item) => item.name),
      integrationNames,
    );
    assert.ok(body.items.every((item) => item.mode !== 'live'));
    // Live adapters exist only for the notification and one-time-code channels (ADR-098).
    assert.deepEqual(
      body.items.filter((item) => item.liveAdapter).map((item) => item.name),
      ['otp.sms', 'otp.email', 'notify.email', 'notify.sms', 'notify.push'],
    );
    assert.ok(body.items.every((item) => ['present', 'absent'].includes(item.contractReference)));
    assert.ok(!JSON.stringify(body).includes('CONTRACT_REF'));
  }
  // Read-only: no write route exists.
  await send(await actor(admin), 'post', path, { name: 'payment.collect', mode: 'live' }).expect(
    404,
  );
  // customer, submitter, preparer, tourism, security, insurer, province officer, border
  for (const n of [1, 2, 7, 3, 4, 8, 13, 14]) {
    const refused = await get(await actor(n), path).expect(403);
    assert.equal(refused.body.error.code, 'ROLE_DENIED', `role ${n}`);
  }
  // An admin role in a non-operations tenant is refused.
  const outsider = randomUUID(),
    org = randomUUID();
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic integrations outsider')",
    [outsider, outsider],
  );
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic integrations operator','operator')",
    [org],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'admin')", [
    outsider,
    org,
  ]);
  await flagOn(org);
  const refused = await get(await actor(outsider), path).expect(403);
  assert.equal(refused.body.error.code, 'OPERATIONS_ONLY');
  // An operations admin naming that tenant without a membership there is refused too.
  await (
    await actor(admin)
  ).agent
    .get('/api/v1' + path)
    .set('X-Tenant-ID', org)
    .expect(403);
});
