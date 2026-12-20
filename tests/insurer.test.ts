import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { useFixtureClock } from './fixtureClock.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { places } from '../server/references.js';
import { insuredHash } from '../server/domain.js';
import type {
  Application,
  InsurerPortfolio,
  InsurerWorkItem,
  InsurerWorkspace,
} from '../shared/contracts.js';

// Insurer workspace (ADR-034, migration 028). Agencies, travellers and insurer users are made
// per run; the insurer users join the seeded demonstration insurer tenants A and B, because
// the placeholder brand of a task comes from those tenants. All values are synthetic.
let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const flag = 'insurer.workspace';
const insurerTenantA = '00000000-0000-4000-8000-000000000201';
const insurerTenantB = '00000000-0000-4000-8000-000000000202';
const ids = {
  agency: randomUUID(),
  otherAgency: randomUUID(),
  traveller: randomUUID(),
  darkTraveller: randomUUID(),
  submitter: randomUUID(),
  otherSubmitter: randomUUID(),
  customer: randomUUID(),
  darkCustomer: randomUUID(),
  insurerA: randomUUID(),
  insurerB: randomUUID(),
};
const rules: string[] = [];
type Actor = { agent: ReturnType<typeof request.agent>; csrf: string; tenant: string };
let agency: Actor, otherAgency: Actor, customer: Actor, darkCustomer: Actor;
let insurerA: Actor, insurerB: Actor;

async function signIn(userId: string): Promise<Actor> {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId };
}
const call = (a: Actor, method: 'get' | 'post' | 'put', path: string, body?: unknown) => {
  const r = a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .set('X-Tenant-ID', a.tenant);
  return body === undefined ? r : r.send(body as object);
};
const traveller = (n: number) => ({
  name: `Specimen Traveller ${n}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-INS-${n}-${randomUUID().slice(0, 6)}`,
});
/** Luangprabang district from the current place catalog (ADR-070 counts it by district). */
function luangPrabang() {
  const d = places.districts.find((row) => row.did === 601)!;
  const p = places.provinces.find((row) => row.pid === d.pid)!;
  return {
    catalogVersion: places.version,
    province: { id: String(p.pid), en: p.name_en, lo: p.name_lo },
    district: { id: String(d.did), en: d.name_en, lo: d.name_lo },
  };
}
function draft(kind: 'individual' | 'group'): Application {
  return {
    kind,
    destination: 'Luang Prabang',
    destinationPlace: luangPrabang(),
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    travellers: [traveller(1)],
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
/** Creates, submits and pays (synthetic) a case quoted with `insurerId`. */
async function paidCase(a: Actor, kind: 'individual' | 'group', insurerId: string) {
  const created = (await call(a, 'post', '/cases', draft(kind)).expect(201)).body;
  const submitted = (
    await call(a, 'post', `/cases/${created.id}/submit`, {
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body;
  const quote = (
    await call(a, 'post', `/cases/${created.id}/quotes`, {
      productId: 'gold-demo',
      insurerId,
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
  return submitted as { id: string; reference: string; payload: Application };
}
async function queue(a: Actor) {
  return (await call(a, 'get', '/insurer/workspace').expect(200)).body as InsurerWorkspace;
}
const itemFor = (ws: InsurerWorkspace, reference: string, setVersion = 1) =>
  ws.items.find((i) => i.caseReference === reference && i.setVersion === setVersion);
const decision = (item: InsurerWorkItem, outcome: string, reason = '', key = randomUUID()) => ({
  taskId: item.taskId,
  setVersion: item.setVersion,
  insuredHash: item.insuredHash,
  outcome,
  reason,
  idempotencyKey: key,
});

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
  for (const [id, name, kind] of [
    [ids.agency, 'Insurer test agency', 'operator'],
    [ids.otherAgency, 'Insurer test other agency', 'operator'],
    [ids.traveller, 'Insurer test traveller', 'individual'],
    [ids.darkTraveller, 'Insurer test dark traveller', 'individual'],
  ])
    await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
      id,
      name,
      kind,
    ]);
  for (const [user, tenant, role] of [
    [ids.submitter, ids.agency, 'submitter'],
    [ids.otherSubmitter, ids.otherAgency, 'submitter'],
    [ids.customer, ids.traveller, 'customer'],
    [ids.darkCustomer, ids.darkTraveller, 'customer'],
    [ids.insurerA, insurerTenantA, 'insurer'],
    [ids.insurerB, insurerTenantB, 'insurer'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Insurer test user')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
  }
  // The flag is on for every tenant here except the dark traveller's.
  for (const tenant of [ids.agency, ids.otherAgency, ids.traveller, insurerTenantA, insurerTenantB])
    rules.push(
      (
        await db.pool.query(
          'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT (flag_key,tenant_id,role) DO UPDATE SET enabled=true RETURNING id',
          [randomUUID(), flag, tenant],
        )
      ).rows[0].id,
    );
  agency = await signIn(ids.submitter);
  otherAgency = await signIn(ids.otherSubmitter);
  customer = await signIn(ids.customer);
  darkCustomer = await signIn(ids.darkCustomer);
  insurerA = await signIn(ids.insurerA);
  insurerB = await signIn(ids.insurerB);
});
after(async () => {
  if (db) {
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [rules]);
    await db.pool.query('DELETE FROM insurer_network_facilities WHERE added_by=ANY($1::uuid[])', [
      [ids.insurerA, ids.insurerB],
    ]);
  }
  await app?.close();
});

test('insurer workspace is dark by default and refused to every other role', async () => {
  // Flag off for the actor: the route does not exist.
  await call(darkCustomer, 'get', '/insurer/workspace').expect(404);
  const tourism = await signIn('00000000-0000-4000-8000-000000000003');
  await call(tourism, 'get', '/insurer/workspace').expect(404);
  // Flag on, wrong role: refused before any read or write.
  for (const actor of [agency, customer]) {
    await call(actor, 'get', '/insurer/workspace').expect(403);
    await call(actor, 'get', '/insurer/workspace/network').expect(403);
    await call(actor, 'post', '/insurer/workspace/decisions', {
      taskId: randomUUID(),
      setVersion: 1,
      insuredHash: 'x',
      outcome: 'accept',
      reason: '',
      idempotencyKey: randomUUID(),
    }).expect(403);
  }
  // The old read-only list is unchanged.
  await call(insurerA, 'get', '/insurer/tasks').expect(200);
});

test('bind decisions: private per insurer, reasoned, idempotent and never coverage', async () => {
  const group = await paidCase(agency, 'group', 'demo-a');
  const item = itemFor(await queue(insurerA), group.reference)!;
  assert.ok(item, 'insurer A sees its new bind task');
  assert.equal(item.kind, 'bind');
  assert.equal(item.current, true);
  assert.equal(item.decision, null);
  assert.equal(item.insuredHash, insuredHash(group.payload.travellers));
  assert.ok(!JSON.stringify(item).includes('Specimen Traveller'), 'no traveller names');
  assert.ok(!JSON.stringify(item).includes('TEST-INS'), 'no document numbers');

  // Trip facts copied at queue time (migration 047): dates, destination, counts by age band
  // on the start date; TeleTour not submitted yet, so the response clock has not started.
  assert.deepEqual(item.trip, {
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    destination: group.payload.destination,
    ageBands: { under18: 0, adult: 1, over64: 0, unknown: 0 },
  });
  assert.equal(item.teletour.state, 'NOT_SUBMITTED');
  assert.equal(item.clockStartsAt, null);
  // The catalog destination's ids ride along for the government dashboard counts (ADR-070).
  assert.deepEqual(
    (
      await db.pool.query(
        'SELECT province_id,district_id FROM insurer_task_trips WHERE task_id=$1',
        [item.taskId],
      )
    ).rows[0],
    { province_id: 6, district_id: 601 },
  );

  // Another insurer neither lists nor decides it.
  assert.equal(itemFor(await queue(insurerB), group.reference), undefined);
  // ...nor reads its trip facts or TeleTour state at the runtime role.
  await db.tx({ userId: ids.insurerB, tenantId: insurerB.tenant }, async (c) => {
    assert.equal(
      (await c.query('SELECT 1 FROM insurer_task_trips WHERE task_id=$1', [item.taskId])).rowCount,
      0,
    );
    assert.equal(
      (await c.query('SELECT * FROM insurer_task_teletour($1::uuid[])', [[item.taskId]])).rowCount,
      0,
    );
    // The insurer cannot write trip facts, and the rows are immutable.
    await assert.rejects(
      c.query(
        "INSERT INTO insurer_task_trips(task_id,start_date,end_date,destination,age_bands) VALUES($1,'2026-12-01','2026-12-02','X','{}')",
        [item.taskId],
      ),
      /row-level security|duplicate key/,
    );
  });
  await assert.rejects(
    db.pool.query("UPDATE insurer_task_trips SET destination='X' WHERE task_id=$1", [item.taskId]),
    /Immutable/,
  );
  await call(insurerB, 'post', '/insurer/workspace/decisions', decision(item, 'accept')).expect(
    404,
  );
  // Decline and refer need a reason.
  await call(insurerA, 'post', '/insurer/workspace/decisions', decision(item, 'decline')).expect(
    400,
  );
  await call(insurerA, 'post', '/insurer/workspace/decisions', decision(item, 'refer', ' ')).expect(
    400,
  );
  // A hash the insurer did not see is refused.
  await call(insurerA, 'post', '/insurer/workspace/decisions', {
    ...decision(item, 'accept'),
    insuredHash: 'not-the-current-hash',
  }).expect(409);

  // Refer (needs information) first, then the final decision.
  const referred = (
    await call(
      insurerA,
      'post',
      '/insurer/workspace/decisions',
      decision(item, 'refer', 'Synthetic: confirm the guide licence'),
    ).expect(201)
  ).body;
  assert.equal(referred.decision.outcome, 'REFERRED_DEMO');
  assert.equal(referred.noCoverage, true);

  // Double submit with one key (a double click) records one decision.
  const key = randomUUID();
  const [first, second] = await Promise.all([
    call(insurerA, 'post', '/insurer/workspace/decisions', decision(item, 'accept', '', key)),
    call(insurerA, 'post', '/insurer/workspace/decisions', decision(item, 'accept', '', key)),
  ]);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.equal(first.body.decision.id, second.body.decision.id);
  assert.equal(first.body.decision.outcome, 'ACCEPTED_DEMO');
  assert.equal(first.body.synthetic, true);
  // The same key with other input, or a second final decision, is refused.
  await call(
    insurerA,
    'post',
    '/insurer/workspace/decisions',
    decision(item, 'decline', 'Synthetic change of mind', key),
  ).expect(409);
  const again = await call(
    insurerA,
    'post',
    '/insurer/workspace/decisions',
    decision(item, 'decline', 'Synthetic change of mind'),
  ).expect(409);
  assert.equal(again.body.error.code, 'ALREADY_DECIDED');
  const finals = await db.pool.query(
    "SELECT count(*)::int AS n FROM insurer_decisions WHERE task_id=$1 AND outcome<>'REFERRED_DEMO'",
    [item.taskId],
  );
  assert.equal(finals.rows[0].n, 1);
  // ADR-094: the case owner heard of the acceptance once, in the case's tenant; the referral
  // stays inside the insurer and told nobody.
  const told = (
    await db.pool.query(
      `SELECT n.user_id,n.tenant_id,n.kind,c.owner_id,c.tenant_id AS case_tenant FROM notifications n
        JOIN cases c ON c.id=n.case_id WHERE n.source_id=$1 OR n.source_id=$2`,
      [first.body.decision.id, referred.decision.id],
    )
  ).rows;
  assert.equal(told.length, 1);
  assert.equal(told[0].kind, 'bind.accepted');
  assert.equal(told[0].user_id, told[0].owner_id);
  assert.equal(told[0].tenant_id, told[0].case_tenant);

  const listed = itemFor(await queue(insurerA), group.reference)!;
  assert.equal(listed.decision?.outcome, 'ACCEPTED_DEMO');
  assert.deepEqual(
    listed.history.map((d) => d.outcome),
    ['REFERRED_DEMO', 'ACCEPTED_DEMO'],
  );
  // A synthetic insurer decision is not a bind: the case keeps no bind and no ePolicy.
  const detail = (await call(agency, 'get', `/cases/${group.id}`).expect(200)).body;
  assert.equal(detail.bind, null);
  assert.equal(
    (
      await db.pool.query('SELECT count(*)::int AS n FROM bind_attempts WHERE case_id=$1', [
        group.id,
      ])
    ).rows[0].n,
    0,
  );

  // Database isolation under the runtime role: insurer B, another agency and the dark
  // traveller read none of it, and insurer B cannot insert a decision for A's task.
  for (const [userId, tenantId] of [
    [ids.insurerB, insurerTenantB],
    [ids.otherSubmitter, ids.otherAgency],
    [ids.darkCustomer, ids.darkTraveller],
  ])
    await db.tx({ userId, tenantId }, async (client) => {
      assert.equal(
        (await client.query('SELECT 1 FROM insurer_decisions WHERE task_id=$1', [item.taskId]))
          .rowCount,
        0,
      );
      assert.equal(
        (await client.query('SELECT 1 FROM insurer_tasks WHERE id=$1', [item.taskId])).rowCount,
        0,
      );
    });
  await assert.rejects(
    db.tx({ userId: ids.insurerB, tenantId: insurerTenantB }, (client) =>
      client.query(
        `INSERT INTO insurer_decisions(id,task_id,insurer_tenant_id,set_version,kind,outcome,
          reason,insured_hash,idempotency_key,request_hash,decided_by)
         VALUES($1,$2,$3,1,'bind','DECLINED_DEMO','Forged decision',$4,$5,'x',$6)`,
        [randomUUID(), item.taskId, insurerTenantA, item.insuredHash, randomUUID(), ids.insurerB],
      ),
    ),
    /row-level security/,
  );
  // The owning agency can read the decision on its own case.
  await db.tx({ userId: ids.submitter, tenantId: ids.agency }, async (client) =>
    assert.equal(
      (await client.query('SELECT 1 FROM insurer_decisions WHERE task_id=$1', [item.taskId]))
        .rowCount,
      2,
    ),
  );
});

test('endorsements need a fresh decision on the newest version; stale versions are refused', async () => {
  const group = await paidCase(agency, 'group', 'demo-a');
  const roster = (n: number) => Array.from({ length: n }, (_, i) => traveller(i + 1));
  // Nothing to endorse before the insurer accepted the bind.
  const early = await call(agency, 'post', `/cases/${group.id}/endorsements`, {
    travellers: roster(2),
    idempotencyKey: randomUUID(),
  }).expect(409);
  assert.equal(early.body.error.code, 'BIND_NOT_ACCEPTED');
  const bind = itemFor(await queue(insurerA), group.reference)!;
  await call(insurerA, 'post', '/insurer/workspace/decisions', decision(bind, 'accept')).expect(
    201,
  );
  // Only the purchasing agency may ask; another agency cannot even see the case.
  await call(otherAgency, 'post', `/cases/${group.id}/endorsements`, {
    travellers: roster(2),
    idempotencyKey: randomUUID(),
  }).expect(404);
  await call(insurerA, 'post', `/cases/${group.id}/endorsements`, {
    travellers: roster(2),
    idempotencyKey: randomUUID(),
  }).expect(403);

  const key = randomUUID(),
    two = roster(2);
  const v2 = (
    await call(agency, 'post', `/cases/${group.id}/endorsements`, {
      travellers: two,
      idempotencyKey: key,
    }).expect(201)
  ).body;
  assert.equal(v2.setVersion, 2);
  assert.equal(v2.previousTravellerCount, 1);
  // A retried request is the same endorsement.
  const retried = (
    await call(agency, 'post', `/cases/${group.id}/endorsements`, {
      travellers: two,
      idempotencyKey: key,
    }).expect(201)
  ).body;
  assert.equal(retried.id, v2.id);
  // The same key with another roster is refused.
  await call(agency, 'post', `/cases/${group.id}/endorsements`, {
    travellers: roster(4),
    idempotencyKey: key,
  }).expect(409);

  const ws = await queue(insurerA);
  const item2 = itemFor(ws, group.reference, 2)!;
  assert.equal(item2.kind, 'endorse');
  assert.equal(item2.current, true);
  assert.equal(item2.decision, null, 'the bind decision is not reused for the new version');
  assert.equal(itemFor(ws, group.reference, 1)!.current, false);
  assert.equal(itemFor(await queue(insurerB), group.reference, 2), undefined);

  // A newer request supersedes the undecided one.
  const v3 = (
    await call(agency, 'post', `/cases/${group.id}/endorsements`, {
      travellers: roster(3),
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body;
  assert.equal(v3.setVersion, 3);
  assert.equal(v3.previousTravellerCount, 1, 'compared with the last accepted version');
  const stale = await call(
    insurerA,
    'post',
    '/insurer/workspace/decisions',
    decision(item2, 'accept'),
  ).expect(409);
  assert.equal(stale.body.error.code, 'STALE_VERSION');
  // The old bind version cannot be decided again either.
  await call(
    insurerA,
    'post',
    '/insurer/workspace/decisions',
    decision(bind, 'decline', 'Synthetic late decline'),
  ).expect(409);
  // RLS refuses a stale version too, even without the API checks.
  await assert.rejects(
    db.tx({ userId: ids.insurerA, tenantId: insurerTenantA }, (client) =>
      client.query(
        `INSERT INTO insurer_decisions(id,task_id,insurer_tenant_id,set_version,endorsement_id,kind,
          outcome,reason,insured_hash,idempotency_key,request_hash,decided_by)
         VALUES($1,$2,$3,2,$4,'endorse','ACCEPTED_DEMO','',$5,$6,'x',$7)`,
        [
          randomUUID(),
          bind.taskId,
          insurerTenantA,
          v2.id,
          item2.insuredHash,
          randomUUID(),
          ids.insurerA,
        ],
      ),
    ),
    /row-level security/,
  );
  const item3 = itemFor(await queue(insurerA), group.reference, 3)!;
  assert.equal(item3.travellerCount, 3);
  assert.equal(item3.previousTravellerCount, 1);
  const decided = (
    await call(
      insurerA,
      'post',
      '/insurer/workspace/decisions',
      decision(item3, 'decline', 'Synthetic: roster exceeds the demo limit'),
    ).expect(201)
  ).body;
  assert.equal(decided.decision.setVersion, 3);
  // Unchanged roster is not an endorsement; other tenants cannot read the request.
  await call(agency, 'post', `/cases/${group.id}/endorsements`, {
    travellers: group.payload.travellers,
    idempotencyKey: randomUUID(),
  }).expect(409);
  await db.tx({ userId: ids.otherSubmitter, tenantId: ids.otherAgency }, async (client) =>
    assert.equal(
      (await client.query('SELECT 1 FROM insurer_endorsements WHERE task_id=$1', [bind.taskId]))
        .rowCount,
      0,
    ),
  );
  await db.tx({ userId: ids.insurerB, tenantId: insurerTenantB }, async (client) =>
    assert.equal(
      (await client.query('SELECT 1 FROM insurer_endorsements WHERE task_id=$1', [bind.taskId]))
        .rowCount,
      0,
    ),
  );
  // The proposed roster is stored encrypted, never in clear text.
  const stored = (
    await db.pool.query('SELECT payload FROM insurer_endorsements WHERE id=$1', [v3.id])
  ).rows[0].payload as string;
  assert.ok(!stored.includes('Specimen'));
});

test('hospital network marks are the insurer’s own and label only its travellers’ finder', async () => {
  const facility = // Not the sample Capital Hospital, which the seed marks in every demo network.
    (await db.pool.query('SELECT id FROM facilities WHERE active ORDER BY name_en DESC LIMIT 1'))
      .rows[0].id as string;
  const net = (await call(insurerA, 'get', '/insurer/workspace/network').expect(200)).body;
  assert.equal(net.insurerId, 'demo-a');
  assert.ok(net.items.some((f: { facilityId: string }) => f.facilityId === facility));
  await call(insurerA, 'put', `/insurer/workspace/network/${facility}`, {
    inNetwork: true,
  }).expect(200);
  await call(insurerA, 'put', `/insurer/workspace/network/${facility}`, {
    inNetwork: true,
  }).expect(200);
  await call(insurerA, 'put', `/insurer/workspace/network/${randomUUID()}`, {
    inNetwork: true,
  }).expect(404);
  await call(agency, 'put', `/insurer/workspace/network/${facility}`, { inNetwork: true }).expect(
    403,
  );
  const marked = (await call(insurerA, 'get', '/insurer/workspace/network').expect(200)).body;
  assert.equal(
    marked.items.find((f: { facilityId: string }) => f.facilityId === facility).inNetwork,
    true,
  );
  // Insurer B sees A's facility unmarked and cannot read A's marks.
  const other = (await call(insurerB, 'get', '/insurer/workspace/network').expect(200)).body;
  assert.equal(
    other.items.find((f: { facilityId: string }) => f.facilityId === facility).inNetwork,
    false,
  );
  await db.tx({ userId: ids.insurerB, tenantId: insurerTenantB }, async (client) =>
    assert.equal(
      (
        await client.query('SELECT 1 FROM insurer_network_facilities WHERE insurer_tenant_id=$1', [
          insurerTenantA,
        ])
      ).rowCount,
      0,
    ),
  );

  // Finder: no paid trip with insurer A yet, so no label.
  const finder = async (a: Actor) =>
    (await call(a, 'get', '/facilities').expect(200)).body.items.find(
      (f: { id: string }) => f.id === facility,
    );
  assert.deepEqual((await finder(customer)).demoNetworks, []);
  await paidCase(customer, 'individual', 'demo-a');
  assert.deepEqual((await finder(customer)).demoNetworks, ['Placeholder insurer A']);
  // Flag off for the actor: the response is exactly the Phase 1 shape.
  await paidCase(darkCustomer, 'individual', 'demo-a');
  assert.equal('demoNetworks' in (await finder(darkCustomer)), false);

  await call(insurerA, 'put', `/insurer/workspace/network/${facility}`, {
    inNetwork: false,
  }).expect(200);
  assert.deepEqual((await finder(customer)).demoNetworks, []);
});

test('a confirmed individual bind records trip counts for the government dashboard (ADR-073)', async () => {
  const bindCase = async (outcome: 'confirm' | 'decline') => {
    const c = await paidCase(customer, 'individual', 'demo-a');
    const quoteId = (
      await db.pool.query('SELECT id FROM quotes WHERE case_id=$1 ORDER BY expires_at DESC', [c.id])
    ).rows[0].id;
    await call(customer, 'post', `/cases/${c.id}/simulate-bind`, {
      quoteId,
      idempotencyKey: randomUUID(),
      outcome,
    }).expect(201);
    return c;
  };
  const confirmed = await bindCase('confirm');
  // Dates, head count and catalog ids only: no name, birth date, document or amount.
  const rows = (
    await db.pool.query('SELECT * FROM individual_policy_trips WHERE case_id=$1', [confirmed.id])
  ).rows;
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    'bind_id',
    'case_id',
    'created_at',
    'district_id',
    'end_date',
    'people',
    'province_id',
    'start_date',
    'tenant_id',
  ]);
  assert.equal(rows[0].people, 1);
  assert.equal(rows[0].province_id, 6);
  assert.equal(rows[0].district_id, 601);
  // A declined bind is not a policy: no row.
  const declined = await bindCase('decline');
  assert.equal(
    (await db.pool.query('SELECT 1 FROM individual_policy_trips WHERE case_id=$1', [declined.id]))
      .rowCount,
    0,
  );
  // Write-only for the API, and only for the tenant's own confirmed individual bind.
  await db.tx({ userId: ids.customer, tenantId: customer.tenant }, async (c) => {
    await c.query('SAVEPOINT a');
    await assert.rejects(c.query('SELECT 1 FROM individual_policy_trips'), /permission denied/);
    await c.query('ROLLBACK TO SAVEPOINT a');
    const declinedBind = (
      await c.query('SELECT id FROM bind_attempts WHERE case_id=$1', [declined.id])
    ).rows[0].id;
    await assert.rejects(
      c.query(
        "INSERT INTO individual_policy_trips(bind_id,case_id,tenant_id,start_date,end_date,people,province_id,district_id) VALUES($1,$2,$3,'2026-12-01','2026-12-02',1,6,601)",
        [declinedBind, declined.id, customer.tenant],
      ),
      /row-level security/,
    );
  });
  await db.tx({ userId: ids.otherSubmitter, tenantId: otherAgency.tenant }, async (c) => {
    await assert.rejects(
      c.query(
        "INSERT INTO individual_policy_trips(bind_id,case_id,tenant_id,start_date,end_date,people,province_id,district_id) VALUES($1,$2,$3,'2026-12-01','2026-12-02',1,6,601)",
        [rows[0].bind_id, confirmed.id, customer.tenant],
      ),
      /row-level security/,
    );
  });
  await assert.rejects(
    db.pool.query('UPDATE individual_policy_trips SET people=9 WHERE case_id=$1', [confirmed.id]),
    /Immutable/,
  );
});

test('audit G7: portfolio KPIs add up inside the insurer tenant and are insurer-only', async () => {
  const portfolio = async (a: Actor) =>
    (await call(a, 'get', '/insurer/workspace/portfolio').expect(200)).body as InsurerPortfolio;
  const before = await portfolio(insurerA);
  const paid = await paidCase(agency, 'group', 'demo-a');
  const item = itemFor(await queue(insurerA), paid.reference)!;
  const queued = await portfolio(insurerA);
  assert.ok(queued.binds.total >= before.binds.total + 1);
  assert.ok(queued.binds.waiting >= 1);
  await call(insurerA, 'post', '/insurer/workspace/decisions', decision(item, 'accept')).expect(
    201,
  );
  const after = await portfolio(insurerA);
  assert.equal(after.synthetic, true);
  assert.equal(after.currency, 'LAK');
  assert.equal(
    after.binds.accepted + after.binds.declined + after.binds.waiting,
    after.binds.total,
  );
  assert.ok(after.binds.accepted >= before.binds.accepted + 1);
  assert.ok(after.premiumMinor >= before.premiumMinor + item.amountMinor);
  assert.ok(after.premiumMonthMinor <= after.premiumMinor);
  assert.ok(after.insuredTravellers >= before.insuredTravellers + item.travellerCount);
  assert.ok(after.medianDecisionMinutes !== null && after.medianDecisionMinutes >= 0);
  assert.equal(
    after.lossRatioPercent,
    after.premiumMinor
      ? Math.round((after.claims.paidMinor / after.premiumMinor) * 1000) / 10
      : null,
  );
  assert.ok(!JSON.stringify(after).includes('Specimen'), 'aggregates only');
  // Another insurer's portfolio is its own; agencies and travellers cannot read one.
  const other = await portfolio(insurerB);
  assert.ok(other.binds.total >= 0);
  for (const a of [agency, customer]) {
    const r = await call(a, 'get', '/insurer/workspace/portfolio');
    assert.ok([403, 404].includes(r.status), `got ${r.status}`);
  }
  await call(darkCustomer, 'get', '/insurer/workspace/portfolio').expect(404);
});
