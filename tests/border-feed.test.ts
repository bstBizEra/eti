import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { borders } from '../server/references.js';
import { vientianeDate } from '../server/support.js';
import type { Application, CaseDetail } from '../shared/contracts.js';
import type { BorderArrivals } from '../shared/border.js';
import type { RefundItem } from '../shared/refunds.js';

// Cases feed the border officer list (ADR-081, migration 069; owner decision D2, 12 Dec 2026).
// A group joins at TeleTour approval (entry and exit checkpoints), an individual trip at
// payment when it names a planned entry checkpoint; a cancelled and refunded trip leaves.
// Every account, authority and trip here is synthetic and made per run.
let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const seeded = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const insurerTenantA = seeded(201);
const ids = {
  traveller: randomUUID(),
  otherTraveller: randomUUID(),
  agency: randomUUID(),
  authority: randomUUID(),
  customer: randomUUID(),
  otherCustomer: randomUUID(),
  submitter: randomUUID(),
  officerEntry: randomUUID(),
  officerExit: randomUUID(),
  officerElsewhere: randomUUID(),
};
// Wattay (4) and Luang Prabang airport (10) from the Border of Access catalogue; a third
// checkpoint that no trip here names, for the other-checkpoint negative.
const checkpoint = (id: number) => {
  const row = borders.checkpoints.find((item) => item.id === id)!;
  return {
    text: row.name_en,
    ref: {
      catalogVersion: borders.version,
      id: String(row.id),
      lo: row.name_lo,
      en: row.name_en,
      crossingType: row.crossing_type,
      province: row.province_en,
    },
  };
};
const entry = checkpoint(4),
  exit = checkpoint(10);
const elsewhere = String(borders.checkpoints.find((item) => ![4, 10].includes(item.id))!.id);
const rules: string[] = [];
type Actor = {
  agent: ReturnType<typeof request.agent>;
  csrf: string;
  tenant: string;
  userId: string;
};
let customer: Actor, otherCustomer: Actor, submitter: Actor, insurerA: Actor;
let tourism: Actor, security: Actor, officerEntry: Actor, officerExit: Actor;
let officerElsewhere: Actor;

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
  const row = (
    await db.pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING RETURNING id',
      [randomUUID(), key, tenant],
    )
  ).rows[0];
  if (row) rules.push(row.id);
}
const runtime = (a: Actor, run: Parameters<Database['tx']>[1]) =>
  db.tx({ userId: a.userId, tenantId: a.tenant }, run);

// Tomorrow in Vientiane, so the trip is on the officers' two-day list and before its start.
const tomorrow = (() => {
  const d = new Date(vientianeDate(new Date()) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
})();
const person = (n: number) => ({
  name: `Specimen Border Feed ${n}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-BFD-${n}-${randomUUID().slice(0, 6)}`,
});
const individual = (withEntry = true): Application => ({
  kind: 'individual',
  destination: 'Luang Prabang',
  startDate: tomorrow,
  endDate: tomorrow,
  travellers: [person(1), person(2)],
  itinerary: [],
  ...(withEntry ? { entryPoint: entry.text, entryBorder: entry.ref } : {}),
});
const group = (): Application => ({
  kind: 'group',
  destination: 'Luang Prabang',
  startDate: tomorrow,
  endDate: tomorrow,
  travellers: [person(10), person(11)],
  itinerary: [
    {
      date: tomorrow,
      route: 'Vientiane to Luang Prabang',
      meals: 'Lunch',
      stay: 'Guesthouse',
      shopping: 'None',
    },
  ],
  companyLicence: { number: 'TEST-COMPANY', expiresOn: '2028-01-01' },
  guideLicence: { number: 'TEST-GUIDE', expiresOn: '2028-01-01' },
});
async function submitInsurance(a: Actor, c: { id: string; version: number }) {
  return (
    await call(a, 'post', `/cases/${c.id}/submit`, {
      expectedVersion: c.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body as CaseDetail;
}
async function pay(a: Actor, caseId: string) {
  const quote = (
    await call(a, 'post', `/cases/${caseId}/quotes`, {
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
}
type FedRow = {
  authority_tenant_id: string;
  checkpoint_code: string;
  direction: string;
  expected_date: string;
  group_label: string | null;
  group_size: number | null;
  masked_name: string;
  qr_ref: string;
  coverage_status: string;
  permit_status: string;
  revoked: boolean;
  version: number;
};
const fed = async (caseId: string) =>
  (
    await db.pool.query<FedRow>(
      `SELECT authority_tenant_id,checkpoint_code,direction,to_char(expected_date,'YYYY-MM-DD') AS expected_date,
        group_label,group_size,masked_name,qr_ref,coverage_status,permit_status,revoked,version
       FROM border_arrivals WHERE source_case_id=$1 AND authority_tenant_id=$2
       ORDER BY direction,qr_ref`,
      [caseId, ids.authority],
    )
  ).rows;
const officerList = async (a: Actor) =>
  (await a.agent.get('/api/v1/border/arrivals').expect(200)).body as BorderArrivals;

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
    [ids.traveller, 'Border feed traveller', 'individual'],
    [ids.otherTraveller, 'Border feed other traveller', 'individual'],
    [ids.agency, 'Border feed agency', 'operator'],
    [ids.authority, 'Border feed authority', 'government'],
  ])
    await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
      id,
      name,
      kind,
    ]);
  for (const [user, tenant, role, code] of [
    [ids.customer, ids.traveller, 'customer', null],
    [ids.otherCustomer, ids.otherTraveller, 'customer', null],
    [ids.submitter, ids.agency, 'submitter', null],
    [ids.officerEntry, ids.authority, 'border', entry.ref.id],
    [ids.officerExit, ids.authority, 'border', exit.ref.id],
    [ids.officerElsewhere, ids.authority, 'border', elsewhere],
  ] as const) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Border feed test user')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
    if (code)
      await db.pool.query(
        "INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version) VALUES($1,$2,$3,'checkpoint',$4,'Synthetic checkpoint','test')",
        [randomUUID(), user, ids.authority, code],
      );
  }
  [customer, otherCustomer, submitter, officerEntry, officerExit, officerElsewhere] =
    await Promise.all(
      [
        ids.customer,
        ids.otherCustomer,
        ids.submitter,
        ids.officerEntry,
        ids.officerExit,
        ids.officerElsewhere,
      ].map(signIn),
    );
  [insurerA, tourism, security] = await Promise.all([8, 3, 4].map((n) => signIn(seeded(n))));
  await flagOn('portal.border', ids.authority);
  for (const tenant of [ids.traveller, ids.agency]) await flagOn('bind.delegated', tenant);
  for (const tenant of [ids.traveller, insurerTenantA]) await flagOn('refund.cancel', tenant);
});
after(async () => {
  if (db) await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [rules]);
  await app?.close();
});

test('D2: a paid individual trip with a planned entry joins that checkpoint list only', async () => {
  const created = (await call(customer, 'post', '/cases', individual()).expect(201))
    .body as CaseDetail;
  await submitInsurance(customer, created);
  assert.equal((await fed(created.id)).length, 0, 'nothing before payment');
  await pay(customer, created.id);
  const rows = await fed(created.id);
  assert.equal(rows.length, 2, 'one row per traveller');
  for (const row of rows) {
    assert.equal(row.checkpoint_code, entry.ref.id);
    assert.equal(row.direction, 'entry');
    assert.equal(row.expected_date, tomorrow);
    assert.equal(row.group_label, null);
    assert.match(row.masked_name, /^S\*\*\* B\*\*\* F\*\*\* [12]\*\*\*$/);
    assert.equal(row.coverage_status, 'DELEGATED_REVIEW_PENDING');
    assert.equal(row.permit_status, 'NOT_APPLICABLE');
    assert.equal(row.revoked, false);
  }
  // The officer at the planned checkpoint sees both; the officers elsewhere see neither.
  const refs = rows.map((row) => row.qr_ref);
  const atEntry = (await officerList(officerEntry)).items.filter((i) => refs.includes(i.qrRef));
  assert.equal(atEntry.length, 2);
  for (const item of atEntry) {
    assert.ok(!('sourceCaseId' in item) && !('source_case_id' in item));
    assert.ok(!JSON.stringify(item).includes(created.id), 'no case id reaches the officer');
  }
  for (const other of [officerExit, officerElsewhere])
    assert.ok(!(await officerList(other)).items.some((i) => refs.includes(i.qrRef)));
});

test('D2: a paid individual trip without a planned entry checkpoint is not fed', async () => {
  const created = (await call(customer, 'post', '/cases', individual(false)).expect(201))
    .body as CaseDetail;
  await submitInsurance(customer, created);
  await pay(customer, created.id);
  assert.equal((await fed(created.id)).length, 0);
});

test('D2: a cancelled and refunded trip is withdrawn and never fed again', async () => {
  const created = (await call(customer, 'post', '/cases', individual()).expect(201))
    .body as CaseDetail;
  await submitInsurance(customer, created);
  await pay(customer, created.id);
  assert.equal((await fed(created.id)).length, 2);
  const draft = (
    await call(customer, 'post', `/refunds/cases/${created.id}`, {
      scope: 'trip',
      reason: 'traveller_cancel',
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body as RefundItem;
  await call(customer, 'post', `/refunds/${draft.id}/submit`).expect(201);
  assert.ok(
    (await fed(created.id)).every((row) => !row.revoked),
    'a request alone keeps it',
  );
  await call(insurerA, 'post', `/insurer/refunds/${draft.id}/decision`, {
    outcome: 'approve',
  }).expect(201);
  const rows = await fed(created.id);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.revoked));
  // The officer still sees the code, as withdrawn ("Cannot confirm"), not as covered.
  const refs = rows.map((row) => row.qr_ref);
  const shown = (await officerList(officerEntry)).items.filter((i) => refs.includes(i.qrRef));
  assert.ok(shown.every((i) => i.revoked));
  // A later sync of the cancelled trip feeds nothing back.
  const again = await runtime(customer, (c) =>
    c.query(
      `SELECT border_feed_sync($1,jsonb_build_array(jsonb_build_object('checkpoint',$2::text,
        'direction','entry','date',$3::text,'traveller',gen_random_uuid(),'masked_name','S***',
        'qr_ref','ABCDEFGH','qr_hash',repeat('a',64),'coverage','DEMO_CONFIRMED',
        'permit','NOT_APPLICABLE'))) AS n`,
      [created.id, entry.ref.id, tomorrow],
    ),
  );
  assert.equal((again as { rows: { n: number }[] }).rows[0].n, 0);
  assert.equal((await fed(created.id)).length, 2);
  assert.ok((await fed(created.id)).every((row) => row.revoked));
});

test('D2: a group joins at TeleTour approval, at its entry and exit checkpoints', async () => {
  const created = (await call(submitter, 'post', '/cases', group()).expect(201)).body as CaseDetail;
  const toured = (
    await call(submitter, 'post', `/cases/${created.id}/teletour`, {
      expectedVersion: 0,
      idempotencyKey: randomUUID(),
      attested: true,
      payload: {
        ...created.payload,
        entryPoint: entry.text,
        entryBorder: entry.ref,
        exitPoint: exit.text,
        exitBorder: exit.ref,
        vehicles: [
          {
            number: 'TEST-CAR',
            expiresOn: '2028-01-01',
            capacity: 20,
            travellerIds: created.payload.travellers.map((row) => row.membershipId!),
          },
        ],
      },
    }).expect(201)
  ).body as CaseDetail;
  const insurance = await submitInsurance(submitter, toured);
  await pay(submitter, insurance.id);
  assert.equal((await fed(insurance.id)).length, 0, 'paid but not approved: not on the list');
  const decision = {
    snapshotHash: toured.tour!.snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Synthetic reviewed permit',
  };
  await call(tourism, 'post', `/reviews/${toured.tour!.snapshotId}/decisions`, decision).expect(
    201,
  );
  assert.equal((await fed(insurance.id)).length, 0, 'one approval of two is not enough');
  await call(security, 'post', `/reviews/${toured.tour!.snapshotId}/decisions`, decision).expect(
    201,
  );
  const rows = await fed(insurance.id);
  assert.deepEqual(
    rows.map((row) => `${row.direction}:${row.checkpoint_code}`),
    [
      `entry:${entry.ref.id}`,
      `entry:${entry.ref.id}`,
      `exit:${exit.ref.id}`,
      `exit:${exit.ref.id}`,
    ],
  );
  const labels = new Set(rows.map((row) => row.group_label));
  assert.equal(labels.size, 1);
  assert.match([...labels][0]!, /^G-[A-Z0-9]{6}$/);
  for (const row of rows) {
    assert.equal(row.group_size, 2);
    assert.equal(row.permit_status, 'DEMO_APPROVED');
    assert.equal(row.coverage_status, 'DELEGATED_REVIEW_PENDING');
  }
  const refs = rows.map((row) => row.qr_ref);
  const atEntry = (await officerList(officerEntry)).items.filter((i) => refs.includes(i.qrRef));
  const atExit = (await officerList(officerExit)).items.filter((i) => refs.includes(i.qrRef));
  assert.deepEqual([atEntry.length, atExit.length], [2, 2]);
  assert.ok(atEntry.every((i) => i.direction === 'entry' && i.groupLabel === [...labels][0]));
  assert.ok(atExit.every((i) => i.direction === 'exit'));
  assert.ok(!(await officerList(officerElsewhere)).items.some((i) => refs.includes(i.qrRef)));
});

test('only the case owner or its agency can feed the list; others are refused', async () => {
  const created = (await call(customer, 'post', '/cases', individual()).expect(201))
    .body as CaseDetail;
  for (const a of [otherCustomer, submitter, officerEntry, insurerA])
    await assert.rejects(
      runtime(a, (c) => c.query("SELECT border_feed_sync($1,'[]'::jsonb)", [created.id])),
      /not allowed for this case/,
    );
  // The runtime role cannot write the table itself, nor call the withdraw check's helper.
  await assert.rejects(
    runtime(customer, (c) =>
      c.query('UPDATE border_arrivals SET revoked=true WHERE source_case_id=$1', [created.id]),
    ),
    /permission denied/,
  );
  await assert.rejects(
    runtime(customer, (c) => c.query('SELECT border_feed_cancelled($1)', [created.id])),
    /permission denied/,
  );
  // The withdraw call does nothing for a trip that was not cancelled.
  const none = await runtime(customer, (c) =>
    c.query('SELECT border_feed_withdraw($1) AS n', [created.id]),
  );
  assert.equal((none as { rows: { n: number }[] }).rows[0].n, 0);
});

test('S8 (ADR-097): border_feed_sync derives coverage and permit itself; forged values are ignored', async () => {
  const created = (await call(customer, 'post', '/cases', individual()).expect(201))
    .body as CaseDetail;
  await submitInsurance(customer, created);
  await pay(customer, created.id);
  const stored = (
    await db.pool.query<{
      checkpoint_code: string;
      direction: string;
      expected_date: string;
      traveller_key: string;
      masked_name: string;
      qr_ref: string;
      qr_hash: string;
    }>(
      `SELECT checkpoint_code,direction,to_char(expected_date,'YYYY-MM-DD') AS expected_date,
        traveller_key,masked_name,qr_ref,qr_hash FROM border_arrivals
       WHERE source_case_id=$1 AND authority_tenant_id=$2 ORDER BY qr_ref`,
      [created.id, ids.authority],
    )
  ).rows;
  assert.equal(stored.length, 2);
  const rowsWith = (coverage: string, permit: string) =>
    JSON.stringify(
      stored.map((r) => ({
        checkpoint: r.checkpoint_code,
        direction: r.direction,
        date: r.expected_date,
        traveller: r.traveller_key,
        masked_name: r.masked_name,
        qr_ref: r.qr_ref,
        qr_hash: r.qr_hash,
        coverage,
        permit,
      })),
    );
  const sync = (rows: string) =>
    runtime(customer, (c) => c.query('SELECT border_feed_sync($1,$2::jsonb)', [created.id, rows]));
  // The caller claims the insurer confirmed and TeleTour approved: the database keeps what
  // the payment, bind and (missing) insurer review say.
  await sync(rowsWith('DEMO_CONFIRMED', 'DEMO_APPROVED'));
  for (const row of await fed(created.id)) {
    assert.equal(row.coverage_status, 'DELEGATED_REVIEW_PENDING');
    assert.equal(row.permit_status, 'NOT_APPLICABLE');
  }
  // A caller may only lower a row to "Cannot confirm" (a traveller not on this version).
  await sync(rowsWith('CANNOT_CONFIRM', 'CANNOT_CONFIRM'));
  for (const row of await fed(created.id)) {
    assert.equal(row.coverage_status, 'CANNOT_CONFIRM');
    assert.equal(row.permit_status, 'CANNOT_CONFIRM');
  }
  // Garbage is not stored either.
  await sync(rowsWith('COVERED', 'PERMITTED'));
  for (const row of await fed(created.id)) {
    assert.equal(row.coverage_status, 'DELEGATED_REVIEW_PENDING');
    assert.equal(row.permit_status, 'NOT_APPLICABLE');
  }
  // The status function itself is not callable by the runtime role.
  await assert.rejects(
    runtime(customer, (c) => c.query('SELECT * FROM border_feed_status($1)', [created.id])),
    /permission denied/,
  );
});
