import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import type { SosCaseDetail, SosMyCase, SosQueue } from '../shared/sos.js';

// SOS desk console (ADR-043, migration 037): drills only, behind `sos.desk`; desk access for
// eTravel operations admin and staff only; travellers read the status of their own case
// only; the live alert path stays refused while `sos.live_alert` is off. Negatives run at the
// API and at the runtime database role.

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const operations = '00000000-0000-4000-8000-000000002900';
const admin = 2901,
  staff = 2902,
  finance = 2904,
  traveller = 1,
  otherTraveller = 6;
const responder = '00000000-0000-4000-8000-000000003701';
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
});
after(async () => {
  if (ruleIds.length)
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [ruleIds]);
  await app?.close();
});
async function flagOn(tenantId: string, flag = 'sos.desk') {
  const id = randomUUID();
  ruleIds.push(id);
  await db.pool.query(
    'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING',
    [id, flag, tenantId],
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
const post = (a: Actor, path: string, body: unknown = {}) =>
  a.agent
    .post('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);
const get = (a: Actor, path: string) => a.agent.get('/api/v1' + path);

/** A submitted synthetic case of `a`; returns its reference. */
async function caseOf(a: Actor) {
  const c = (
    await post(a, '/cases', {
      kind: 'individual',
      destination: 'Vang Vieng',
      startDate: '2027-02-01',
      endDate: '2027-02-03',
      travellers: [
        {
          name: 'Synthetic Desk Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-' + randomUUID().slice(0, 8).toUpperCase(),
        },
      ],
      itinerary: [],
    }).expect(201)
  ).body;
  return c.reference as string;
}
async function drill(a: Actor, extra: Record<string, unknown> = {}) {
  return (
    await post(a, '/sos/desk/drills', {
      category: 'medical',
      priority: 'high',
      area: 'vang_vieng',
      ...extra,
    }).expect(201)
  ).body as SosCaseDetail;
}

test('ADR-043: both SOS flags ship dark; desk and traveller routes answer 404 while off', async () => {
  const a = await actor(admin);
  assert.equal(a.flags['sos.desk'], false);
  assert.equal(a.flags['sos.live_alert'], false);
  await get(a, '/sos/desk/cases').expect(404);
  await post(a, '/sos/desk/drills', {
    category: 'other',
    priority: 'normal',
    area: 'pakse',
  }).expect(404);
  const t = await actor(traveller);
  assert.equal(t.flags['sos.live_alert'], false);
  await get(t, '/sos/my-cases').expect(404);
});

test('ADR-043: the live alert path is refused while sos.live_alert is off', async () => {
  await flagOn(user(101)); // the desk flag on for the traveller does not open live alerts
  const t = await actor(traveller);
  const refused = await post(t, '/sos/alerts', { area: 'vientiane' }).expect(403);
  assert.equal(refused.body.error.code, 'LIVE_ALERT_OFF');
  assert.match(refused.body.error.message, /no staffed 24\/7 desk/);
  // Desk staff cannot raise one either, and the database holds no live case at all.
  await flagOn(operations);
  await post(await actor(staff), '/sos/alerts', {}).expect(403);
  const live = await db.pool.query('SELECT count(*)::int AS n FROM sos_desk_cases WHERE NOT drill');
  assert.equal(live.rows[0].n, 0);
  await assert.rejects(
    db.pool.query(
      "INSERT INTO sos_desk_cases(id,tenant_id,reference,drill,category,priority,opened_by) VALUES($1,$2,'SOS-00000001',false,'other','normal',$3)",
      [randomUUID(), operations, user(staff)],
    ),
    /check/i,
  );
});

test('ADR-043: drill lifecycle with log, responder, escalation and resolution', async () => {
  await flagOn(operations);
  const s = await actor(staff);
  const opened = await drill(s);
  assert.match(opened.reference, /^DRILL-[0-9A-F]{8}$/);
  assert.equal(opened.drill, true);
  assert.equal(opened.status, 'open');
  assert.deepEqual(opened.location, {
    latitude: 18.92,
    longitude: 102.45,
    coarse: true,
    synthetic: true,
  });
  assert.ok(opened.responders.some((r) => r.id === responder));
  const queue = (await get(s, '/sos/desk/cases?status=open').expect(200)).body as SosQueue;
  assert.equal(queue.liveAlerts, false);
  assert.ok(queue.items.some((i) => i.id === opened.id));
  assert.ok(
    !(await get(s, '/sos/desk/cases?priority=critical').expect(200)).body.items.some(
      (i: { id: string }) => i.id === opened.id,
    ),
  );
  const id = opened.id;
  let c = (await post(s, `/sos/desk/cases/${id}/acknowledge`).expect(201)).body as SosCaseDetail;
  assert.equal(c.status, 'acknowledged');
  assert.ok(c.acknowledgedAt);
  c = (
    await post(s, `/sos/desk/cases/${id}/notes`, {
      note: 'Drill: caller reports a sprained ankle',
    }).expect(201)
  ).body;
  assert.equal(c.log[0].kind, 'note');
  assert.equal(c.log[0].note, 'Drill: caller reports a sprained ankle');
  // Identity-shaped note text is refused.
  await post(s, `/sos/desk/cases/${id}/notes`, {
    note: 'Passport AB1234567 born 1990-01-01',
  }).expect(422);
  c = (await post(s, `/sos/desk/cases/${id}/assignments`, { responderId: responder }).expect(201))
    .body;
  assert.equal(c.status, 'responder_assigned');
  assert.equal(c.responder?.id, responder);
  await post(s, `/sos/desk/cases/${id}/escalate`, { reason: 'short' }).expect(400);
  c = (
    await post(s, `/sos/desk/cases/${id}/escalate`, {
      reason: 'Drill: responder cannot reach the area tonight',
    }).expect(201)
  ).body;
  assert.equal(c.status, 'escalated');
  c = (await post(s, `/sos/desk/cases/${id}/resolve`, { note: 'Drill closed' }).expect(201)).body;
  assert.equal(c.status, 'resolved');
  // ADR-094: a drill tells no traveller (only a live case with a trip would).
  assert.equal(
    (await db.pool.query('SELECT count(*)::int AS n FROM notifications WHERE source_id=$1', [id]))
      .rows[0].n,
    0,
  );
  assert.deepEqual(c.log.map((e) => e.kind).reverse(), [
    'opened',
    'acknowledged',
    'note',
    'responder_assigned',
    'escalated',
    'resolved',
  ]);
  // Notes are sealed at rest, and the audit trail holds the action and reference only.
  const raw = await db.pool.query('SELECT note_cipher FROM sos_case_log WHERE sos_case_id=$1', [
    id,
  ]);
  assert.ok(raw.rows.every((r) => !String(r.note_cipher ?? '').includes('ankle')));
  const trail = await db.pool.query(
    'SELECT action,reason,case_reference FROM admin_audit_events WHERE case_reference=$1 ORDER BY created_at',
    [c.reference],
  );
  assert.deepEqual(
    trail.rows.map((r) => r.action),
    [
      'sos.drill_opened',
      'sos.acknowledged',
      'sos.note_added',
      'sos.responder_assigned',
      'sos.escalated',
      'sos.resolved',
    ],
  );
  assert.ok(trail.rows.every((r) => r.reason === null));
  // Resolved is closed.
  await post(s, `/sos/desk/cases/${id}/notes`, { note: 'late' }).expect(409);
  await post(s, `/sos/desk/cases/${id}/acknowledge`).expect(409);
  assert.ok(
    !(await get(s, '/sos/desk/cases').expect(200)).body.items.some(
      (i: { id: string }) => i.id === id,
    ),
  );
});

test('ADR-043: invalid state transitions are refused by the API and the database', async () => {
  await flagOn(operations);
  const a = await actor(admin);
  const c = await drill(a, { priority: 'critical', category: 'accident', area: 'pakse' });
  for (const path of ['resolve', 'escalate', 'assignments']) {
    const body =
      path === 'escalate'
        ? { reason: 'Drill escalation reason' }
        : path === 'assignments'
          ? { responderId: responder }
          : {};
    const refused = await post(a, `/sos/desk/cases/${c.id}/${path}`, body).expect(409);
    assert.equal(refused.body.error.code, 'INVALID_TRANSITION', path);
  }
  await post(a, `/sos/desk/cases/${c.id}/acknowledge`).expect(201);
  await post(a, `/sos/desk/cases/${c.id}/acknowledge`).expect(409);
  // The runtime role cannot skip the machine or rewrite case facts either.
  const asAdmin = <T>(fn: (client: import('pg').PoolClient) => Promise<T>) =>
    db.tx({ userId: user(admin), tenantId: operations }, fn);
  await assert.rejects(
    asAdmin((cl) => cl.query("UPDATE sos_desk_cases SET status='open' WHERE id=$1", [c.id])),
    /Invalid SOS status transition/,
  );
  await assert.rejects(
    asAdmin((cl) =>
      cl.query("UPDATE sos_desk_cases SET status='responder_assigned' WHERE id=$1", [c.id]),
    ),
    /Assign a responder first/,
  );
  await assert.rejects(
    asAdmin((cl) => cl.query('UPDATE sos_desk_cases SET location_lat=1 WHERE id=$1', [c.id])),
    /permission denied/,
  );
  await assert.rejects(
    asAdmin((cl) => cl.query('DELETE FROM sos_case_log WHERE sos_case_id=$1', [c.id])),
    /permission denied/,
  );
  await assert.rejects(
    asAdmin((cl) =>
      cl.query(
        "INSERT INTO sos_desk_cases(id,tenant_id,reference,drill,category,priority,opened_by) VALUES($1,$2,'DRILL-0000000A',true,'other','normal',$3)",
        [randomUUID(), operations, user(admin)],
      ),
    ),
    /permission denied/,
  );
  await post(a, '/sos/desk/drills', { category: 'other', priority: 'normal', area: 'mars' }).expect(
    400,
  );
  const missing = await post(a, '/sos/desk/drills', {
    category: 'other',
    priority: 'normal',
    area: 'pakse',
    caseReference: 'ETI-NO-SUCH',
  }).expect(404);
  assert.equal(missing.body.error.code, 'CASE_NOT_FOUND');
});

test('ADR-043: agency, insurer, hospital, border, finance and customer roles cannot read the desk', async () => {
  await flagOn(operations);
  const s = await actor(staff);
  const c = await drill(s);
  await request(app.getHttpServer()).get('/api/v1/sos/desk/cases').expect(401);
  // customer, submitter, preparer, tourism, security, insurer, province officer, border, hospital
  for (const n of [traveller, 2, 7, 3, 4, 8, 13, 14, 3201]) {
    const a = await actor(n);
    await flagOn(a.tenant);
    const refused = await get(a, '/sos/desk/cases').expect(403);
    assert.equal(refused.body.error.code, 'ROLE_DENIED', String(n));
    await get(a, `/sos/desk/cases/${c.id}`).expect(403);
    await post(a, `/sos/desk/cases/${c.id}/acknowledge`).expect(403);
    await post(a, '/sos/desk/drills', {
      category: 'other',
      priority: 'normal',
      area: 'pakse',
    }).expect(403);
    const seen = await db.tx({ userId: a.userId, tenantId: a.tenant }, async (cl) => ({
      cases: (await cl.query('SELECT * FROM sos_desk_cases')).rowCount,
      log: (await cl.query('SELECT * FROM sos_case_log')).rowCount,
      assignments: (await cl.query('SELECT * FROM sos_assignments')).rowCount,
      responders: (await cl.query('SELECT * FROM sos_responders')).rowCount,
    }));
    assert.deepEqual(seen, { cases: 0, log: 0, assignments: 0, responders: 0 }, String(n));
    await assert.rejects(
      db.tx({ userId: a.userId, tenantId: a.tenant }, (cl) =>
        cl.query("SELECT sos_open_drill($1,'DRILL-0000000B',NULL,'other','normal','pakse',1,1)", [
          randomUUID(),
        ]),
      ),
      /Only SOS desk staff/,
    );
  }
  // Finance is operations staff but not desk staff.
  const f = await actor(finance);
  await get(f, '/sos/desk/cases').expect(403);
  const seen = await db.tx(
    { userId: f.userId, tenantId: operations },
    async (cl) => (await cl.query('SELECT * FROM sos_desk_cases')).rowCount,
  );
  assert.equal(seen, 0);
});

test('ADR-043: a second operations tenant cannot see or move this desk', async () => {
  await flagOn(operations);
  const c = await drill(await actor(staff));
  const id = randomUUID(),
    org = randomUUID();
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic second SOS operations','operations')",
    [org],
  );
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic second desk staff')",
    [id, id],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'staff')", [
    id,
    org,
  ]);
  await flagOn(org);
  const other = await actor(id);
  const queue = (await get(other, '/sos/desk/cases?status=all').expect(200)).body as SosQueue;
  assert.equal(queue.items.length, 0);
  await get(other, `/sos/desk/cases/${c.id}`).expect(404);
  await post(other, `/sos/desk/cases/${c.id}/acknowledge`).expect(404);
  // This desk's responders are not assignable from the other tenant's drill.
  const own = await drill(other);
  assert.equal(own.responders.length, 0);
  await post(other, `/sos/desk/cases/${own.id}/acknowledge`).expect(201);
  await post(other, `/sos/desk/cases/${own.id}/assignments`, { responderId: responder }).expect(
    404,
  );
  const moved = await db.tx({ userId: id, tenantId: org }, (cl) =>
    cl.query("UPDATE sos_desk_cases SET status='acknowledged' WHERE id=$1", [c.id]),
  );
  assert.equal(moved.rowCount, 0);
});

test('ADR-043: a traveller reads only the status of their own drill case', async () => {
  await flagOn(operations);
  const t = await actor(traveller);
  const o = await actor(otherTraveller);
  await flagOn(t.tenant);
  await flagOn(o.tenant);
  const reference = await caseOf(t);
  const s = await actor(staff);
  const linked = await drill(s, { caseReference: reference });
  assert.equal(linked.caseReference, reference);
  assert.equal(linked.travellerLinked, true);
  await post(s, `/sos/desk/cases/${linked.id}/acknowledge`).expect(201);
  const mine = (await get(t, '/sos/my-cases').expect(200)).body.items as SosMyCase[];
  const item = mine.find((m) => m.reference === linked.reference);
  assert.ok(item);
  assert.equal(item.drill, true);
  assert.equal(item.status, 'acknowledged');
  // Status only: no location, notes, responder, desk staff or case ids.
  assert.deepEqual(Object.keys(item).sort(), [
    'drill',
    'openedAt',
    'reference',
    'status',
    'updatedAt',
  ]);
  // Another traveller sees none of it.
  const theirs = (await get(o, '/sos/my-cases').expect(200)).body.items as SosMyCase[];
  assert.ok(!theirs.some((m) => m.reference === linked.reference));
  await get(o, `/sos/desk/cases/${linked.id}`).expect(403);
  // Only travellers use the status route.
  await get(s, '/sos/my-cases').expect(403);
});
