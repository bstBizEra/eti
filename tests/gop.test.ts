// Hospital guarantee of payment (ADR-042, migration 036): flag gate, role and tenant scope,
// three separate state machines, SLA from the active gop_thresholds rule version, the
// traveller's status-only view and runtime-role (RLS) negatives. Synthetic data only.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { onStartDay } from './fixtureClock.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { vientianeDate } from '../server/support.js';
import { createDraft, decide, editDraft, submitDraft } from '../server/rules.js';
import type { Context } from '../shared/contracts.js';
import { syntheticRuleDefaults } from '../shared/rules.js';
import { gopReviewTier, gopSlaHours, type GopRequest } from '../shared/gop.js';

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const capitalHospital = user(2101);
// Dedicated synthetic hospital accounts, so this file never shares a flag rule or lookup
// count with tests/hospital-portal.test.ts (test files run in parallel).
const keoId = user(3601),
  keoTenant = user(3600),
  vanhId = user(3611),
  vanhTenant = user(3610);
const operations = user(2900);
const hour = 3_600_000;

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  for (const [id, tenant, facility, name] of [
    [keoId, keoTenant, capitalHospital, 'GOP test desk A (sample)'],
    [vanhId, vanhTenant, user(2103), 'GOP test desk B (sample)'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3) ON CONFLICT DO NOTHING",
      [id, id, name],
    );
    await db.pool.query(
      "INSERT INTO organisations(id,name,kind) VALUES($1,$2,'hospital') ON CONFLICT DO NOTHING",
      [tenant, name],
    );
    await db.pool.query(
      "INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'hospital') ON CONFLICT DO NOTHING",
      [id, tenant],
    );
    await db.pool.query(
      'INSERT INTO facility_staff(user_id,tenant_id,facility_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [id, tenant, facility],
    );
  }
});
after(async () => {
  await app?.close();
});

type Actor = Awaited<ReturnType<typeof actor>>;
async function actor(id: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId: id }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf as string, tenant: body.tenantId as string, me: body };
}
const send = (a: Actor, path: string, body: unknown = {}) =>
  a.agent
    .post('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);
const get = (a: Actor, path: string) => a.agent.get('/api/v1' + path);

/** A paid individual trip of `owner` with insurer `insurerId` and its traveller QR. */
async function paidTrip(
  owner: Actor,
  insurerId = 'demo-b',
  startDate = day(-5),
  endDate = day(14),
) {
  const created = (
    await send(owner, '/cases', {
      kind: 'individual',
      destination: 'Luang Prabang',
      startDate,
      endDate,
      travellers: [
        {
          name: 'Synthetic Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-' + randomUUID().slice(0, 8),
        },
      ],
      itinerary: [],
    }).expect(201)
  ).body;
  // Bought on the start day: cover cannot start in the past (H1).
  const c = (
    await onStartDay(app, created.startDate, () =>
      send(owner, `/cases/${created.id}/submit`, {
        expectedVersion: created.version,
        idempotencyKey: randomUUID(),
        attested: true,
      }).expect(201),
    )
  ).body;
  const q = (
    await send(owner, `/cases/${c.id}/quotes`, { productId: 'gold-demo', insurerId }).expect(201)
  ).body.quotes[0];
  await send(owner, `/quotes/${q.id}/accept`, {
    termsVersion: q.termsVersion,
    accepted: true,
  }).expect(201);
  const p = (
    await send(owner, `/quotes/${q.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await send(owner, `/payments/${p.id}/simulate`, { outcome: 'success' }).expect(201);
  await send(owner, `/cases/${c.id}/simulate-bind`, {
    quoteId: q.id,
    idempotencyKey: randomUUID(),
    outcome: 'confirm',
  }).expect(201);
  const token = (await get(owner, `/cases/${c.id}`).expect(200)).body.verification[0]
    .token as string;
  return { caseId: c.id as string, reference: c.reference as string, token };
}

const flagIds: string[] = [];
async function flagOn(flag: string, tenants: string[]) {
  for (const tenant of tenants) {
    const id = randomUUID();
    flagIds.push(id);
    await db.pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING',
      [id, flag, tenant],
    );
  }
}
async function flagsOff() {
  await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [flagIds]);
  flagIds.length = 0;
}

async function check(h: Actor, token: string) {
  return (
    await send(h, '/hospital/cover-checks', {
      facilityId: capitalHospital,
      reference: token,
      purpose: 'admission',
    }).expect(201)
  ).body.checkId as string;
}
const today = () => vientianeDate(new Date());
/** A Vientiane calendar day `offset` days from today, as the API compares dates. */
const day = (offset: number) => {
  const d = new Date(today() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const gopBody = (checkId: string, extra: Record<string, unknown> = {}) => ({
  checkId,
  admissionDate: today(),
  urgency: 'planned',
  category: 'acute_illness',
  estimatedCostMinor: 2_500_000_000,
  documents: [{ kind: 'admission_note', referenceLabel: 'ADM-SAMPLE-7' }],
  submit: true,
  idempotencyKey: randomUUID(),
  ...extra,
});

test('GOP is dark by default: every route 404 with the flag off', async () => {
  const keo = await actor(keoId),
    insurerB = await actor(user(9)),
    traveller = await actor(user(1));
  // The hospital portal alone is not enough: `gop` is off.
  await flagOn('portal.hospital', [keoTenant]);
  try {
    assert.equal(keo.me.flags.gop, false);
    await get(keo, '/hospital/gop').expect(404);
    await send(keo, '/hospital/gop', {}).expect(404);
    await get(insurerB, '/insurer/gop').expect(404);
    await send(insurerB, `/insurer/gop/${randomUUID()}/decision`, {}).expect(404);
    await get(traveller, `/cases/${randomUUID()}/gop`).expect(404);
  } finally {
    await flagsOff();
  }
});

test('GOP lifecycle: scoped reads, info request, decision, invoice, synthetic reconciliation', async () => {
  const traveller = await actor(user(1)),
    otherTraveller = await actor(user(6)),
    keo = await actor(keoId),
    vanh = await actor(vanhId),
    insurerA = await actor(user(8)),
    insurerB = await actor(user(9)),
    agency = await actor(user(2)),
    tourism = await actor(user(3)),
    gov = await actor(user(13)),
    border = await actor(user(14));
  const trip = await paidTrip(traveller);
  // `portal.hospital` only for this file's own hospital tenants (other files own the rest);
  // other roles are refused by the flag (404) or the role check (403) on hospital routes.
  await flagOn('portal.hospital', [keoTenant, vanhTenant]);
  await flagOn('gop', [
    keoTenant,
    vanhTenant,
    insurerA.tenant,
    insurerB.tenant,
    traveller.tenant,
    otherTraveller.tenant,
    agency.tenant,
    tourism.tenant,
    gov.tenant,
    border.tenant,
  ]);
  try {
    const checkId = await check(keo, trip.token);
    // Refusals: medical or identity detail in a document label, dates, extra fields,
    // another hospital's lookup, a missing lookup.
    for (const [bad, code] of [
      [{ documents: [{ kind: 'other', referenceLabel: 'Suspected fracture' }] }, 'NOTE_MEDICAL'],
      [{ documents: [{ kind: 'other', referenceLabel: 'Passport P1234567' }] }, 'NOTE_IDENTITY'],
      [{ admissionDate: '2099-01-01' }, 'ADMISSION_DATE'],
      // Inside the 30-day window but before the trip (and its cover) started.
      [{ admissionDate: day(-10) }, 'ADMISSION_OUTSIDE_TRIP'],
      [{ diagnosis: 'free text' }, 'VALIDATION_ERROR'],
      [{ category: 'cancer' }, 'VALIDATION_ERROR'],
      [{ estimatedCostMinor: 99 }, 'VALIDATION_ERROR'],
    ] as const)
      await send(keo, '/hospital/gop', gopBody(checkId, bad))
        .expect(400)
        .expect(({ body }) => assert.equal(body.error.code, code));
    await send(vanh, '/hospital/gop', gopBody(checkId))
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'CHECK_REQUIRED'));
    // Network rule (migration 058): the seed marks the sample Capital Hospital in every demo
    // network, not the Provincial one. The cover card shows the package benefits and the
    // network answer; out of network, no guarantee: the traveller pays and claims later.
    const inNetwork = (
      await send(keo, '/hospital/cover-checks', {
        facilityId: capitalHospital,
        reference: trip.token,
        purpose: 'admission',
      }).expect(201)
    ).body;
    assert.equal(inNetwork.card.package.inNetwork, true);
    assert.equal(inNetwork.card.package.name, 'Gold');
    assert.ok(inNetwork.card.package.benefits.length > 0);
    const outside = (
      await send(vanh, '/hospital/cover-checks', {
        facilityId: user(2103),
        reference: trip.token,
        purpose: 'admission',
      }).expect(201)
    ).body;
    assert.equal(outside.card.package.inNetwork, false);
    await send(vanh, '/hospital/gop', gopBody(outside.checkId))
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'NOT_IN_NETWORK'));
    // The check kept the trip dates it showed (migration 046), readable to Keo's desk only;
    // the runtime role cannot add a second copy, forge one for another actor, or change it.
    await db.tx({ userId: keoId, tenantId: keoTenant }, async (c) => {
      const kept = (
        await c.query(
          "SELECT to_char(start_date,'YYYY-MM-DD') AS s,to_char(end_date,'YYYY-MM-DD') AS e FROM hospital_cover_check_trips WHERE check_id=$1",
          [checkId],
        )
      ).rows;
      assert.deepEqual(kept, [{ s: day(-5), e: day(14) }]);
      await c.query('SAVEPOINT trip');
      await assert.rejects(
        c.query(
          'INSERT INTO hospital_cover_check_trips(check_id,tenant_id,start_date,end_date) VALUES($1,$2,$3,$4)',
          [checkId, keoTenant, day(-30), day(30)],
        ),
        /duplicate key/,
      );
      await c.query('ROLLBACK TO SAVEPOINT trip');
      await assert.rejects(
        c.query('UPDATE hospital_cover_check_trips SET start_date=$2 WHERE check_id=$1', [
          checkId,
          day(-30),
        ]),
        /permission denied/,
      );
    });
    await db.tx({ userId: vanhId, tenantId: vanhTenant }, async (c) => {
      assert.equal(
        (await c.query('SELECT 1 FROM hospital_cover_check_trips WHERE check_id=$1', [checkId]))
          .rowCount,
        0,
      );
      await assert.rejects(
        c.query(
          'INSERT INTO hospital_cover_check_trips(check_id,tenant_id,start_date,end_date) VALUES($1,$2,$3,$4)',
          [checkId, vanhTenant, day(-30), day(30)],
        ),
        /row-level security/,
      );
    });
    await assert.rejects(
      db.pool.query('DELETE FROM hospital_cover_check_trips WHERE check_id=$1', [checkId]),
      /Immutable/,
    );

    // Draft first, then submit: the synthetic default rule (no approved version yet).
    const key = randomUUID();
    const draft = (
      await send(
        keo,
        '/hospital/gop',
        gopBody(checkId, { submit: false, idempotencyKey: key }),
      ).expect(201)
    ).body as GopRequest;
    assert.equal(draft.requestStatus, 'draft');
    assert.equal(draft.sla.state, 'not_submitted');
    assert.equal(draft.synthetic, true);
    assert.equal(draft.notAGuarantee, true);
    // Idempotent per key; different input under the same key is a conflict.
    assert.equal(
      (
        await send(
          keo,
          '/hospital/gop',
          gopBody(checkId, { submit: false, idempotencyKey: key }),
        ).expect(200)
      ).body.id,
      draft.id,
    );
    await send(
      keo,
      '/hospital/gop',
      gopBody(checkId, { submit: false, idempotencyKey: key, urgency: 'emergency' }),
    )
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'IDEMPOTENCY_CONFLICT'));
    // The insurer cannot see a draft.
    assert.ok(
      !(await get(insurerB, '/insurer/gop').expect(200)).body.items.some(
        (g: GopRequest) => g.id === draft.id,
      ),
    );
    await get(insurerB, `/insurer/gop/${draft.id}`).expect(404);

    const submitted = (await send(keo, `/hospital/gop/${draft.id}/submit`).expect(201))
      .body as GopRequest;
    assert.equal(submitted.requestStatus, 'submitted');
    assert.equal(submitted.decisionStatus, 'pending');
    assert.equal(submitted.invoiceStatus, 'none');
    assert.equal(submitted.sla.ruleSource, 'synthetic_default');
    assert.equal(submitted.sla.ruleVersionId, null);
    assert.equal(submitted.sla.hours, 24);
    assert.equal(submitted.sla.state, 'running');
    assert.equal(submitted.reviewTier, 'review'); // LAK 25 000 000: between 10 and 100 million
    assert.equal(Date.parse(submitted.sla.dueAt!) - Date.parse(submitted.submittedAt!), 24 * hour);
    await send(keo, `/hospital/gop/${draft.id}/submit`)
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'NOT_DRAFT'));

    // Scope: hospital B, insurer A and every other role see nothing.
    assert.ok(
      !(await get(vanh, '/hospital/gop').expect(200)).body.items.some(
        (g: GopRequest) => g.id === draft.id,
      ),
    );
    await send(vanh, `/hospital/gop/${draft.id}/withdraw`).expect(404);
    assert.ok(
      !(await get(insurerA, '/insurer/gop').expect(200)).body.items.some(
        (g: GopRequest) => g.id === draft.id,
      ),
    );
    await get(insurerA, `/insurer/gop/${draft.id}`).expect(404);
    await send(insurerA, `/insurer/gop/${draft.id}/decision`, { outcome: 'approved' }).expect(404);
    for (const other of [agency, tourism, gov, border, traveller, insurerB]) {
      const res = await get(other, '/hospital/gop');
      assert.ok([403, 404].includes(res.status), `${res.status} for /hospital/gop`);
      assert.ok(!JSON.stringify(res.body).includes(draft.id));
    }
    for (const other of [agency, tourism, gov, border, traveller])
      await get(other, '/insurer/gop').expect(403);
    for (const other of [agency, tourism, gov, border, keo, insurerB])
      await get(other, `/cases/${trip.caseId}/gop`).expect(403);
    await get(keo, '/insurer/gop').expect(403);

    // Runtime role (RLS): hospital B, insurer A and the traveller read no row.
    for (const [userId, tenantId] of [
      [vanhId, vanhTenant],
      [user(8), insurerA.tenant],
      [user(1), traveller.tenant],
      [user(2), agency.tenant],
    ])
      await db.tx({ userId, tenantId }, async (c) => {
        for (const table of ['gop_requests', 'gop_events'])
          assert.equal(
            (
              await c.query(
                `SELECT 1 FROM ${table} WHERE ${table === 'gop_requests' ? 'id' : 'gop_id'}=$1`,
                [draft.id],
              )
            ).rowCount,
            0,
            `${userId} reads ${table}`,
          );
        assert.equal(
          (
            await c.query("UPDATE gop_requests SET decision_status='declined' WHERE id=$1", [
              draft.id,
            ])
          ).rowCount,
          0,
        );
      });

    // The routed insurer (B) sees it with the timer, the category and the estimate.
    const queue = (await get(insurerB, '/insurer/gop').expect(200)).body;
    const item = queue.items.find((g: GopRequest) => g.id === draft.id) as GopRequest;
    assert.ok(item);
    assert.equal(item.sla.dueAt, submitted.sla.dueAt);
    assert.equal(item.category, 'acute_illness');
    assert.equal(item.estimatedCostMinor, 2_500_000_000);
    assert.deepEqual(
      item.documents.map((d) => [d.kind, d.referenceLabel]),
      [['admission_note', 'ADM-SAMPLE-7']],
    );
    const queueText = JSON.stringify(queue);
    for (const secret of ['Synthetic Traveller', trip.reference, trip.caseId])
      assert.ok(!queueText.includes(secret), `insurer queue leaks ${secret}`);

    // Info request pauses the insurer clock; deciding is refused until the hospital replies.
    await send(insurerB, `/insurer/gop/${draft.id}/info-request`, { message: 'Passport P1234567' })
      .expect(400)
      .expect(({ body }) => assert.equal(body.error.code, 'NOTE_IDENTITY'));
    const asked = (
      await send(insurerB, `/insurer/gop/${draft.id}/info-request`, {
        message: 'Please attach the cost estimate.',
      }).expect(201)
    ).body as GopRequest;
    assert.equal(asked.requestStatus, 'info_requested');
    assert.equal(asked.sla.state, 'waiting_hospital');
    await send(insurerB, `/insurer/gop/${draft.id}/decision`, { outcome: 'approved' })
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'AWAITING_HOSPITAL'));
    const replied = (
      await send(keo, `/hospital/gop/${draft.id}/reply`, {
        message: 'Estimate attached.',
        documents: [{ kind: 'cost_estimate', referenceLabel: 'EST-SAMPLE-1' }],
      }).expect(201)
    ).body as GopRequest;
    assert.equal(replied.requestStatus, 'resubmitted');
    assert.equal(replied.sla.hours, 24);
    assert.ok(Date.parse(replied.sla.dueAt!) >= Date.parse(submitted.sla.dueAt!));
    assert.deepEqual(
      replied.events.filter((e) => e.kind === 'message').map((e) => [e.side, e.message]),
      [
        ['insurer', 'Please attach the cost estimate.'],
        ['hospital', 'Estimate attached.'],
      ],
    );
    // Messages are sealed at rest.
    const sealed = (
      await db.pool.query("SELECT note_cipher FROM gop_events WHERE gop_id=$1 AND kind='message'", [
        draft.id,
      ])
    ).rows;
    assert.ok(sealed.every((r) => !String(r.note_cipher).includes('Estimate')));

    // Invoice is refused before an approval.
    const invoice = {
      dischargeDate: today(),
      invoiceAmountMinor: 3_000_000_000,
      document: { kind: 'invoice', referenceLabel: 'INV-SAMPLE-1' },
    };
    await send(keo, `/hospital/gop/${draft.id}/invoice`, invoice)
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'APPROVAL_REQUIRED'));
    // Decision rules: a full approval covers the estimate; partial needs a reason.
    await send(insurerB, `/insurer/gop/${draft.id}/decision`, {
      outcome: 'approved',
      approvedLimitMinor: 2_000_000_000,
    })
      .expect(422)
      .expect(({ body }) => assert.equal(body.error.code, 'LIMIT_TOO_LOW'));
    await send(insurerB, `/insurer/gop/${draft.id}/decision`, {
      outcome: 'partially_approved',
      approvedLimitMinor: 2_000_000_000,
    })
      .expect(422)
      .expect(({ body }) => assert.equal(body.error.code, 'REASON_REQUIRED'));
    const decided = (
      await send(insurerB, `/insurer/gop/${draft.id}/decision`, {
        outcome: 'partially_approved',
        approvedLimitMinor: 2_000_000_000,
        reason: 'Room upgrade is outside the package',
      }).expect(201)
    ).body as GopRequest;
    assert.equal(decided.decisionStatus, 'partially_approved');
    assert.equal(decided.approvedLimitMinor, 2_000_000_000);
    assert.equal(decided.sla.state, 'decided');
    await send(insurerB, `/insurer/gop/${draft.id}/decision`, {
      outcome: 'declined',
      reason: 'x'.repeat(6),
    })
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'ALREADY_DECIDED'));
    // ADR-094: the insurer heard of the request; the hospital member who raised it heard of
    // the information request and the decision. Nobody else, and only the GOP reference.
    const notes = (
      await db.pool.query(
        'SELECT user_id,kind,case_id,params FROM notifications WHERE source_id=$1 OR params=$2',
        [draft.id, { reference: submitted.reference }],
      )
    ).rows;
    const kinds = (who: string) =>
      notes.filter((n) => n.user_id === who).map((n) => n.kind as string);
    assert.ok(kinds(user(9)).includes('gop.submitted'));
    assert.ok(kinds(keoId).includes('gop.info.requested'));
    assert.ok(kinds(keoId).includes('gop.decided'));
    assert.ok(!kinds(user(1)).length && !kinds(user(8)).length, 'traveller and insurer A');
    assert.ok(notes.every((n) => n.case_id === null));
    // A decided request cannot be withdrawn.
    await send(keo, `/hospital/gop/${draft.id}/withdraw`)
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'NOT_WITHDRAWABLE'));

    // Invoice after discharge, then synthetic reconciliation (lower of invoice and limit).
    await send(keo, `/hospital/gop/${draft.id}/invoice`, {
      ...invoice,
      dischargeDate: '2099-01-01',
    })
      .expect(400)
      .expect(({ body }) => assert.equal(body.error.code, 'DISCHARGE_DATE'));
    const invoiced = (await send(keo, `/hospital/gop/${draft.id}/invoice`, invoice).expect(201))
      .body as GopRequest;
    assert.equal(invoiced.invoiceStatus, 'invoice_uploaded');
    await send(keo, `/hospital/gop/${draft.id}/close`)
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'NOT_CLOSABLE'));
    const reconciled = (await send(insurerB, `/insurer/gop/${draft.id}/reconcile`).expect(201))
      .body as GopRequest;
    assert.equal(reconciled.invoiceStatus, 'reconciled_synthetic');
    assert.equal(reconciled.requestStatus, 'closed');
    assert.equal(reconciled.reconciledAmountMinor, 2_000_000_000);
    assert.deepEqual(
      reconciled.events.filter((e) => e.kind !== 'message').map((e) => e.kind),
      [
        'created',
        'submitted',
        'info_requested',
        'resubmitted',
        'partially_approved',
        'invoice_uploaded',
        'closed',
        'reconciled',
      ],
    );

    // Traveller side: own case only, status only.
    const view = (await get(traveller, `/cases/${trip.caseId}/gop`).expect(200)).body;
    assert.equal(view.items.length, 1);
    const own = view.items[0];
    assert.deepEqual(Object.keys(own).sort(), [
      'admissionDate',
      'decidedAt',
      'dischargeDate',
      'facility',
      'id',
      'outcome',
      'reference',
      'requestStatus',
      'submittedAt',
      'updatedAt',
    ]);
    assert.equal(own.outcome, 'approved');
    assert.equal(own.facility.nameEn, 'Synthetic Capital Hospital (sample)');
    const viewText = JSON.stringify(view);
    for (const secret of [
      'acute_illness',
      '120000',
      '100000',
      'Room upgrade',
      'EST-SAMPLE',
      'Estimate',
    ])
      assert.ok(!viewText.includes(secret), `traveller view leaks ${secret}`);
    await get(otherTraveller, `/cases/${trip.caseId}/gop`).expect(404);
    // The definer view repeats the owner check at the runtime role.
    await db.tx({ userId: user(6), tenantId: otherTraveller.tenant }, async (c) =>
      assert.equal(
        (await c.query('SELECT * FROM gop_for_case_owner($1)', [trip.caseId])).rowCount,
        0,
      ),
    );

    // Append-only facts, even for the migration identity; no delete.
    await assert.rejects(
      db.pool.query('UPDATE gop_requests SET estimated_cost_minor=1 WHERE id=$1', [draft.id]),
      /GOP_FACTS_IMMUTABLE/,
    );
    await assert.rejects(
      db.pool.query('DELETE FROM gop_requests WHERE id=$1', [draft.id]),
      /Immutable/,
    );
    await assert.rejects(
      db.pool.query("UPDATE gop_events SET kind='closed' WHERE gop_id=$1", [draft.id]),
      /Immutable/,
    );
  } finally {
    await flagsOff();
  }
});

test('GOP: withdrawn requests refuse decisions; forged rows refused by RLS and the guard', async () => {
  const traveller = await actor(user(1)),
    keo = await actor(keoId),
    insurerB = await actor(user(9));
  const trip = await paidTrip(traveller);
  await flagOn('portal.hospital', [keoTenant]);
  await flagOn('gop', [keoTenant, insurerB.tenant]);
  try {
    const checkId = await check(keo, trip.token);
    const gop = (
      await send(keo, '/hospital/gop', gopBody(checkId, { urgency: 'emergency' })).expect(201)
    ).body as GopRequest;
    const withdrawn = (
      await send(keo, `/hospital/gop/${gop.id}/withdraw`, {
        message: 'Traveller transferred',
      }).expect(201)
    ).body as GopRequest;
    assert.equal(withdrawn.requestStatus, 'withdrawn');
    assert.equal(withdrawn.sla.state, 'stopped');
    await send(insurerB, `/insurer/gop/${gop.id}/decision`, { outcome: 'approved' })
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'WITHDRAWN'));
    await send(insurerB, `/insurer/gop/${gop.id}/info-request`, { message: 'More please' }).expect(
      409,
    );
    // The guard refuses it even when the API check is bypassed (runtime role, insurer B).
    await db.tx({ userId: user(9), tenantId: insurerB.tenant }, async (c) => {
      await assert.rejects(
        c.query(
          "UPDATE gop_requests SET decision_status='approved',approved_limit_minor=200000,decided_by=$2 WHERE id=$1",
          [gop.id, user(9)],
        ),
        /GOP_CLOSED/,
      );
    });

    // Hospital cannot decide its own request, even at the runtime role.
    const second = (
      await send(keo, '/hospital/gop', gopBody(await check(keo, trip.token))).expect(201)
    ).body as GopRequest;
    await db.tx({ userId: keoId, tenantId: keoTenant }, async (c) => {
      await c.query('SAVEPOINT a');
      await assert.rejects(
        c.query(
          "UPDATE gop_requests SET decision_status='approved',approved_limit_minor=200000,decided_by=$2 WHERE id=$1",
          [second.id, keoId],
        ),
        /GOP_DECISION_TRANSITION/,
      );
      await c.query('ROLLBACK TO SAVEPOINT a');
      // Invoice before approval refused by the guard too.
      await c.query(
        "INSERT INTO gop_documents(id,gop_id,tenant_id,kind,reference_label,added_by) VALUES($1,$2,$3,'invoice','INV-SAMPLE-2',$4)",
        [randomUUID(), second.id, keoTenant, keoId],
      );
      await assert.rejects(
        c.query(
          "UPDATE gop_requests SET invoice_status='invoice_uploaded',discharge_date=admission_date,invoice_amount_minor=5000 WHERE id=$1",
          [second.id],
        ),
        /invoice_status|GOP_INVOICE_TRANSITION/,
      );
      await c.query('ROLLBACK TO SAVEPOINT a');
      // A forged insert routed to a different insurer, or without a lookup, is refused.
      await assert.rejects(
        c.query(
          `INSERT INTO gop_requests(id,reference,tenant_id,facility_id,created_by,check_id,case_id,
            case_tenant_id,membership_id,insurer_tenant_id,admission_date,urgency,diagnosis_category,
            estimated_cost_minor,idempotency_key,request_hash)
           SELECT $1,'GOP-ABCDEF12',tenant_id,facility_id,created_by,check_id,case_id,case_tenant_id,
            membership_id,$2,admission_date,urgency,diagnosis_category,estimated_cost_minor,$3,request_hash
           FROM gop_requests WHERE id=$4`,
          [randomUUID(), user(201), randomUUID(), second.id],
        ),
        /row-level security/,
      );
    });
    // Emergency uses the emergency target of the active rule.
    assert.equal(second.sla.hours, 24);
    const third = (
      await send(
        keo,
        '/hospital/gop',
        gopBody(await check(keo, trip.token), { urgency: 'emergency', admissionDate: day(-1) }),
      ).expect(201)
    ).body as GopRequest;
    assert.equal(third.sla.hours, 4);
    // Test finding 6 (15 Dec 2026): a second live request for the same traveller and admission
    // date is refused and names the open one; a withdrawn request does not count.
    const dup = await send(
      keo,
      '/hospital/gop',
      gopBody(await check(keo, trip.token), { admissionDate: day(-1) }),
    ).expect(409);
    assert.equal(dup.body.error.code, 'GOP_ALREADY_OPEN');
    assert.match(dup.body.error.message, new RegExp(third.reference));
  } finally {
    await flagsOff();
  }
});

test('GOP SLA deadline comes from the approved gop_thresholds rule version', async () => {
  const traveller = await actor(user(1)),
    keo = await actor(keoId),
    insurerB = await actor(user(9));
  const staff: Context = { userId: user(2902), tenantId: operations, role: 'staff', name: 'staff' };
  const admin: Context = { userId: user(2903), tenantId: operations, role: 'admin', name: 'admin' };
  const body = {
    ...syntheticRuleDefaults.gop_thresholds,
    decisionSlaHours: 12,
    emergencySlaHours: 2,
    autoReviewBelow: 30_000_000,
  };
  const version = await db.tx(staff, async (c) => {
    const d = await createDraft(c, staff, { kind: 'gop_thresholds' });
    const e = await editDraft(c, staff, d.id, { body, expectedRevision: d.revision });
    return submitDraft(c, staff, e.id);
  });
  const approved = await db.tx(admin, (c) => decide(c, admin, version.id, { approve: true }));
  assert.equal(approved.status, 'approved');
  const trip = await paidTrip(traveller);
  await flagOn('portal.hospital', [keoTenant]);
  await flagOn('gop', [keoTenant, insurerB.tenant]);
  try {
    const gop = (
      await send(keo, '/hospital/gop', gopBody(await check(keo, trip.token))).expect(201)
    ).body as GopRequest;
    // Another test file may approve a later version meanwhile; compare with what was applied.
    assert.equal(gop.sla.ruleSource, 'approved');
    if (gop.sla.ruleVersionId === version.id) {
      assert.equal(gop.sla.hours, 12);
      assert.equal(gop.sla.ruleVersion, approved.version);
      assert.equal(gop.reviewTier, gopReviewTier(body, 2_500_000_000));
      assert.equal(gop.reviewTier, 'standard');
    }
    assert.equal(Date.parse(gop.sla.dueAt!) - Date.parse(gop.submittedAt!), gop.sla.hours! * hour);
    assert.equal(gopSlaHours(body, 'emergency'), 2);
    // The insurer sees the same timer.
    const seen = (await get(insurerB, `/insurer/gop/${gop.id}`).expect(200)).body as GopRequest;
    assert.equal(seen.sla.dueAt, gop.sla.dueAt);
    assert.equal(seen.sla.ruleVersionId, gop.sla.ruleVersionId);
    // A submission claiming the synthetic default while a version is approved is refused.
    await db.tx({ userId: keoId, tenantId: keoTenant }, async (c) => {
      const src = (await c.query('SELECT * FROM gop_requests WHERE id=$1', [gop.id])).rows[0];
      const id = randomUUID();
      await c.query(
        `INSERT INTO gop_requests(id,reference,tenant_id,facility_id,created_by,check_id,case_id,
          case_tenant_id,membership_id,insurer_tenant_id,admission_date,urgency,diagnosis_category,
          estimated_cost_minor,idempotency_key,request_hash)
         VALUES($1,'GOP-0000BBBB',$2,$3,$4,$5,$6,$7,$8,$9,$10,'planned','observation',50000,$11,$12)`,
        [
          id,
          src.tenant_id,
          src.facility_id,
          src.created_by,
          src.check_id,
          src.case_id,
          src.case_tenant_id,
          src.membership_id,
          src.insurer_tenant_id,
          src.admission_date,
          randomUUID(),
          src.request_hash,
        ],
      );
      await assert.rejects(
        c.query(
          "UPDATE gop_requests SET request_status='submitted',rule_source='synthetic_default',sla_hours=168,review_tier='standard' WHERE id=$1",
          [id],
        ),
        /GOP_RULE_MISMATCH/,
      );
    });
  } finally {
    await flagsOff();
  }
});

test('GOP admission must fall inside the trip the check found (migration 046)', async () => {
  const traveller = await actor(user(1)),
    keo = await actor(keoId);
  // A trip that already ended: the desk can still check it, but not admit after its end.
  const ended = await paidTrip(traveller, 'demo-b', day(-20), day(-8));
  await flagOn('portal.hospital', [keoTenant]);
  await flagOn('gop', [keoTenant, traveller.tenant]);
  try {
    const checkId = await check(keo, ended.token);
    await send(keo, '/hospital/gop', gopBody(checkId, { admissionDate: day(-3) }))
      .expect(400)
      .expect(({ body }) => assert.equal(body.error.code, 'ADMISSION_OUTSIDE_TRIP'));
    // The last trip day is inside.
    await send(
      keo,
      '/hospital/gop',
      gopBody(checkId, { admissionDate: day(-8), submit: false }),
    ).expect(201);
    // A found check without kept trip dates (made before migration 046) must be repeated.
    const bare = randomUUID();
    await db.pool.query(
      `INSERT INTO hospital_cover_checks(id,tenant_id,facility_id,actor_id,purpose,outcome,case_id,case_tenant_id,membership_id)
       SELECT $2,tenant_id,facility_id,actor_id,purpose,outcome,case_id,case_tenant_id,membership_id
         FROM hospital_cover_checks WHERE id=$1`,
      [checkId, bare],
    );
    await send(keo, '/hospital/gop', gopBody(bare, { admissionDate: day(-8) }))
      .expect(409)
      .expect(({ body }) => assert.equal(body.error.code, 'CHECK_REQUIRED'));
  } finally {
    await flagsOff();
  }
});
