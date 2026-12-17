import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import type { Database } from '../server/database.js';
import type { Application, BorderReference } from '../shared/contracts.js';

// TeleTour contract upgrade (ADR-036), API and database flows. Registered from
// tests/api.test.ts so they run in that file's sequence: the seeded reviewers' queues are
// shared, and a parallel file would race api.test's queue-count assertions.
// Each run makes its own synthetic operator tenants and
// a border officer, and turns `teletour.v2` on only for them, so other test files keep the
// current behaviour. Reviewers are the seeded tourism (3) and security (4) accounts, the
// insurer is seeded Demo Insurer A (8). Document numbers are obviously synthetic.
let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const seeded = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = {
  agency: randomUUID(),
  other: randomUUID(),
  dark: randomUUID(),
  borderTenant: randomUUID(),
  farBorderTenant: randomUUID(),
  submitter: randomUUID(),
  preparer: randomUUID(),
  customer: randomUUID(),
  otherSubmitter: randomUUID(),
  darkSubmitter: randomUUID(),
  border: randomUUID(),
  farBorder: randomUUID(),
};
type Actor = { agent: ReturnType<typeof request.agent>; csrf: string; tenant: string };
let submitter: Actor,
  preparer: Actor,
  customer: Actor,
  otherSubmitter: Actor,
  darkSubmitter: Actor,
  tourism: Actor,
  security: Actor,
  insurer: Actor,
  border: Actor,
  farBorder: Actor;

const catalog = JSON.parse(readFileSync('public/reference/border-access.json', 'utf8')) as {
  version: string;
  checkpoints: {
    id: number;
    name_lo: string;
    name_en: string;
    crossing_type: string;
    province_en: string;
  }[];
};
const borderRef = (id: number): BorderReference => {
  const row = catalog.checkpoints.find((c) => c.id === id)!;
  return {
    catalogVersion: catalog.version,
    id: String(row.id),
    lo: row.name_lo,
    en: row.name_en,
    crossingType: row.crossing_type,
    province: row.province_en,
  };
};
const exitBorder = borderRef(20);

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
const future = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const start = future(40),
  end = future(41);
const placeCatalog = JSON.parse(readFileSync('public/reference/lao-places.json', 'utf8')) as {
  version: string;
  provinces: { pid: number; name_en: string; name_lo: string }[];
  districts: { did: number; pid: number; name_en: string; name_lo: string }[];
};
/** Luangprabang district (601), counted by the government dashboard rollup (ADR-070). */
const luangPrabang = () => {
  const d = placeCatalog.districts.find((row) => row.did === 601)!;
  const p = placeCatalog.provinces.find((row) => row.pid === d.pid)!;
  return {
    catalogVersion: placeCatalog.version,
    province: { id: String(p.pid), en: p.name_en, lo: p.name_lo },
    district: { id: String(d.did), en: d.name_en, lo: d.name_lo },
  };
};
const groupDraft = (): Application => ({
  kind: 'group',
  destination: 'Luang Prabang',
  destinationPlace: luangPrabang(),
  startDate: start,
  endDate: end,
  travellers: [
    {
      name: 'Specimen Traveller One',
      nationality: 'LA',
      birthDate: '1990-01-01',
      documentNumber: 'TT-' + randomUUID().slice(0, 8),
    },
    {
      name: 'Specimen Traveller Two',
      nationality: 'TH',
      birthDate: '1985-05-05',
      documentNumber: 'TT-' + randomUUID().slice(0, 8),
    },
  ],
  itinerary: [],
});
const tourPayload = (c: { payload: Application }, patch: Partial<Application> = {}) => ({
  ...c.payload,
  entryPoint: 'Wattay airport',
  exitPoint: exitBorder.en,
  exitBorder,
  companyLicence: { number: 'TEST-COMPANY', expiresOn: future(400) },
  guideLicence: { number: 'TEST-GUIDE', expiresOn: future(400) },
  vehicles: [
    {
      number: 'TEST-BUS',
      expiresOn: future(400),
      capacity: 20,
      travellerIds: c.payload.travellers.map((row) => row.membershipId!),
    },
  ],
  itinerary: [start, end].map((date) => ({
    date,
    route: 'Vientiane to Luang Prabang',
    meals: 'Lunch',
    stay: 'Guesthouse',
    shopping: 'None',
  })),
  ...patch,
});
async function createGroup(a: Actor) {
  return (await call(a, 'post', '/cases', groupDraft()).expect(201)).body;
}
const submitTour = (
  a: Actor,
  c: { id: string; payload: Application },
  expectedVersion = 0,
  extra: Record<string, unknown> = { passportValidityDeclared: true },
  payload = tourPayload(c),
) =>
  call(a, 'post', `/cases/${c.id}/teletour`, {
    expectedVersion,
    idempotencyKey: randomUUID(),
    attested: true,
    payload,
    ...extra,
  });
async function reviewItem(reviewer: Actor, snapshotId: string) {
  const items = (await reviewer.agent.get('/api/v1/reviews').expect(200)).body as {
    id: string;
    snapshotHash: string;
    teletour: { order: string; clocks: { stage: string; dueAt: string | null }[] } | null;
  }[];
  return items.find((item) => item.id === snapshotId);
}
const decide = (reviewer: Actor, id: string, hash: string, body: Record<string, unknown>) =>
  call(reviewer, 'post', `/reviews/${id}/decisions`, {
    snapshotHash: hash,
    reason: 'Synthetic review note',
    ...body,
  });

export function teletourFlows(env: () => { app: INestApplication; db: Database }) {
  let prepared: Promise<void> | null = null;
  const setUp = () => (prepared ??= prepare());
  async function prepare() {
    ({ app, db } = env());
    for (const [id, name, kind] of [
      [ids.agency, 'TeleTour test agency', 'operator'],
      [ids.other, 'TeleTour test other agency', 'operator'],
      [ids.dark, 'TeleTour test dark agency', 'operator'],
      [ids.borderTenant, 'TeleTour test checkpoint', 'government'],
      [ids.farBorderTenant, 'TeleTour test far checkpoint', 'government'],
    ])
      await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
        id,
        name,
        kind,
      ]);
    for (const [user, tenant, role] of [
      [ids.submitter, ids.agency, 'submitter'],
      [ids.preparer, ids.agency, 'preparer'],
      [ids.customer, ids.agency, 'customer'],
      [ids.otherSubmitter, ids.other, 'submitter'],
      [ids.darkSubmitter, ids.dark, 'submitter'],
      [ids.border, ids.borderTenant, 'border'],
      [ids.farBorder, ids.farBorderTenant, 'border'],
    ]) {
      await db.pool.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1::uuid,'local-development',$1::text,'TeleTour test user')",
        [user],
      );
      await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
        user,
        tenant,
        role,
      ]);
    }
    for (const [user, tenant, code] of [
      [ids.border, ids.borderTenant, '20'],
      [ids.farBorder, ids.farBorderTenant, '1'],
    ])
      await db.pool.query(
        "INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version) VALUES($1,$2,$3,'checkpoint',$4,'Test checkpoint',$5)",
        [randomUUID(), user, tenant, code, catalog.version],
      );
    for (const tenant of [ids.agency, ids.other])
      await db.pool.query(
        "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'teletour.v2',$2,true)",
        [randomUUID(), tenant],
      );
    [
      submitter,
      preparer,
      customer,
      otherSubmitter,
      darkSubmitter,
      tourism,
      security,
      insurer,
      border,
      farBorder,
    ] = await Promise.all(
      [
        ids.submitter,
        ids.preparer,
        ids.customer,
        ids.otherSubmitter,
        ids.darkSubmitter,
        seeded(3),
        seeded(4),
        seeded(8),
        ids.border,
        ids.farBorder,
      ].map(signIn),
    );
  }
  test('teletour.v2: dark without the flag, agency roles only', async () => {
    await setUp();
    const dark = await createGroup(darkSubmitter);
    await call(darkSubmitter, 'get', `/teletour/cases/${dark.id}`).expect(404);
    await call(darkSubmitter, 'post', `/teletour/cases/${dark.id}/readiness`, {
      payload: tourPayload(dark),
    }).expect(404);
    // Flag off: current behaviour, no checklist and no submission row.
    const off = (await submitTour(darkSubmitter, dark, 0, {}).expect(201)).body;
    assert.equal(off.tour.status, 'TOURISM_REVIEW');
    assert.equal(
      (
        await db.pool.query('SELECT count(*) FROM teletour_submissions WHERE snapshot_id=$1', [
          off.tour.snapshotId,
        ])
      ).rows[0].count,
      '0',
    );
    assert.equal((await reviewItem(tourism, off.tour.snapshotId))!.teletour, null);

    const group = await createGroup(submitter);
    (await call(customer, 'get', `/teletour/cases/${group.id}`).expect(403)).body;
    await call(tourism, 'get', `/teletour/cases/${group.id}`).expect(404);
    await call(insurer, 'get', `/teletour/cases/${group.id}`).expect(404);
    // Another tenant with the flag on cannot see this case.
    await call(otherSubmitter, 'get', `/teletour/cases/${group.id}`).expect(404);
    await call(otherSubmitter, 'post', `/teletour/cases/${group.id}/readiness`, {
      payload: tourPayload(group),
    }).expect(404);
    await submitTour(otherSubmitter, group).expect(404);
    // Only a submitter submits; a preparer can view and preview.
    await submitTour(preparer, group).expect(403);
    const view = (await call(preparer, 'get', `/teletour/cases/${group.id}`).expect(200)).body;
    assert.equal(view.versions.length, 0);
    assert.equal(view.policy.stageOrder, 'tourism_then_security');
    assert.equal(view.policy.decisionStatus, 'PENDING_ADR_004');
  });

  test('readiness checklist blocks submit with clear reasons until each item is satisfied', async () => {
    await setUp();
    const group = await createGroup(submitter);
    const incomplete = tourPayload(group, {
      guideLicence: { number: 'TEST-GUIDE', expiresOn: start },
      itinerary: [],
    });
    const preview = (
      await call(preparer, 'post', `/teletour/cases/${group.id}/readiness`, {
        payload: incomplete,
      }).expect(200)
    ).body;
    assert.equal(preview.ready, false);
    const blocked = preview.items
      .filter((i: { state: string }) => i.state === 'blocked')
      .map((i: { id: string }) => i.id);
    assert.deepEqual(blocked, ['licences', 'itinerary', 'passportValidity']);
    assert.equal(
      preview.items.find((i: { id: string }) => i.id === 'insurance').state,
      'advisory',
      'insurance stays advisory by default (ADR-017)',
    );
    // The submit guard refuses a complete plan without the passport declaration.
    const refused = (await submitTour(submitter, group, 0, {}).expect(422)).body.error;
    assert.equal(refused.code, 'TELETOUR_NOT_READY');
    assert.deepEqual(
      refused.fields.map((f: { path: string }) => f.path),
      ['readiness.passportValidity'],
    );
    const ready = (
      await call(submitter, 'post', `/teletour/cases/${group.id}/readiness`, {
        payload: tourPayload(group),
        passportValidityDeclared: true,
      }).expect(200)
    ).body;
    assert.equal(ready.ready, true);
    await submitTour(submitter, group).expect(201);
  });

  test('concurrent double submit creates one frozen version', async () => {
    await setUp();
    const group = await createGroup(submitter);
    const results = await Promise.all([submitTour(submitter, group), submitTour(submitter, group)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const rows = (
      await db.pool.query(
        "SELECT s.version,t.stage_order,t.province_id,t.district_id FROM snapshots s JOIN teletour_submissions t ON t.snapshot_id=s.id WHERE s.case_id=$1 AND s.purpose='teletour'",
        [group.id],
      )
    ).rows;
    // The catalog destination's ids are frozen with it, for the dashboard counts (ADR-070).
    assert.deepEqual(rows, [
      { version: 1, stage_order: 'tourism_then_security', province_id: 6, district_id: 601 },
    ]);
    // Frozen: the submission row cannot change.
    await assert.rejects(
      db.pool.query("UPDATE teletour_submissions SET stage_order='parallel' WHERE case_id=$1", [
        group.id,
      ]),
      /Immutable record/,
    );
  });

  test('a new tour starts from the licences the agency declared before (M3), its own only', async () => {
    await setUp();
    const mark = randomUUID().slice(0, 8).toUpperCase();
    const first = await createGroup(submitter);
    const declared = tourPayload(first, {
      companyLicence: { number: `CO-${mark}`, expiresOn: future(400) },
      guideLicence: { number: `GD-${mark}`, expiresOn: future(400) },
    });
    // Meals and shopping may be empty under the default policy (ADR-100).
    declared.itinerary = declared.itinerary.map((day) => ({ ...day, meals: '', shopping: '' }));
    await submitTour(submitter, first, 0, undefined, declared).expect(201);
    const second = await createGroup(submitter);
    const view = (await call(preparer, 'get', `/teletour/cases/${second.id}`).expect(200)).body;
    assert.deepEqual(view.recentLicences.company, declared.companyLicence);
    assert.ok(
      view.recentLicences.guides.some((g: { number: string }) => g.number === `GD-${mark}`),
    );
    assert.equal(view.policy.requireMeals, false);
    assert.equal(view.policy.requireShopping, false);
    // Another agency never sees them.
    const theirs = await createGroup(otherSubmitter);
    const other = (await call(otherSubmitter, 'get', `/teletour/cases/${theirs.id}`).expect(200))
      .body;
    assert.notEqual(other.recentLicences.company?.number, `CO-${mark}`);
    assert.ok(
      !other.recentLicences.guides.some((g: { number: string }) => g.number === `GD-${mark}`),
    );
  });

  test('field-level return comments reach only the owning agency; v2 needs a new review', async () => {
    await setUp();
    const group = await createGroup(submitter);
    const v1 = (await submitTour(submitter, group).expect(201)).body.tour;
    const item = (await reviewItem(tourism, v1.snapshotId))!;
    assert.equal(item.teletour!.order, 'tourism_then_security');
    assert.ok(item.teletour!.clocks.find((c) => c.stage === 'tourism')!.dueAt);
    assert.equal(item.teletour!.clocks.find((c) => c.stage === 'security')!.dueAt, null);
    // Security cannot go first under the default order.
    assert.equal(
      (
        await decide(security, v1.snapshotId, v1.snapshotHash, { outcome: 'DEMO_APPROVED' }).expect(
          409,
        )
      ).body.error.code,
      'STAGE_ORDER',
    );
    // A v2 return must pin comments to fields; unknown fields and duplicates are refused.
    assert.equal(
      (await decide(tourism, v1.snapshotId, v1.snapshotHash, { outcome: 'RETURNED' }).expect(422))
        .body.error.code,
      'FIELD_COMMENTS_REQUIRED',
    );
    await decide(tourism, v1.snapshotId, v1.snapshotHash, {
      outcome: 'RETURNED',
      fieldComments: [{ field: 'documentNumber', comment: 'Not a field' }],
    }).expect(400);
    assert.equal(
      (
        await decide(tourism, v1.snapshotId, v1.snapshotHash, {
          outcome: 'DEMO_APPROVED',
          fieldComments: [{ field: 'guideLicence', comment: 'Only for returns' }],
        }).expect(422)
      ).body.error.code,
      'FIELD_COMMENTS_NOT_ALLOWED',
    );
    await decide(tourism, v1.snapshotId, v1.snapshotHash, {
      outcome: 'RETURNED',
      fieldComments: [
        { field: 'guideLicence', comment: 'Guide licence number does not match the register.' },
        { field: 'itinerary.1', comment: 'Day 2 accommodation is missing a village.' },
      ],
    }).expect(201);
    // The other stage cannot decide a returned version.
    await decide(security, v1.snapshotId, v1.snapshotHash, { outcome: 'DEMO_APPROVED' }).expect(
      409,
    );

    const view = (await call(preparer, 'get', `/teletour/cases/${group.id}`).expect(200)).body;
    assert.equal(view.versions[0].status, 'RETURNED');
    assert.deepEqual(
      view.versions[0].review.comments.map((c: { field: string; stage: string }) => [
        c.stage,
        c.field,
      ]),
      [
        ['tourism', 'guideLicence'],
        ['tourism', 'itinerary.1'],
      ],
    );
    // Comments are private to the agency: RLS hides them from another tenant's runtime role.
    const otherRows = await db.tx(
      { userId: ids.otherSubmitter, tenantId: ids.other },
      async (client) =>
        (
          await client.query('SELECT count(*) FROM teletour_return_comments WHERE case_id=$1', [
            group.id,
          ])
        ).rows[0].count,
    );
    assert.equal(otherRows, '0');
    const darkRows = await db.tx(
      { userId: ids.darkSubmitter, tenantId: ids.dark },
      async (client) =>
        (await client.query('SELECT count(*) FROM teletour_return_comments')).rows[0].count,
    );
    assert.equal(darkRows, '0');
    // A colleague cannot forge a comment, even in the agency's own tenant.
    await assert.rejects(
      db.tx({ userId: ids.submitter, tenantId: ids.agency }, (client) =>
        client.query(
          "INSERT INTO teletour_return_comments(id,snapshot_id,tenant_id,case_id,decision_id,stage,field,comment,reviewer_id) SELECT $1,snapshot_id,tenant_id,case_id,decision_id,stage,'endDate','Forged',$2 FROM teletour_return_comments WHERE case_id=$3 LIMIT 1",
          [randomUUID(), ids.submitter, group.id],
        ),
      ),
      /row-level security/,
    );
    // The owner who submitted got the return; other agency staff and another tenant did not
    // (ADR-092, NT5: no fan-out to every submitter and preparer).
    const inbox = (await call(submitter, 'get', '/notifications').expect(200)).body.items as {
      kind: string;
      params: { reference?: string };
    }[];
    assert.ok(
      inbox.some((n) => n.kind === 'teletour.returned' && n.params.reference === group.reference),
    );
    const preparerInbox = (await call(preparer, 'get', '/notifications').expect(200)).body
      .items as { params: { reference?: string } }[];
    assert.ok(!preparerInbox.some((n) => n.params.reference === group.reference));
    const otherInbox = (await call(otherSubmitter, 'get', '/notifications').expect(200)).body
      .items as { params: { reference?: string } }[];
    assert.ok(!otherInbox.some((n) => n.params.reference === group.reference));

    // The agency fixes and submits v2: a new frozen snapshot and a fresh review.
    const v2 = (await submitTour(submitter, group, 1).expect(201)).body.tour;
    assert.equal(v2.version, 2);
    assert.notEqual(v2.snapshotHash, v1.snapshotHash);
    // Stale-version approval is refused: the v1 grant is gone, and v1's hash does not fit v2.
    await decide(tourism, v1.snapshotId, v1.snapshotHash, { outcome: 'DEMO_APPROVED' }).expect(404);
    assert.equal(
      (
        await decide(tourism, v2.snapshotId, v1.snapshotHash, { outcome: 'DEMO_APPROVED' }).expect(
          409,
        )
      ).body.error.code,
      'SNAPSHOT_CHANGED',
    );
    // The definer function refuses to record a contract for the stale version as well.
    await assert.rejects(
      db.tx({ userId: seeded(3), tenantId: seeded(103) }, (client) =>
        client.query('SELECT * FROM teletour_issue_demo_contract($1)', [v1.snapshotId]),
      ),
      /Not assigned|Stale/,
    );
    const history = (await call(submitter, 'get', `/teletour/cases/${group.id}`).expect(200)).body;
    assert.deepEqual(
      history.versions.map((v: { version: number; status: string }) => [v.version, v.status]),
      [
        [2, 'TOURISM_REVIEW'],
        [1, 'RETURNED'],
      ],
    );
    assert.equal(history.versions[0].review.comments.length, 0, 'comments stay on v1');
  });

  test('approval records a demonstration contract and notifies agency, insurer and border', async () => {
    await setUp();
    const group = await createGroup(submitter);
    const tour = (await submitTour(submitter, group).expect(201)).body.tour;
    // Insurance follows during review (TeleTour-first): demo payment queues insurer task.
    const insurance = (
      await call(submitter, 'post', `/cases/${group.id}/submit`, {
        expectedVersion: (await call(submitter, 'get', `/cases/${group.id}`).expect(200)).body
          .version,
        idempotencyKey: randomUUID(),
        attested: true,
      }).expect(201)
    ).body;
    assert.ok(insurance.snapshotId);
    const quote = (
      await call(submitter, 'post', `/cases/${group.id}/quotes`, {
        productId: 'gold-demo',
        insurerId: 'demo-a',
      }).expect(201)
    ).body.quotes[0];
    await call(submitter, 'post', `/quotes/${quote.id}/accept`, {
      termsVersion: quote.termsVersion,
      accepted: true,
    }).expect(201);
    const payment = (
      await call(submitter, 'post', `/quotes/${quote.id}/payment`, {
        idempotencyKey: randomUUID(),
        method: 'lao_qr',
      }).expect(201)
    ).body;
    await call(submitter, 'post', `/payments/${payment.id}/simulate`, {
      outcome: 'success',
    }).expect(201);

    await decide(tourism, tour.snapshotId, tour.snapshotHash, { outcome: 'DEMO_APPROVED' }).expect(
      201,
    );
    const pending = (await call(submitter, 'get', `/teletour/cases/${group.id}`).expect(200)).body;
    assert.equal(pending.versions[0].status, 'SECURITY_REVIEW');
    assert.equal(pending.versions[0].contract, null);
    const done = (
      await decide(security, tour.snapshotId, tour.snapshotHash, {
        outcome: 'DEMO_APPROVED',
      }).expect(201)
    ).body;
    assert.match(done.contract.contractNumber, /^DEMO-TT-.+-V1$/);
    assert.equal(done.synthetic, true);
    assert.ok(done.contract.notified.agency >= 1, 'case owner and submitter only (ADR-092)');
    assert.equal(done.contract.notified.insurer >= 1, true);
    assert.ok(done.contract.notified.border >= 1);

    const view = (await call(preparer, 'get', `/teletour/cases/${group.id}`).expect(200)).body;
    const contract = view.versions[0].contract;
    assert.equal(view.versions[0].status, 'DEMO_APPROVED');
    assert.equal(contract.contractNumber, done.contract.contractNumber);
    assert.equal(contract.validFrom, start);
    assert.equal(contract.validTo, end);
    assert.equal(contract.snapshotHash, tour.snapshotHash);
    assert.equal(contract.synthetic, true);

    // Pages through the whole inbox: the seeded insurer's inbox also fills from parallel test
    // files (pre-review tasks, ADR-092), so one page of 50 may not reach this case.
    const kinds = async (a: Actor) => {
      const found: { kind: string; caseId: string | null; params: { reference?: string } }[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 40; page++) {
        const body: {
          items: typeof found;
          nextCursor: string | null;
        } = (
          await call(
            a,
            'get',
            '/notifications?limit=50' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
          ).expect(200)
        ).body;
        found.push(...body.items.filter((n) => n.params.reference === group.reference));
        cursor = body.nextCursor;
        if (!cursor) break;
      }
      return found;
    };
    const agencyNotes = await kinds(submitter);
    assert.ok(agencyNotes.some((n) => n.kind === 'teletour.approved' && n.caseId === group.id));
    assert.ok(!(await kinds(preparer)).some((n) => n.kind === 'teletour.approved'));
    const insurerNotes = await kinds(insurer);
    assert.ok(insurerNotes.some((n) => n.kind === 'teletour.approved' && n.caseId === null));
    // The insurer was told of its pre-review task when the demo payment queued it (NT4).
    assert.ok(
      insurerNotes.some((n) => n.kind === 'insurer.prereview.assigned' && n.caseId === null),
    );
    const borderNotes = await kinds(border);
    assert.deepEqual(
      borderNotes.map((n) => [n.kind, n.caseId]),
      [['teletour.approved', null]],
    );
    assert.equal((await kinds(farBorder)).length, 0, 'checkpoint not on the route');
    assert.equal((await kinds(otherSubmitter)).length, 0);
    // Partner roles still cannot open the case itself.
    await call(border, 'get', `/cases/${group.id}`).expect(403);
    await call(insurer, 'get', `/cases/${group.id}`).expect(403);
    // The contract row is immutable and cannot be written by the runtime role directly.
    await assert.rejects(
      db.pool.query("UPDATE teletour_contracts SET valid_to='2099-01-01' WHERE case_id=$1", [
        group.id,
      ]),
      /Immutable record/,
    );
    await assert.rejects(
      db.tx({ userId: ids.submitter, tenantId: ids.agency }, (client) =>
        client.query(
          "INSERT INTO teletour_contracts(id,snapshot_id,tenant_id,case_id,version,contract_number,valid_from,valid_to,snapshot_hash) VALUES($1,$2,$3,$4,9,'DEMO-TT-FORGED','2027-01-01','2027-01-02',$5)",
          [randomUUID(), tour.snapshotId, ids.agency, group.id, 'a'.repeat(64)],
        ),
      ),
      /permission denied/,
    );
    // An approved version is frozen for the agency.
    assert.equal(
      (await submitTour(submitter, group, 1).expect(409)).body.error.code,
      'TOUR_FROZEN',
    );
  });
}
