import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { useFixtureClock } from './fixtureClock.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { insuredHash } from '../server/domain.js';
import { borders } from '../server/references.js';
import type { AgencyEndorsements, AgencyWorkspace } from '../shared/agency.js';
import type { Application, CaseDetail, InsurerWorkspace } from '../shared/contracts.js';
import { delegatedIssueAction, type AuditPage } from '../shared/audit.js';

// Agency workspace (ADR-035, migration 029). Agencies, a traveller and an insurer user are
// made per run; the insurer user joins the seeded demonstration insurer tenant A. Tourism and
// security are the seeded reviewers. Every value is synthetic.
let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const flag = 'agency.workspace';
const insurerTenantA = '00000000-0000-4000-8000-000000000201';
const ids = {
  agency: randomUUID(),
  otherAgency: randomUUID(),
  darkAgency: randomUUID(),
  traveller: randomUUID(),
  submitter: randomUUID(),
  preparer: randomUUID(),
  otherSubmitter: randomUUID(),
  darkSubmitter: randomUUID(),
  customer: randomUUID(),
  insurer: randomUUID(),
};
const rules: string[] = [];
type Actor = { agent: ReturnType<typeof request.agent>; csrf: string; tenant: string };
let agency: Actor, preparer: Actor, otherAgency: Actor, darkAgency: Actor, customer: Actor;
let insurer: Actor, tourism: Actor, security: Actor;

async function signIn(userId: string): Promise<Actor> {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId };
}
const call = (a: Actor, method: 'get' | 'post', path: string, body?: unknown) => {
  const r = a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .set('X-Tenant-ID', a.tenant);
  return body === undefined ? r : r.send(body as object);
};
const traveller = (n: number) => ({
  name: `Specimen Agency Traveller ${n}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-AGY-${n}-${randomUUID().slice(0, 6)}`,
});
// One traveller with gender and one without, so roster round trips keep both shapes (H5).
const groupDraft = (
  travellers: Application['travellers'] = [{ ...traveller(1), gender: 'F' }, traveller(2)],
): Application => ({
  kind: 'group',
  destination: 'Luang Prabang',
  startDate: '2026-12-01',
  endDate: '2026-12-01',
  travellers,
  itinerary: [
    {
      date: '2026-12-01',
      route: 'Vientiane to Luang Prabang',
      meals: 'Lunch',
      stay: 'Guesthouse',
      shopping: 'None',
    },
  ],
  companyLicence: { number: 'TEST-COMPANY', expiresOn: '2027-01-01' },
  guideLicence: { number: 'TEST-GUIDE', expiresOn: '2027-01-01' },
});
const tourPayload = (c: { payload: Application }): Application => ({
  ...c.payload,
  entryPoint: 'Wattay airport',
  exitPoint: 'Friendship Bridge',
  vehicleLicence: undefined,
  vehicles: [
    {
      number: 'TEST-CAR',
      expiresOn: '2027-01-01',
      capacity: 20,
      travellerIds: c.payload.travellers.map((row) => row.membershipId!),
    },
  ],
});
const wattayRow = borders.checkpoints.find((row) => row.id === 4)!;
const wattay = {
  catalogVersion: borders.version,
  id: '4',
  lo: wattayRow.name_lo,
  en: wattayRow.name_en,
  crossingType: wattayRow.crossing_type,
  province: wattayRow.province_en,
};
const detail = async (a: Actor, id: string) =>
  (await call(a, 'get', `/cases/${id}`).expect(200)).body as CaseDetail;

async function submitInsurance(a: Actor, c: { id: string; version: number }) {
  return (
    await call(a, 'post', `/cases/${c.id}/submit`, {
      expectedVersion: c.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body as CaseDetail;
}
/** Quotes the current version with insurer A, accepts and pays it (synthetic). */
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
  return quote as { id: string; amountMinor: number };
}
async function paidGroup(a: Actor) {
  const created = (await call(a, 'post', '/cases', groupDraft()).expect(201)).body as CaseDetail;
  const submitted = await submitInsurance(a, created);
  const quote = await pay(a, created.id);
  return { ...submitted, quote };
}
async function insurerQueue() {
  return (await call(insurer, 'get', '/insurer/workspace').expect(200)).body as InsurerWorkspace;
}
/** Insurer A decides the newest open item of a case (synthetic). */
async function insurerDecides(reference: string, outcome: string, reason = '') {
  const item = (await insurerQueue()).items
    .filter((i) => i.caseReference === reference && i.current)
    .sort((a, b) => b.setVersion - a.setVersion)[0];
  assert.ok(item, 'insurer sees the current version');
  await call(insurer, 'post', '/insurer/workspace/decisions', {
    taskId: item.taskId,
    setVersion: item.setVersion,
    insuredHash: item.insuredHash,
    outcome,
    reason,
    idempotencyKey: randomUUID(),
  }).expect(201);
  return item;
}
const propose = (a: Actor, caseId: string, travellers: unknown[]) =>
  call(a, 'post', `/agency/cases/${caseId}/endorsements`, {
    travellers,
    idempotencyKey: randomUUID(),
  });
const changes = async (a: Actor, caseId: string) =>
  (await call(a, 'get', `/agency/cases/${caseId}/endorsements`).expect(200))
    .body as AgencyEndorsements;
const home = async (a: Actor, query = '') =>
  (await call(a, 'get', '/agency/workspace' + query).expect(200)).body as AgencyWorkspace;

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
    [ids.agency, 'Agency test agency', 'operator'],
    [ids.otherAgency, 'Agency test other agency', 'operator'],
    [ids.darkAgency, 'Agency test dark agency', 'operator'],
    [ids.traveller, 'Agency test traveller', 'individual'],
  ])
    await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
      id,
      name,
      kind,
    ]);
  for (const [user, tenant, role] of [
    [ids.submitter, ids.agency, 'submitter'],
    [ids.preparer, ids.agency, 'preparer'],
    [ids.otherSubmitter, ids.otherAgency, 'submitter'],
    [ids.darkSubmitter, ids.darkAgency, 'submitter'],
    [ids.customer, ids.traveller, 'customer'],
    [ids.insurer, insurerTenantA, 'insurer'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Agency test user')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
  }
  // The agency flag is on for every tenant here except the dark agency's (and the seeded
  // tourism agency, for its wrong-role check). The insurer queue is on for insurer A.
  for (const [key, tenant] of [
    [flag, ids.agency],
    [flag, ids.otherAgency],
    [flag, ids.traveller],
    [flag, insurerTenantA],
    [flag, '00000000-0000-4000-8000-000000000103'],
    ['insurer.workspace', insurerTenantA],
    // The agency's side of the insurer workspace: its cases show the insurer's own answer.
    ['insurer.workspace', ids.agency],
  ])
    rules.push(
      (
        await db.pool.query(
          'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT (flag_key,tenant_id,role) DO UPDATE SET enabled=true RETURNING id',
          [randomUUID(), key, tenant],
        )
      ).rows[0].id,
    );
  agency = await signIn(ids.submitter);
  preparer = await signIn(ids.preparer);
  otherAgency = await signIn(ids.otherSubmitter);
  darkAgency = await signIn(ids.darkSubmitter);
  customer = await signIn(ids.customer);
  insurer = await signIn(ids.insurer);
  tourism = await signIn('00000000-0000-4000-8000-000000000003');
  security = await signIn('00000000-0000-4000-8000-000000000004');
});
after(async () => {
  if (db) await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [rules]);
  await app?.close();
});

test('agency workspace is dark by default and the travel desk is unchanged', async () => {
  const me = (await call(darkAgency, 'get', '/me').expect(200)).body;
  assert.equal(me.flags[flag], false);
  await call(darkAgency, 'get', '/agency/workspace').expect(404);
  await call(darkAgency, 'post', '/agency/cases', {
    sourceCaseId: randomUUID(),
    startDate: '2026-12-01',
    endDate: '2026-12-02',
  }).expect(404);
  await call(darkAgency, 'post', `/agency/endorsements/${randomUUID()}/apply`, {
    expectedCaseVersion: 1,
    idempotencyKey: randomUUID(),
  }).expect(404);
  // The travel desk still lists, creates and shows group cases as before.
  const created = (await call(darkAgency, 'post', '/cases', groupDraft()).expect(201)).body;
  await call(darkAgency, 'get', '/cases').expect(200);
  const shown = await detail(darkAgency, created.id);
  assert.equal(shown.tourNeedsResubmission, false);
  assert.equal(shown.status, 'DRAFT');
});

test('wrong roles are refused; preparers read but never change', async () => {
  for (const actor of [customer, insurer, tourism]) {
    await call(actor, 'get', '/agency/workspace').expect(403);
    await call(actor, 'get', `/agency/cases/${randomUUID()}/endorsements`).expect(403);
    await call(actor, 'post', `/agency/endorsements/${randomUUID()}/apply`, {
      expectedCaseVersion: 1,
      idempotencyKey: randomUUID(),
    }).expect(403);
    await call(actor, 'post', '/agency/manifest', { csv: 'name' }).expect(403);
  }
  const group = await paidGroup(agency);
  assert.ok((await home(preparer)).items.some((i) => i.id === group.id));
  const view = await changes(preparer, group.id);
  assert.equal(view.blocked, 'ROLE');
  await propose(preparer, group.id, [traveller(9)]).expect(403);
  await call(preparer, 'post', `/agency/endorsements/${randomUUID()}/apply`, {
    expectedCaseVersion: group.version,
    idempotencyKey: randomUUID(),
  }).expect(403);
});

test('agency home: own cases by stage, filters, commission estimate and licence status', async () => {
  const draft = (await call(agency, 'post', '/cases', groupDraft()).expect(201)).body;
  const submitted = await submitInsurance(
    agency,
    (await call(agency, 'post', '/cases', groupDraft()).expect(201)).body,
  );
  const paid = await paidGroup(agency);
  const decided = await paidGroup(agency);
  await insurerDecides(decided.reference, 'accept');
  // Another agency's case never shows here, and this agency's never shows there.
  const foreign = (await call(otherAgency, 'post', '/cases', groupDraft()).expect(201)).body;

  const ws = await home(agency);
  const stageOf = (id: string) => ws.items.find((i) => i.id === id)?.stage;
  assert.equal(stageOf(draft.id), 'draft');
  assert.equal(stageOf(submitted.id), 'submitted');
  assert.equal(stageOf(paid.id), 'paid');
  assert.equal(stageOf(decided.id), 'insurer_decision');
  assert.equal(stageOf(foreign.id), undefined);
  assert.ok(!(await home(otherAgency)).items.some((i) => i.id === draft.id));
  for (const stage of ['draft', 'submitted', 'paid', 'insurer_decision'] as const)
    assert.ok(ws.counts[stage] >= 1, stage);
  assert.equal(
    Object.values(ws.counts).reduce((a, b) => a + b, 0),
    ws.total,
  );
  assert.equal(ws.items.find((i) => i.id === draft.id)?.rosterStatus, 'editable');
  assert.equal(ws.items.find((i) => i.id === paid.id)?.rosterStatus, 'locked');
  assert.equal(ws.items.find((i) => i.id === paid.id)?.travellerCount, 2);

  const drafts = await home(agency, '?stage=draft');
  assert.ok(drafts.items.length >= 1);
  assert.ok(drafts.items.every((i) => i.stage === 'draft'));
  const byReference = await home(agency, '?q=' + paid.reference.slice(-8).toLowerCase());
  assert.deepEqual(
    byReference.items.map((i) => i.id),
    [paid.id],
  );
  await call(agency, 'get', '/agency/workspace?stage=everything').expect(400);

  // Commission: a synthetic estimate per paid case, never a payout.
  const line = ws.commission.lines.find((l) => l.caseId === paid.id)!;
  assert.equal(line.paidAmountMinor, paid.quote.amountMinor);
  assert.equal(line.estimateMinor, Math.floor((paid.quote.amountMinor * 1000) / 10000));
  assert.equal(ws.commission.synthetic, true);
  assert.equal(ws.commission.noMoneyMoves, true);
  assert.ok(!ws.commission.lines.some((l) => l.caseId === draft.id));
  // Licence: a typed number is recorded, never verified.
  assert.equal(ws.licence.status, 'RECORDED_UNVERIFIED');
  assert.equal(ws.licence.companyLicenceEnding, 'ANY');
  assert.ok(!JSON.stringify(ws).includes('TEST-COMPANY'), 'licence number is not repeated');
  assert.ok(!JSON.stringify(ws).includes('TEST-AGY'), 'no document numbers on the dashboard');
});

test('a new group draft copies a saved roster with new dates', async () => {
  const source = (await call(agency, 'post', '/cases', groupDraft()).expect(201)).body;
  const copy = (
    await call(agency, 'post', '/agency/cases', {
      sourceCaseId: source.id,
      startDate: '2027-01-10',
      endDate: '2027-01-12',
    }).expect(201)
  ).body as CaseDetail;
  assert.equal(copy.status, 'DRAFT');
  assert.equal(copy.startDate, '2027-01-10');
  assert.equal(copy.travellerCount, 2);
  assert.deepEqual(copy.payload.itinerary, []);
  assert.equal(insuredHash(copy.payload.travellers), insuredHash(source.payload.travellers));
  assert.notEqual(
    copy.payload.travellers[0].membershipId,
    source.payload.travellers[0].membershipId,
  );
  // Another agency's roster is not found, and dates must be in order.
  await call(otherAgency, 'post', '/agency/cases', {
    sourceCaseId: source.id,
    startDate: '2027-01-10',
    endDate: '2027-01-12',
  }).expect(404);
  await call(agency, 'post', '/agency/cases', {
    sourceCaseId: source.id,
    startDate: '2027-01-12',
    endDate: '2027-01-10',
  }).expect(400);
  // The manifest parser is the travel desk's; nothing is stored.
  const parsed = (
    await call(agency, 'post', '/agency/manifest', {
      csv: 'name,nationality,birthDate,documentNumber\nSpecimen Csv Traveller,LA,1990-01-01,TEST-CSV-1\n',
    }).expect(201)
  ).body;
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.errorCount, 0);
});

test('endorsements: propose, see the insurer answer, apply once as a new case version', async () => {
  const group = await paidGroup(agency);
  const before = await detail(agency, group.id);
  // No change before the insurer accepted the bind.
  assert.equal((await changes(agency, group.id)).blocked, 'BIND_NOT_ACCEPTED');
  await insurerDecides(group.reference, 'accept');
  assert.equal((await changes(agency, group.id)).blocked, null);
  // Other agencies neither read nor change this case.
  await call(otherAgency, 'get', `/agency/cases/${group.id}/endorsements`).expect(404);
  await propose(otherAgency, group.id, [traveller(5)]).expect(404);

  const kept = before.payload.travellers.map(({ membershipId: _m, ...row }) => row);
  // H5: the roster the agency edits from keeps each traveller's gender, so kept rows go back whole.
  assert.ok(
    kept.some((row) => row.gender),
    'fixture roster carries gender',
  );
  assert.deepEqual((await changes(agency, group.id)).travellers, kept);
  // Version 2 is declined with a reason; applying it is refused.
  await propose(agency, group.id, [...kept, traveller(3)]).expect(201);
  await insurerDecides(group.reference, 'decline', 'Synthetic: roster change too late');
  let view = await changes(agency, group.id);
  const declined = view.requests.find((r) => r.setVersion === 2)!;
  assert.equal(declined.status, 'declined');
  assert.equal(declined.reason, 'Synthetic: roster change too late');
  assert.equal(declined.canApply, false);
  await call(agency, 'post', `/agency/endorsements/${declined.id}/apply`, {
    expectedCaseVersion: before.version,
    idempotencyKey: randomUUID(),
  }).expect(409);

  // Version 3 is superseded by version 4 before any decision.
  await propose(agency, group.id, [kept[0], traveller(4)]).expect(201);
  const newcomer = traveller(6);
  await propose(agency, group.id, [kept[0], newcomer]).expect(201);
  view = await changes(agency, group.id);
  assert.equal(view.requests.find((r) => r.setVersion === 3)?.status, 'superseded');
  const v4 = view.requests.find((r) => r.setVersion === 4)!;
  assert.equal(v4.status, 'pending');
  assert.deepEqual(v4.added, [newcomer.name]);
  assert.deepEqual(v4.removed, [kept[1].name]);
  // Pending: not applicable yet.
  const pending = await call(agency, 'post', `/agency/endorsements/${v4.id}/apply`, {
    expectedCaseVersion: before.version,
    idempotencyKey: randomUUID(),
  }).expect(409);
  assert.equal(pending.body.error.code, 'ENDORSEMENT_NOT_ACCEPTED');
  // A referral keeps it open; then the insurer accepts it.
  await insurerDecides(group.reference, 'refer', 'Synthetic: confirm the new traveller');
  assert.equal((await changes(agency, group.id)).requests[0].status, 'referred');
  await insurerDecides(group.reference, 'accept');
  view = await changes(agency, group.id);
  assert.equal(view.requests[0].status, 'accepted');
  assert.equal(view.requests[0].canApply, true);
  // The superseded version 3 can never be applied.
  const stale = await call(
    agency,
    'post',
    `/agency/endorsements/${view.requests.find((r) => r.setVersion === 3)!.id}/apply`,
    { expectedCaseVersion: before.version, idempotencyKey: randomUUID() },
  ).expect(409);
  assert.equal(stale.body.error.code, 'STALE_VERSION');
  // A stale case version is refused.
  const conflict = await call(agency, 'post', `/agency/endorsements/${v4.id}/apply`, {
    expectedCaseVersion: before.version + 1,
    idempotencyKey: randomUUID(),
  }).expect(409);
  assert.equal(conflict.body.error.code, 'VERSION_CONFLICT');
  // Another agency cannot apply it.
  await call(otherAgency, 'post', `/agency/endorsements/${v4.id}/apply`, {
    expectedCaseVersion: before.version,
    idempotencyKey: randomUUID(),
  }).expect(404);

  // Two concurrent applies with different keys: exactly one wins.
  const keys = [randomUUID(), randomUUID()];
  const raced = await Promise.all(
    keys.map((key) =>
      call(agency, 'post', `/agency/endorsements/${v4.id}/apply`, {
        expectedCaseVersion: before.version,
        idempotencyKey: key,
      }),
    ),
  );
  assert.deepEqual(raced.map((r) => r.status).sort(), [201, 409]);
  const winner = raced.findIndex((r) => r.status === 201);
  const won = raced[winner];
  assert.equal(won.body.noCoverage, true);
  assert.equal(won.body.reviewRequired, true);
  assert.equal(won.body.caseVersion, before.version + 1);
  // The same key again returns the same result and changes nothing.
  const again = await call(agency, 'post', `/agency/endorsements/${v4.id}/apply`, {
    expectedCaseVersion: before.version,
    idempotencyKey: keys[winner],
  }).expect(201);
  assert.deepEqual(again.body, won.body);
  // A fresh key is refused: the change is already applied.
  const twice = await call(agency, 'post', `/agency/endorsements/${v4.id}/apply`, {
    expectedCaseVersion: before.version + 1,
    idempotencyKey: randomUUID(),
  }).expect(409);
  assert.equal(twice.body.error.code, 'ALREADY_APPLIED');

  // The case is a new immutable version: new snapshot, hash and roster version, with no
  // quote, payment or bind carried from the paid version.
  const after = await detail(agency, group.id);
  assert.equal(after.version, before.version + 1);
  assert.equal(after.rosterVersion, before.rosterVersion + 1);
  assert.notEqual(after.snapshotId, before.snapshotId);
  assert.equal(won.body.snapshotId, after.snapshotId);
  assert.equal(won.body.insuredHash, insuredHash([kept[0], newcomer]));
  assert.equal(after.travellerCount, 2);
  assert.deepEqual(
    after.payload.travellers.map((t) => t.name),
    [kept[0].name, newcomer.name],
  );
  // The unchanged traveller keeps their membership (and QR identity).
  assert.equal(after.payload.travellers[0].membershipId, before.payload.travellers[0].membershipId);
  assert.deepEqual(after.quotes, []);
  assert.deepEqual(after.payments, []);
  assert.equal(after.bind, null);
  assert.equal(after.insurerTask, null);
  assert.equal(after.insuranceStage, 'NOT_STARTED');
  assert.equal(after.demoBindReady, false);
  assert.ok(after.audit.some((e) => e.action === 'insurer.endorsement.applied.demo'));
  view = await changes(agency, group.id);
  assert.equal(view.requests[0].status, 'applied');
  assert.equal(view.requests[0].canApply, false);
  assert.equal(view.reviewRequired, true);
  assert.equal(view.applied[0].toCaseVersion, after.version);
  // A further change needs a new paid version first.
  assert.equal(view.blocked, 'NOT_BOUND');
  const ws = await home(agency);
  const item = ws.items.find((i) => i.id === group.id)!;
  assert.equal(item.stage, 'submitted');
  assert.equal(item.rosterStatus, 'review_needed');
  // The earlier paid version keeps its synthetic payment for the commission estimate.
  assert.ok(ws.commission.lines.some((l) => l.caseId === group.id));
  // Row-level security: the applied record is visible to the agency only.
  const visible = async (actor: Actor) =>
    db.tx(
      { userId: actor === insurer ? ids.insurer : ids.otherSubmitter, tenantId: actor.tenant },
      async (c) =>
        Number(
          (
            await c.query('SELECT count(*) FROM agency_endorsement_applications WHERE case_id=$1', [
              group.id,
            ])
          ).rows[0].count,
        ),
    );
  assert.equal(await visible(insurer), 0);
  assert.equal(await visible(otherAgency), 0);
  assert.equal(
    await db.tx({ userId: ids.submitter, tenantId: ids.agency }, async (c) =>
      Number(
        (
          await c.query('SELECT count(*) FROM agency_endorsement_applications WHERE case_id=$1', [
            group.id,
          ])
        ).rows[0].count,
      ),
    ),
    1,
  );
});

test('RLS refuses an applied record for an undecided request, even from a submitter', async () => {
  const group = await paidGroup(agency);
  await insurerDecides(group.reference, 'accept');
  const proposed = (await propose(agency, group.id, [traveller(7)]).expect(201)).body;
  const current = await detail(agency, group.id);
  // Written straight to the database as the runtime role: the policy, not the API, refuses.
  await assert.rejects(
    db.tx({ userId: ids.submitter, tenantId: ids.agency }, (c) =>
      c.query(
        `INSERT INTO agency_endorsement_applications(id,endorsement_id,task_id,case_id,tenant_id,
          from_snapshot,to_snapshot,from_case_version,to_case_version,insured_hash,idempotency_key,
          request_hash,applied_by) VALUES($1,$2,$3,$4,$5,$6,$10,1,2,$7,$8,'x',$9)`,
        [
          randomUUID(),
          proposed.id,
          proposed.taskId,
          group.id,
          ids.agency,
          current.snapshotId,
          proposed.insuredHash,
          randomUUID(),
          ids.submitter,
          randomUUID(),
        ],
      ),
    ),
    /row-level security/,
  );
});

test('an applied change to a TeleTour group needs a new TeleTour review before any bind', async () => {
  const created = (await call(agency, 'post', '/cases', groupDraft()).expect(201)).body;
  const toured = (
    await call(agency, 'post', `/cases/${created.id}/teletour`, {
      expectedVersion: 0,
      idempotencyKey: randomUUID(),
      attested: true,
      // A planned entry checkpoint, so the approval feeds the border list (ADR-081).
      payload: { ...tourPayload(created), entryPoint: wattay.en, entryBorder: wattay },
    }).expect(201)
  ).body as CaseDetail;
  const insurance = await submitInsurance(agency, toured);
  const quote = await pay(agency, insurance.id);
  const decision = {
    snapshotHash: toured.tour!.snapshotHash,
    outcome: 'DEMO_APPROVED',
    reason: 'Synthetic reviewed permit',
  };
  await call(tourism, 'post', `/reviews/${toured.tour!.snapshotId}/decisions`, decision).expect(
    201,
  );
  await call(security, 'post', `/reviews/${toured.tour!.snapshotId}/decisions`, decision).expect(
    201,
  );
  // The insurer sees the approved TeleTour version, and its response clock starts at that
  // approval, not at payment (UX test finding 4).
  const fed = async () =>
    (
      await db.pool.query<{ revoked: boolean }>(
        'SELECT revoked FROM border_arrivals WHERE source_case_id=$1',
        [insurance.id],
      )
    ).rows;
  assert.ok((await fed()).length > 0 && (await fed()).every((row) => !row.revoked));
  const waiting = (await insurerQueue()).items.find(
    (i) => i.caseReference === insurance.reference && i.setVersion === 1,
  )!;
  assert.equal(waiting.teletour.state, 'APPROVED');
  assert.equal(waiting.teletour.version, 1);
  assert.ok(waiting.teletour.approvedAt);
  assert.ok(waiting.clockStartsAt && waiting.clockStartsAt >= waiting.receivedAt);
  // Insurer A answers in its workspace first; the agency then records that answer.
  await insurerDecides(insurance.reference, 'accept');
  await call(agency, 'post', `/cases/${insurance.id}/simulate-bind`, {
    quoteId: quote.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(201);
  const bound = await detail(agency, insurance.id);
  assert.equal(bound.bind?.status, 'SIMULATED_CONFIRMED');
  assert.equal(bound.tourNeedsResubmission, false);
  // ADR-094: the owner heard of the insurer's acceptance and of the demo ePolicy issue.
  const told = (
    await db.pool.query(
      'SELECT n.kind FROM notifications n JOIN cases c ON c.id=n.case_id AND c.owner_id=n.user_id WHERE n.case_id=$1',
      [insurance.id],
    )
  ).rows.map((r) => r.kind as string);
  assert.ok(told.includes('bind.accepted'));
  assert.ok(told.includes('policy.issued'));
  // Without an applied change an approved TeleTour version stays frozen.
  await call(agency, 'post', `/cases/${insurance.id}/teletour`, {
    expectedVersion: 1,
    idempotencyKey: randomUUID(),
    attested: true,
    payload: tourPayload(bound),
  }).expect(409);

  const kept = bound.payload.travellers.map(({ membershipId: _m, ...row }) => row);
  await propose(agency, insurance.id, [...kept, traveller(8)]).expect(201);
  await insurerDecides(bound.reference, 'accept');
  const request = (await changes(agency, insurance.id)).requests[0];
  await call(agency, 'post', `/agency/endorsements/${request.id}/apply`, {
    expectedCaseVersion: bound.version,
    idempotencyKey: randomUUID(),
  }).expect(201);

  const amended = await detail(agency, insurance.id);
  assert.equal(amended.tourNeedsResubmission, true);
  // The approval was for the old roster: its border rows are withdrawn (ADR-081).
  assert.ok((await fed()).every((row) => row.revoked));
  assert.equal(amended.demoBindReady, false, 'the old TeleTour approval is never reused');
  assert.equal(amended.bind, null, 'the old bind is never reused');
  assert.equal(amended.travellerCount, 3);
  // A new TeleTour version for the new roster goes back to review.
  const resubmitted = (
    await call(agency, 'post', `/cases/${insurance.id}/teletour`, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      attested: true,
      payload: { ...tourPayload(amended), entryPoint: wattay.en, entryBorder: wattay },
    }).expect(201)
  ).body as CaseDetail;
  assert.equal(resubmitted.tour?.version, 2);
  assert.equal(resubmitted.tour?.status, 'TOURISM_REVIEW');
  // ADR-103 (scenario gap G1): the premium paid for the earlier roster is credit, so the
  // re-paid group is charged only for the person added, never the whole group again.
  assert.deepEqual(amended.credit, {
    heldMinor: quote.amountMinor,
    currency: 'LAK',
  });
  // Paid again (synthetic), the new version still cannot bind until that review approves it.
  const quote2 = await pay(agency, insurance.id);
  const repaid = (await detail(agency, insurance.id)).payments[0];
  assert.equal(repaid.amountMinor, quote2.amountMinor);
  assert.equal(repaid.creditMinor, quote.amountMinor);
  assert.equal(repaid.chargeMinor, quote2.amountMinor - quote.amountMinor);
  assert.equal(repaid.refundMinor, 0);
  const commission = (await home(agency)).commission.lines.find((l) => l.caseId === insurance.id)!;
  assert.equal(commission.paidAmountMinor, quote2.amountMinor, 'commission on the net paid');
  const refused = await call(agency, 'post', `/cases/${insurance.id}/simulate-bind`, {
    quoteId: quote2.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(409);
  assert.equal(refused.body.error.code, 'PERMIT_REVIEW_REQUIRED');
  assert.equal(resubmitted.tourNeedsResubmission, false);
});

test('the insurer’s workspace answer drives the agency case; the agency cannot pick another', async () => {
  // A TeleTour-approved, paid group case whose insurer (A) has `insurer.workspace` on.
  const created = (await call(agency, 'post', '/cases', groupDraft()).expect(201)).body;
  const toured = (
    await call(agency, 'post', `/cases/${created.id}/teletour`, {
      expectedVersion: 0,
      idempotencyKey: randomUUID(),
      attested: true,
      payload: tourPayload(created),
    }).expect(201)
  ).body as CaseDetail;
  const insurance = await submitInsurance(agency, toured);
  const quote = await pay(agency, insurance.id);
  for (const officer of [tourism, security])
    await call(officer, 'post', `/reviews/${toured.tour!.snapshotId}/decisions`, {
      snapshotHash: toured.tour!.snapshotHash,
      outcome: 'DEMO_APPROVED',
      reason: 'Synthetic reviewed permit',
    }).expect(201);
  const bind = (outcome: string) =>
    call(agency, 'post', `/cases/${insurance.id}/simulate-bind`, {
      quoteId: quote.id,
      idempotencyKey: randomUUID(),
      outcome,
    });

  // Before the insurer answers, the case says the insurer decides and the agency cannot.
  const waiting = await detail(agency, insurance.id);
  assert.equal(waiting.demoBindReady, true);
  assert.deepEqual(waiting.insurerTask, {
    status: 'PRE_REVIEW_DEMO',
    insurerDecides: true,
    decidedAt: null,
    reason: null,
  });
  for (const outcome of ['confirm', 'decline', 'unknown']) {
    const refused = await bind(outcome).expect(409);
    assert.equal(refused.body.error.code, 'INSURER_DECISION_PENDING');
  }

  // A referral reaches the case with the insurer's note; the agency still waits.
  await insurerDecides(insurance.reference, 'refer', 'Synthetic: confirm the guide licence');
  const referred = await detail(agency, insurance.id);
  assert.equal(referred.insurerTask?.status, 'REFERRED_DEMO');
  assert.equal(referred.insurerTask?.reason, 'Synthetic: confirm the guide licence');
  assert.equal((await bind('confirm').expect(409)).body.error.code, 'INSURER_DECISION_PENDING');

  // The insurer accepts: the case shows it at once, and only that answer can be recorded.
  await insurerDecides(insurance.reference, 'accept');
  const accepted = await detail(agency, insurance.id);
  assert.equal(accepted.insurerTask?.status, 'ACCEPTED_DEMO');
  assert.ok(accepted.insurerTask?.decidedAt);
  assert.equal(accepted.insurerTask?.reason, null);
  assert.equal(accepted.bind, null, 'nothing is bound until the agency records the answer');
  for (const outcome of ['decline', 'unknown']) {
    const refused = await bind(outcome).expect(409);
    assert.equal(refused.body.error.code, 'INSURER_DECIDED');
  }
  await bind('confirm').expect(201);
  const recorded = await detail(agency, insurance.id);
  assert.equal(recorded.bind?.status, 'SIMULATED_CONFIRMED');
  assert.equal(recorded.status, 'DEMO_COMPLETE');
  const actions = recorded.audit.map((event) => event.action);
  assert.ok(actions.includes('insurer.accepted_demo'), actions.join());
  assert.ok(actions.includes('bind.simulated_confirmed'), actions.join());
  // Still a demonstration: no other agency reads the insurer's answer.
  await call(otherAgency, 'get', `/cases/${insurance.id}`).expect(404);
});

test('issue after payment: delegated demo bind at payment, groups at TeleTour approval', async () => {
  // `bind.delegated` (migration 059) for the other agency and the traveller tenant only; the
  // insurer workspace is on for the other agency too, so the old gate would otherwise wait.
  const own: string[] = [];
  for (const [key, tenant] of [
    ['bind.delegated', ids.otherAgency],
    ['bind.delegated', ids.traveller],
    ['insurer.workspace', ids.otherAgency],
  ])
    own.push(
      (
        await db.pool.query(
          'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT (flag_key,tenant_id,role) DO UPDATE SET enabled=true RETURNING id',
          [randomUUID(), key, tenant],
        )
      ).rows[0].id,
    );
  try {
    // An individual trip: issued as soon as the payment succeeds.
    const solo = (
      await call(customer, 'post', '/cases', {
        ...groupDraft([traveller(31)]),
        kind: 'individual',
        itinerary: [],
        companyLicence: undefined,
        guideLicence: undefined,
      }).expect(201)
    ).body as CaseDetail;
    await submitInsurance(customer, solo);
    await pay(customer, solo.id);
    const soloDone = await detail(customer, solo.id);
    // D1 (12 Dec 2026): issued, but never "insurer confirmed" before the insurer reviews it.
    assert.deepEqual(soloDone.bind, {
      status: 'SIMULATED_CONFIRMED',
      authority: 'delegated_demo',
      review: 'PENDING',
    });
    assert.equal(soloDone.insuranceStage, 'DELEGATED_REVIEW_PENDING');
    assert.ok(soloDone.verification.length > 0, 'traveller QR issued with the ePolicy');
    // UX test N3: eTravel issued it, after the payment; the traveller is not shown as issuer.
    const soloIssue = soloDone.audit.find((e) => e.action === delegatedIssueAction);
    assert.equal(soloIssue?.actor, 'eTravel · delegated issue');
    assert.equal(soloIssue?.systemTrigger, 'payment');
    // The payment itself stays the traveller's own action.
    assert.ok(
      soloDone.audit.some((e) => e.action !== delegatedIssueAction && !e.systemTrigger),
      'person actions keep their actor',
    );
    // The wallet card says it was a delegated issue, so the app shows the delegated wording.
    const soloCard = (await call(customer, 'get', '/wallet').expect(200)).body.cards.find(
      (card: { caseId: string }) => card.caseId === solo.id,
    );
    assert.equal(soloCard.bindAuthority, 'delegated_demo');
    assert.equal(soloCard.insurerReview, 'PENDING');
    assert.equal(soloCard.ePolicyStatus, 'EPOLICY_ISSUED_DEMO');
    assert.equal(soloCard.synthetic, true);
    // Owner decision 15 Dec 2026 (migration 084): the chosen insurer reviews it after issue,
    // on arrival, with no TeleTour to wait for. Only that insurer's tenant holds the task.
    const soloItem = (await insurerQueue()).items.find((i) => i.caseReference === solo.reference);
    assert.equal(soloItem?.tripKind, 'individual');
    assert.equal(soloItem?.delegatedIssue, true);
    assert.equal(soloItem?.clockStartsAt, soloItem?.receivedAt, 'decidable on arrival');
    const soloTask = (
      await db.pool.query(
        'SELECT t.insurer_tenant_id::text AS tenant,tt.province_id FROM insurer_tasks t JOIN insurer_task_trips tt ON tt.task_id=t.id WHERE t.case_id=$1',
        [solo.id],
      )
    ).rows;
    assert.equal(soloTask.length, 1, 'one review task');
    assert.equal(soloTask[0].tenant, insurer.tenant, 'routed to the quoted insurer');
    // Already counted from individual_policy_trips (migration 063); no second count.
    assert.equal(soloTask[0].province_id, null);
    await insurerDecides(solo.reference, 'accept');
    const soloReviewed = await detail(customer, solo.id);
    assert.equal(soloReviewed.bind?.review, 'ACCEPTED');
    assert.equal(soloReviewed.insuranceStage, 'INSURER_CONFIRMED_DEMO');

    // A group paid before its TeleTour approval waits; the last approval issues it.
    const created = (await call(otherAgency, 'post', '/cases', groupDraft()).expect(201))
      .body as CaseDetail;
    const toured = (
      await call(otherAgency, 'post', `/cases/${created.id}/teletour`, {
        expectedVersion: 0,
        idempotencyKey: randomUUID(),
        attested: true,
        payload: tourPayload(created),
      }).expect(201)
    ).body as CaseDetail;
    const insurance = await submitInsurance(otherAgency, toured);
    const quote = await pay(otherAgency, insurance.id);
    const waiting = await detail(otherAgency, insurance.id);
    assert.equal(waiting.bind, null);
    const queued = (await insurerQueue()).items.find(
      (i) => i.caseReference === insurance.reference,
    );
    assert.equal(queued?.delegatedIssue, false, 'not issued before the TeleTour approval');
    assert.equal(
      waiting.insurerTask?.insurerDecides,
      false,
      'the agency never waits for the insurer',
    );
    const decision = {
      snapshotHash: toured.tour!.snapshotHash,
      outcome: 'DEMO_APPROVED',
      reason: 'Synthetic reviewed permit',
    };
    await call(tourism, 'post', `/reviews/${toured.tour!.snapshotId}/decisions`, decision).expect(
      201,
    );
    assert.equal((await detail(otherAgency, insurance.id)).bind, null, 'one stage is not enough');
    await call(security, 'post', `/reviews/${toured.tour!.snapshotId}/decisions`, decision).expect(
      201,
    );
    const issued = await detail(otherAgency, insurance.id);
    assert.deepEqual(issued.bind, {
      status: 'SIMULATED_CONFIRMED',
      authority: 'delegated_demo',
      review: 'PENDING',
    });
    assert.equal(issued.insuranceStage, 'DELEGATED_REVIEW_PENDING');
    const token = issued.verification[0].token;
    const verifyNow = async () =>
      (await call(otherAgency, 'post', '/verification/check', { token }).expect(201)).body;
    assert.equal((await verifyNow()).insurance.status, 'DELEGATED_REVIEW_PENDING');
    // The insurer sees the delegated issue (migration 064) and reviews after it.
    const review = (await insurerQueue()).items.find(
      (i) => i.caseReference === insurance.reference,
    );
    assert.equal(review?.delegatedIssue, true);
    assert.equal(review?.decision, null);
    // Only a member of the task's insurer tenant gets an answer; the agency gets none.
    await db.tx({ userId: ids.otherSubmitter, tenantId: ids.otherAgency }, async (c) =>
      assert.equal(
        (await c.query('SELECT * FROM insurer_task_delegated($1::uuid[])', [[review!.taskId]]))
          .rowCount,
        0,
      ),
    );
    assert.ok(issued.verification.length >= 2);
    // UX test N3: issued by eTravel at the TeleTour approval, not by the submitter.
    const groupIssue = issued.audit.find((e) => e.action === delegatedIssueAction);
    assert.equal(groupIssue?.actor, 'eTravel · delegated issue');
    assert.equal(groupIssue?.systemTrigger, 'teletour_approval');
    const page = (
      await call(otherAgency, 'get', `/cases/${insurance.id}/audit?group=insurance`).expect(200)
    ).body as AuditPage;
    assert.equal(
      page.items.find((e) => e.action === delegatedIssueAction)?.systemTrigger,
      'teletour_approval',
    );
    // A referral is not an answer: still pending. Then the insurer accepts after issue.
    await insurerDecides(insurance.reference, 'refer', 'Synthetic: confirm the guide licence');
    assert.equal((await detail(otherAgency, insurance.id)).bind?.review, 'PENDING');
    await insurerDecides(insurance.reference, 'accept');
    const confirmed = await detail(otherAgency, insurance.id);
    assert.equal(confirmed.bind?.review, 'ACCEPTED');
    assert.equal(confirmed.insuranceStage, 'INSURER_CONFIRMED_DEMO');
    assert.equal((await verifyNow()).insurance.status, 'DEMO_CONFIRMED');
    // A repeated bind request returns the issued one; nothing is recorded twice.
    await call(otherAgency, 'post', `/cases/${insurance.id}/simulate-bind`, {
      quoteId: quote.id,
      idempotencyKey: randomUUID(),
      outcome: 'decline',
    }).expect(201);
    assert.equal(
      (
        await db.pool.query('SELECT count(*)::int AS n FROM bind_attempts WHERE case_id=$1', [
          insurance.id,
        ])
      ).rows[0].n,
      1,
    );
    // The scope function answers only a reviewer holding a grant on the approved version.
    await db.tx({ userId: ids.otherSubmitter, tenantId: ids.otherAgency }, async (c) =>
      assert.equal(
        (await c.query('SELECT * FROM delegated_bind_scope($1)', [toured.tour!.snapshotId]))
          .rowCount,
        0,
      ),
    );
  } finally {
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [own]);
  }
});
