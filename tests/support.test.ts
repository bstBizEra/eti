import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import type { Application, CaseDetail } from '../shared/contracts.js';
import type { RefundItem } from '../shared/refunds.js';
import {
  canMoveTicket,
  canReopen,
  supportSla,
  ticketSla,
  ticketStatuses,
  ticketTransitions,
  type DeskQueue,
  type DeskTicketDetail,
  type InsurerComplaint,
  type LinkOption,
  type TicketDetail,
  type TicketSummary,
} from '../shared/support.js';

// Disputes and support (ADR-045, migration 039). Travellers, agencies and their users are made
// per run (never memberships on seeded users); insurers, operations staff and officers are the
// seeded synthetic accounts, used read-only. Negatives run at the API and the runtime role.
let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const flag = 'support.desk';
const seeded = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const operations = seeded(2900);
const insurerTenantA = seeded(201);
const ids = {
  traveller: randomUUID(),
  otherTraveller: randomUUID(),
  darkTraveller: randomUUID(),
  agency: randomUUID(),
  otherAgency: randomUUID(),
  customer: randomUUID(),
  customer2: randomUUID(),
  customer3: randomUUID(),
  otherCustomer: randomUUID(),
  darkCustomer: randomUUID(),
  submitter: randomUUID(),
  preparer: randomUUID(),
  otherSubmitter: randomUUID(),
};
const ruleIds: string[] = [];
type Actor = {
  agent: ReturnType<typeof request.agent>;
  csrf: string;
  tenant: string;
  userId: string;
};
let customer2: Actor, customer3: Actor;
let customer: Actor, otherCustomer: Actor, darkCustomer: Actor, submitter: Actor, preparer: Actor;
let otherSubmitter: Actor, insurerA: Actor, insurerB: Actor, staff: Actor, admin: Actor;
let finance: Actor, tourism: Actor, hospital: Actor, border: Actor, province: Actor;

async function signIn(userId: string): Promise<Actor> {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId, userId: body.userId };
}
const call = (a: Actor, method: 'get' | 'post', path: string, body?: unknown) => {
  const r = a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .set('X-Tenant-ID', a.tenant);
  return body === undefined ? r : r.send(body as object);
};
async function flagOn(key: string, tenant: string) {
  const id = randomUUID();
  const row = (
    await db.pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING RETURNING id',
      [id, key, tenant],
    )
  ).rows[0];
  if (row) ruleIds.push(row.id);
}
const runtime = <T>(a: Actor, run: Parameters<Database['tx']>[1]) =>
  db.tx({ userId: a.userId, tenantId: a.tenant }, run) as Promise<T>;

const start = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const person = (n: number) => ({
  name: `Specimen Support Traveller ${n}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-SUP-${n}-${randomUUID().slice(0, 6)}`,
});
const individual = (): Application => ({
  kind: 'individual',
  destination: 'Luang Prabang',
  startDate: start,
  endDate: start,
  travellers: [person(1)],
  itinerary: [],
});
async function createCase(a: Actor) {
  return (await call(a, 'post', '/cases', individual()).expect(201)).body as CaseDetail;
}
async function paidCase(a: Actor) {
  const created = await createCase(a);
  await call(a, 'post', `/cases/${created.id}/submit`, {
    expectedVersion: created.version,
    idempotencyKey: randomUUID(),
    attested: true,
  }).expect(201);
  const quote = (
    await call(a, 'post', `/cases/${created.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body.quotes[0];
  await call(a, 'post', `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await call(a, 'post', `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await call(a, 'post', `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(201);
  return created;
}
async function submittedRefund(a: Actor, caseId: string) {
  const draft = (
    await call(a, 'post', `/refunds/cases/${caseId}`, {
      scope: 'trip',
      reason: 'traveller_cancel',
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body as RefundItem;
  return (await call(a, 'post', `/refunds/${draft.id}/submit`).expect(201)).body as RefundItem;
}
const open = (a: Actor, body: Record<string, unknown>) =>
  call(a, 'post', '/support/tickets', {
    category: 'payment',
    message: 'My synthetic payment shows twice in the app.',
    ...body,
  });
const desk = (a: Actor, id: string, action: string, body: unknown = {}) =>
  call(a, 'post', `/support/desk/tickets/${id}/${action}`, body);
const deskView = async (a: Actor, id: string) =>
  (await call(a, 'get', `/support/desk/tickets/${id}`).expect(200)).body as DeskTicketDetail;
const mine = async (a: Actor) =>
  ((await call(a, 'get', '/support/tickets').expect(200)).body as { items: TicketSummary[] }).items;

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
    [ids.traveller, 'Support test traveller', 'individual'],
    [ids.otherTraveller, 'Support test other traveller', 'individual'],
    [ids.darkTraveller, 'Support test dark traveller', 'individual'],
    [ids.agency, 'Support test agency', 'operator'],
    [ids.otherAgency, 'Support test other agency', 'operator'],
  ])
    await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
      id,
      name,
      kind,
    ]);
  for (const [user, tenant, role] of [
    [ids.customer, ids.traveller, 'customer'],
    [ids.customer2, ids.traveller, 'customer'],
    [ids.customer3, ids.traveller, 'customer'],
    [ids.otherCustomer, ids.otherTraveller, 'customer'],
    [ids.darkCustomer, ids.darkTraveller, 'customer'],
    [ids.submitter, ids.agency, 'submitter'],
    [ids.preparer, ids.agency, 'preparer'],
    [ids.otherSubmitter, ids.otherAgency, 'submitter'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Support test user')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
  }
  [
    customer,
    otherCustomer,
    darkCustomer,
    submitter,
    preparer,
    otherSubmitter,
    customer2,
    customer3,
  ] = await Promise.all(
    [
      ids.customer,
      ids.otherCustomer,
      ids.darkCustomer,
      ids.submitter,
      ids.preparer,
      ids.otherSubmitter,
      ids.customer2,
      ids.customer3,
    ].map(signIn),
  );
  [insurerA, insurerB, staff, finance, admin, tourism, hospital, border, province] =
    await Promise.all([8, 9, 2902, 2904, 2901, 3, 3201, 14, 13].map((n) => signIn(seeded(n))));
  // On for everyone except the dark traveller; officers get it too, so their refusal below is
  // the role check (403), not the rollout switch (404).
  for (const a of [
    customer,
    otherCustomer,
    submitter,
    otherSubmitter,
    insurerA,
    insurerB,
    staff,
    tourism,
    hospital,
    border,
    province,
  ])
    await flagOn(flag, a.tenant);
  for (const tenant of [ids.traveller, insurerTenantA, operations])
    await flagOn('refund.cancel', tenant);
  await flagOn('insurer.workspace', insurerTenantA);
});
after(async () => {
  if (db) await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [ruleIds]);
  await app?.close();
});

test('ADR-045: support.desk ships dark; ticket, desk and insurer routes answer 404 while off', async () => {
  const me = (await call(darkCustomer, 'get', '/me').expect(200)).body;
  assert.equal(me.flags[flag], false);
  await call(darkCustomer, 'get', '/support/tickets').expect(404);
  await open(darkCustomer, {}).expect(404);
  await call(darkCustomer, 'get', '/support/linkable').expect(404);
  await call(darkCustomer, 'post', '/support/refund-review', {}).expect(404);
  const def = await db.pool.query(
    "SELECT default_enabled FROM feature_flags WHERE key='support.desk'",
  );
  assert.equal(def.rows[0].default_enabled, false);
});

test('SLA targets: labelled synthetic constants, computed per category on the server clock', () => {
  assert.equal(supportSla.source, 'synthetic_default');
  const created = '2026-12-01T00:00:00.000Z';
  const base = {
    createdAt: created,
    firstResponseHours: 8,
    resolutionHours: 72,
    firstRespondedAt: null,
    resolvedAt: null,
    closedAt: null,
    slaVersion: supportSla.version,
  };
  const at = (h: number) => Date.parse(created) + h * 3_600_000;
  let sla = ticketSla(base, at(2));
  assert.equal(sla.firstResponse.state, 'due');
  assert.equal(sla.firstResponse.remainingMs, 6 * 3_600_000);
  assert.equal(sla.firstResponse.dueAt, '2026-12-01T08:00:00.000Z');
  assert.equal(sla.resolution.dueAt, '2026-12-04T00:00:00.000Z');
  sla = ticketSla(base, at(9));
  assert.equal(sla.firstResponse.state, 'overdue');
  assert.ok(sla.firstResponse.remainingMs < 0);
  sla = ticketSla({ ...base, firstRespondedAt: new Date(at(7)).toISOString() }, at(9));
  assert.equal(sla.firstResponse.state, 'met');
  sla = ticketSla({ ...base, firstRespondedAt: new Date(at(9)).toISOString() }, at(10));
  assert.equal(sla.firstResponse.state, 'breached');
  sla = ticketSla({ ...base, resolvedAt: new Date(at(80)).toISOString() }, at(81));
  assert.equal(sla.resolution.state, 'breached');
  sla = ticketSla({ ...base, closedAt: new Date(at(50)).toISOString() }, at(81));
  assert.equal(sla.resolution.state, 'met');
  // Every category has targets, resolution never before first response.
  for (const t of Object.values(supportSla.targets))
    assert.ok(t.resolutionHours >= t.firstResponseHours);
  // Reopen window.
  const resolved = new Date(at(0)).toISOString();
  assert.equal(canReopen(resolved, at(13 * 24)), true);
  assert.equal(canReopen(resolved, at(15 * 24)), false);
  assert.equal(canReopen(null, at(1)), false);
});

test('status machine: the shared table matches the database guard', async () => {
  assert.deepEqual(
    ticketStatuses.flatMap((from) => ticketTransitions[from].map((to) => `${from}>${to}`)),
    [
      'new>open',
      'new>waiting_on_requester',
      'new>resolved',
      'open>waiting_on_requester',
      'open>resolved',
      'waiting_on_requester>open',
      'waiting_on_requester>resolved',
      'resolved>open',
      'resolved>closed',
    ],
  );
  assert.equal(canMoveTicket('new', 'closed'), false);
  assert.equal(canMoveTicket('closed', 'open'), false);
  const created = (await open(customer, {}).expect(201)).body as TicketDetail;
  // The desk API refuses an invalid move; so does the database for the runtime role.
  const refused = await desk(staff, created.id, 'status', { status: 'closed' }).expect(409);
  assert.equal(refused.body.error.code, 'INVALID_TRANSITION');
  await assert.rejects(
    runtime(staff, (c) =>
      c.query("UPDATE support_tickets SET status='closed' WHERE id=$1", [created.id]),
    ),
    /Invalid support ticket transition/,
  );
  // The requester cannot resolve their own ticket at the database either.
  await assert.rejects(
    runtime(customer, (c) =>
      c.query("UPDATE support_tickets SET status='resolved' WHERE id=$1", [created.id]),
    ),
    /Only the support desk/,
  );
  // Facts are immutable.
  await assert.rejects(
    runtime(staff, (c) =>
      c.query("UPDATE support_tickets SET status='open', category='other' WHERE id=$1", [
        created.id,
      ]),
    ),
    /immutable|permission denied/,
  );
});

test('traveller ticket: thread both ways, SLA timers, internal note hidden, resolve, reopen, close', async () => {
  const own = await createCase(customer);
  const links = (
    (await call(customer, 'get', '/support/linkable').expect(200)).body as { items: LinkOption[] }
  ).items;
  assert.ok(links.some((l) => l.kind === 'case' && l.id === own.id));
  const created = (
    await open(customer, { category: 'policy', link: { kind: 'case', id: own.id } }).expect(201)
  ).body as TicketDetail;
  assert.match(created.reference, /^TKT-[0-9A-F]{8}$/);
  assert.equal(created.status, 'new');
  assert.equal(created.kind, 'support');
  assert.equal(created.routedTo, 'etravel');
  assert.equal(created.link?.reference, own.reference);
  assert.equal(created.messages.length, 1);
  assert.equal(created.messages[0].side, 'requester');
  // Message text is sealed at rest.
  const raw = await db.pool.query('SELECT body_cipher FROM support_messages WHERE ticket_id=$1', [
    created.id,
  ]);
  assert.ok(!raw.rows[0].body_cipher.includes('synthetic payment'));

  // The desk sees it with SLA targets from the labelled constant for `policy`.
  const queue = (await call(staff, 'get', '/support/desk/tickets').expect(200)).body as DeskQueue;
  assert.equal(queue.staffedDesk, false);
  const item = queue.items.find((i) => i.id === created.id)!;
  assert.ok(item, 'desk queue lists the ticket');
  assert.equal(item.sla.source, 'synthetic_default');
  assert.equal(item.sla.firstResponse.state, 'due');
  const expectedDue =
    Date.parse(item.createdAt) + supportSla.targets.policy.firstResponseHours * 3_600_000;
  assert.equal(Date.parse(item.sla.firstResponse.dueAt), expectedDue);

  // Assign to self opens it; an internal note is invisible to the requester.
  let view = (await desk(staff, created.id, 'assign').expect(201)).body as DeskTicketDetail;
  assert.equal(view.status, 'open');
  assert.equal(view.assignedToMe, true);
  view = (
    await desk(staff, created.id, 'notes', {
      note: 'Internal: check the simulator log first.',
    }).expect(201)
  ).body as DeskTicketDetail;
  assert.ok(view.messages.some((m) => m.internal));
  view = (
    await desk(staff, created.id, 'reply', {
      message: 'Thanks, which day did you pay?',
      waitOnRequester: true,
    }).expect(201)
  ).body as DeskTicketDetail;
  assert.equal(view.status, 'waiting_on_requester');
  assert.equal(view.sla.firstResponse.state, 'met');
  // Another desk member sees the assignee but is not it.
  assert.equal((await deskView(admin, created.id)).assignedToMe, false);

  let mineView = (await call(customer, 'get', `/support/tickets/${created.id}`).expect(200))
    .body as TicketDetail;
  assert.equal(mineView.messages.length, 2);
  assert.ok(mineView.messages.every((m) => !m.internal));
  assert.ok(!JSON.stringify(mineView).includes('simulator log'));
  assert.equal(mineView.messages[1].author, null, 'desk staff names are not shown');
  assert.ok(!mineView.events.some((e) => e.kind === 'assigned'));
  // At the database too: the runtime role returns no internal row to the requester.
  const internal = await runtime<{ rows: unknown[] }>(customer, (c) =>
    c.query('SELECT 1 FROM support_messages WHERE ticket_id=$1 AND internal', [created.id]),
  );
  assert.equal(internal.rows.length, 0);

  // Requester reply moves waiting_on_requester back to open.
  mineView = (
    await call(customer, 'post', `/support/tickets/${created.id}/messages`, {
      message: 'I paid on the first day of the trip.',
    }).expect(201)
  ).body as TicketDetail;
  assert.equal(mineView.status, 'open');
  await call(customer, 'post', `/support/tickets/${created.id}/close`).expect(409);
  view = (await desk(staff, created.id, 'status', { status: 'resolved' }).expect(201))
    .body as DeskTicketDetail;
  assert.equal(view.status, 'resolved');
  assert.equal(view.sla.resolution.state, 'met');
  // Resolved: the requester must reopen before writing; reopen works inside the window.
  await call(customer, 'post', `/support/tickets/${created.id}/messages`, {
    message: 'One more question please.',
  }).expect(409);
  mineView = (await call(customer, 'post', `/support/tickets/${created.id}/reopen`).expect(201))
    .body as TicketDetail;
  assert.equal(mineView.status, 'open');
  await desk(staff, created.id, 'status', { status: 'resolved' }).expect(201);
  // Outside the window the database refuses a reopen (resolved 15 days ago, superuser set-up).
  await db.pool.query('ALTER TABLE support_tickets DISABLE TRIGGER support_tickets_guard');
  await db.pool.query(
    "UPDATE support_tickets SET resolved_at=now()-interval '15 days' WHERE id=$1",
    [created.id],
  );
  await db.pool.query('ALTER TABLE support_tickets ENABLE TRIGGER support_tickets_guard');
  const late = await call(customer, 'post', `/support/tickets/${created.id}/reopen`).expect(409);
  assert.equal(late.body.error.code, 'REOPEN_WINDOW_PASSED');
  await assert.rejects(
    runtime(customer, (c) =>
      c.query("UPDATE support_tickets SET status='open' WHERE id=$1", [created.id]),
    ),
    /reopen window/,
  );
  mineView = (await call(customer, 'post', `/support/tickets/${created.id}/close`).expect(201))
    .body as TicketDetail;
  assert.equal(mineView.status, 'closed');
  await desk(staff, created.id, 'reply', { message: 'Closing note for the record.' }).expect(409);
  await desk(staff, created.id, 'status', { status: 'open' }).expect(409);

  // ADR-094: every desk reply and status move told the requester, in their own tenant; the
  // refused moves above added nothing, and nobody else was told.
  const notes = (
    await db.pool.query(
      "SELECT user_id,tenant_id,kind,params->>'reference' AS ref FROM notifications WHERE params->>'reference'=$1",
      [created.reference],
    )
  ).rows;
  assert.ok(notes.some((n) => n.kind === 'support.replied'));
  assert.ok(notes.some((n) => n.kind === 'support.status'));
  assert.ok(notes.every((n) => n.user_id === customer.userId && n.tenant_id === customer.tenant));

  // Console audit: support.* with the reference only, never the text.
  const audit = await db.pool.query(
    'SELECT action,case_reference,reason FROM admin_audit_events WHERE case_reference=$1 ORDER BY created_at',
    [created.reference],
  );
  assert.deepEqual(
    [...new Set(audit.rows.map((r) => r.action))].sort(),
    ['support.assigned', 'support.note_added', 'support.replied', 'support.resolved'].sort(),
  );
  assert.ok(audit.rows.every((r) => r.reason === null));
  const events = await db.pool.query(
    'SELECT kind,to_status FROM support_ticket_events WHERE ticket_id=$1 ORDER BY id',
    [created.id],
  );
  assert.equal(events.rows[0].kind, 'opened');
  assert.ok(events.rows.some((e) => e.kind === 'first_response'));
});

test('cross-tenant: other travellers and agencies cannot read, write or link', async () => {
  const own = await createCase(customer);
  const created = (await open(customer, { link: { kind: 'case', id: own.id } }).expect(201))
    .body as TicketDetail;
  // Another traveller: not listed, 404 on read and every write.
  assert.ok(!(await mine(otherCustomer)).some((t) => t.id === created.id));
  await call(otherCustomer, 'get', `/support/tickets/${created.id}`).expect(404);
  await call(otherCustomer, 'post', `/support/tickets/${created.id}/messages`, {
    message: 'Trying to write to a ticket that is not mine.',
  }).expect(404);
  await call(otherCustomer, 'post', `/support/tickets/${created.id}/reopen`).expect(404);
  // Linking someone else's case is refused; so is an unknown id.
  const refused = await open(otherCustomer, { link: { kind: 'case', id: own.id } }).expect(404);
  assert.equal(refused.body.error.code, 'LINK_NOT_FOUND');
  await open(otherCustomer, { link: { kind: 'refund', id: randomUUID() } }).expect(404);
  await open(otherCustomer, { link: { kind: 'claim', id: randomUUID() } }).expect(404);
  await open(otherCustomer, { link: { kind: 'gop', id: randomUUID() } }).expect(404);
  // A forged insert at the runtime role (skipping the API) is refused by the insert policy.
  await assert.rejects(
    runtime(otherCustomer, (c) =>
      c.query(
        `INSERT INTO support_tickets(id,reference,tenant_id,requester_id,requester_side,category,kind,
          link_kind,link_id,link_reference,case_reference,sla_source,sla_version,first_response_hours,resolution_hours)
         VALUES($1,'TKT-0000AAAA',$2,$3,'traveller','policy','support','case',$4,$5,$5,'synthetic_default','x',8,72)`,
        [randomUUID(), otherCustomer.tenant, otherCustomer.userId, own.id, own.reference],
      ),
    ),
    /row-level security/,
  );
  // Nor can a traveller write a ticket in another tenant, or as another user.
  await assert.rejects(
    runtime(otherCustomer, (c) =>
      c.query(
        `INSERT INTO support_tickets(id,reference,tenant_id,requester_id,requester_side,category,kind,
          sla_source,sla_version,first_response_hours,resolution_hours)
         VALUES($1,'TKT-0000AAAB',$2,$3,'traveller','policy','support','synthetic_default','x',8,72)`,
        [randomUUID(), customer.tenant, customer.userId],
      ),
    ),
    /row-level security/,
  );
  const seen = await runtime<{ rows: unknown[] }>(otherCustomer, (c) =>
    c.query('SELECT 1 FROM support_tickets WHERE id=$1', [created.id]),
  );
  assert.equal(seen.rows.length, 0);

  // Agency: the tenant's members share agency tickets; another agency sees nothing.
  const agencyTicket = (await open(submitter, { category: 'technical' }).expect(201))
    .body as TicketDetail;
  assert.ok((await mine(preparer)).some((t) => t.id === agencyTicket.id));
  await call(preparer, 'post', `/support/tickets/${agencyTicket.id}/messages`, {
    message: 'Adding detail from a colleague in the agency.',
  }).expect(201);
  assert.ok(!(await mine(otherSubmitter)).some((t) => t.id === agencyTicket.id));
  await call(otherSubmitter, 'get', `/support/tickets/${agencyTicket.id}`).expect(404);
  // The traveller and the agency never see each other's tickets.
  assert.ok(!(await mine(submitter)).some((t) => t.id === created.id));
  assert.ok(!(await mine(customer)).some((t) => t.id === agencyTicket.id));
  // Agencies cannot link a traveller's claim or GOP.
  await open(submitter, { link: { kind: 'claim', id: randomUUID() } }).expect(404);
});

test('cross-role: officers, finance, hospital, border and insurers get no tickets', async () => {
  const created = (await open(customer, {}).expect(201)).body as TicketDetail;
  for (const a of [tourism, hospital, border, province, insurerA, staff]) {
    await call(a, 'get', '/support/tickets').expect(403);
    await open(a, {}).expect(403);
  }
  for (const a of [customer, submitter, tourism, hospital, border, province, insurerA, finance])
    await call(a, 'get', '/support/desk/tickets').expect(403);
  for (const a of [customer, staff, hospital, border, province, tourism])
    await call(a, 'get', '/insurer/complaints').expect(403);
  // At the runtime role: none of them reads a ticket or message row.
  for (const a of [tourism, hospital, border, province, insurerA, finance]) {
    const rows = await runtime<{ rows: unknown[] }>(a, (c) =>
      c.query(
        'SELECT (SELECT count(*) FROM support_tickets WHERE id=$1)+(SELECT count(*) FROM support_messages WHERE ticket_id=$1) AS n',
        [created.id],
      ),
    );
    assert.equal(Number((rows.rows[0] as { n: string }).n), 0);
  }
});

test('complaint routing: an insurer refund decision reaches its insurer read-only; review request', async () => {
  const paid = await paidCase(customer2);
  const refund = await submittedRefund(customer2, paid.id);
  // Before a decision a review cannot be requested and a complaint stays with eTravel.
  const early = await call(customer2, 'post', '/support/refund-review', {
    refundId: refund.id,
    message: 'Please review the refund decision.',
  }).expect(409);
  assert.equal(early.body.error.code, 'NOT_DECIDED');
  const undecided = (
    await open(customer2, {
      category: 'complaint',
      link: { kind: 'refund', id: refund.id },
    }).expect(201)
  ).body as TicketDetail;
  assert.equal(undecided.kind, 'complaint');
  assert.equal(undecided.routedTo, 'etravel');

  await call(insurerA, 'post', `/insurer/refunds/${refund.id}/decision`, {
    outcome: 'decline',
    reason: 'Synthetic: outside the cancellation band',
  }).expect(201);
  const before = (
    await db.pool.query(
      'SELECT request_status,decision_status,money_status,updated_at FROM refund_requests WHERE id=$1',
      [refund.id],
    )
  ).rows[0];
  const links = (
    (await call(customer2, 'get', '/support/linkable').expect(200)).body as { items: LinkOption[] }
  ).items;
  assert.equal(links.find((l) => l.id === refund.id)?.decided, true);

  const dispute = (
    await open(customer2, {
      category: 'complaint',
      message: 'I disagree with the refund decision on my trip.',
      link: { kind: 'refund', id: refund.id },
    }).expect(201)
  ).body as TicketDetail;
  assert.equal(dispute.kind, 'decision_dispute');
  assert.equal(dispute.routedTo, 'insurer');
  const review = (
    await call(customer2, 'post', '/support/refund-review', {
      refundId: refund.id,
      message: 'Please review the refund decision for my trip.',
    }).expect(201)
  ).body as TicketDetail;
  assert.equal(review.kind, 'refund_review');
  assert.equal(review.category, 'refund');
  assert.equal(review.routedTo, 'insurer');

  // The case insurer sees minimal "complaint received" items; another insurer sees none.
  const items = (
    (await call(insurerA, 'get', '/insurer/complaints').expect(200)).body as {
      items: InsurerComplaint[];
    }
  ).items;
  const received = items.find((i) => i.id === dispute.id)!;
  assert.ok(received, 'insurer A received the complaint');
  assert.ok(items.some((i) => i.id === review.id));
  assert.ok(!items.some((i) => i.id === undecided.id), 'unrouted complaints stay with eTravel');
  assert.deepEqual(Object.keys(received).sort(), [
    'category',
    'formalPath',
    'id',
    'kind',
    'link',
    'receivedAt',
    'reference',
    'status',
  ]);
  assert.equal(received.link.reference, refund.reference);
  assert.equal(received.status, 'with_etravel');
  assert.ok(!JSON.stringify(items).includes('disagree'), 'no message text reaches the insurer');
  const other = (
    (await call(insurerB, 'get', '/insurer/complaints').expect(200)).body as {
      items: InsurerComplaint[];
    }
  ).items;
  assert.ok(!other.some((i) => i.id === dispute.id));

  // The desk sees the routing, adds an internal note: still nothing for the insurer or requester.
  const view = (
    await desk(staff, dispute.id, 'notes', {
      note: 'Internal: insurer notified via its queue.',
    }).expect(201)
  ).body as DeskTicketDetail;
  assert.equal(view.routedTo, 'insurer');
  assert.ok(view.events.some((e) => e.kind === 'routed_insurer'));
  const insurerRows = await runtime<{ rows: unknown[] }>(insurerA, (c) =>
    c.query('SELECT 1 FROM support_messages WHERE ticket_id=$1', [dispute.id]),
  );
  assert.equal(insurerRows.rows.length, 0);
  // The refund request is untouched: no state was added or changed by the ticket.
  const after = (
    await db.pool.query(
      'SELECT request_status,decision_status,money_status,updated_at FROM refund_requests WHERE id=$1',
      [refund.id],
    )
  ).rows[0];
  assert.deepEqual(after, before);
  // Another traveller cannot ask for a review of this refund.
  await call(otherCustomer, 'post', '/support/refund-review', {
    refundId: refund.id,
    message: 'Please review a refund that is not mine.',
  }).expect(404);
});

test('claim link: the traveller links an own submitted claim; the formal appeal path is recorded', async () => {
  const paid = await paidCase(customer3);
  const claimId = randomUUID();
  const reference = 'CLM-' + claimId.slice(0, 8).toUpperCase();
  await db.pool.query(
    `INSERT INTO claims(id,reference,tenant_id,case_id,owner_id,traveller_index,insured_label,insurer_tenant_id,
      insurer_id,case_reference,claim_type,claim_type_label,required_documents,medical,incident_date,incident_place,
      amount_claimed_minor,currency,payout_bank,payout_last4,request_status,submitted_at)
     VALUES($1,$2,$3,$4,$5,0,'S***',$6,'demo-a',$7,'baggage','Baggage','["receipt"]',false,$8,'Vientiane',1000,'USD',
      'Synthetic Bank','1234','submitted',now())`,
    [
      claimId,
      reference,
      customer3.tenant,
      paid.id,
      customer3.userId,
      insurerTenantA,
      paid.reference,
      start,
    ],
  );
  const ticket = (
    await open(customer3, {
      category: 'claim',
      message: 'When will the insurer look at my claim?',
      link: { kind: 'claim', id: claimId },
    }).expect(201)
  ).body as TicketDetail;
  assert.equal(ticket.link?.reference, reference);
  assert.equal(ticket.kind, 'support', 'no decision yet: stays with eTravel');
  assert.equal(ticket.formalPath, null);
  // Another traveller's claim cannot be linked.
  await open(otherCustomer, { link: { kind: 'claim', id: claimId } }).expect(404);
  // The claim itself is unchanged.
  const claim = (
    await db.pool.query('SELECT request_status,decision_status FROM claims WHERE id=$1', [claimId])
  ).rows[0];
  assert.deepEqual(claim, { request_status: 'submitted', decision_status: 'pending' });
});

test('text checks: identity-shaped and medical text refused; attachments need platform.uploads', async () => {
  const id = await open(customer3, {
    message: 'My passport number is X1234567 please check',
  }).expect(422);
  assert.equal(id.body.error.code, 'MESSAGE_IDENTITY');
  const med = await open(customer3, {
    message: 'The fever started after the surgery yesterday',
  }).expect(422);
  assert.equal(med.body.error.code, 'MESSAGE_MEDICAL');
  const attach = await open(customer3, { uploadId: randomUUID() }).expect(422);
  assert.equal(attach.body.error.code, 'ATTACHMENTS_OFF');
});

test('same tenant: a traveller never sees another traveller’s ticket; opening is rate-limited', async () => {
  const created = (await open(customer3, {}).expect(201)).body as TicketDetail;
  assert.equal(customer.tenant, customer3.tenant);
  assert.ok(!(await mine(customer)).some((t) => t.id === created.id));
  await call(customer, 'get', `/support/tickets/${created.id}`).expect(404);
  // Five tickets an hour per requester (two were opened above in this file).
  let status = 201;
  for (let i = 0; i < 6 && status === 201; i++) status = (await open(customer3, {})).status;
  assert.equal(status, 429);
});
