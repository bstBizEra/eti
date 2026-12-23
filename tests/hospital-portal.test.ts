// Hospital/clinic portal v1 (ADR-038, migration 032): flag gate, role and facility scope,
// cross-tenant negatives, minimal masked cover card, audited lookups, append-only idempotent
// notices and their fan-out to the traveller side and the case's insurer.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { useFixtureClock } from './fixtureClock.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { Platform } from '../server/platform.js';
import { hash } from '../server/domain.js';
import { vientianeDate } from '../server/support.js';
import { coverCard } from '../server/hospital.js';
import { insurerDirectory, insurerName } from '../server/insurerDirectory.js';
import { admissionWindow } from '../shared/gop.js';
import type { Application } from '../shared/contracts.js';
import { noteProblem, tokenFromReference } from '../shared/hospital.js';
import { formatShortRef, shortRefFromToken } from '../shared/qrRef.js';

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const capitalHospital = user(2101),
  riversideClinic = user(2102),
  provincialHospital = user(2103);
const keoId = user(3201),
  keoTenant = user(3200),
  vanhId = user(3211),
  vanhTenant = user(3210);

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
  await app?.close();
});

type Actor = Awaited<ReturnType<typeof actor>>;
async function actor(id: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId: id }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf as string, tenant: body.tenantId as string, me: body };
}
/**
 * A new user in a new tenant. Flag rules go only on tenants like this one, or on the hospital
 * tenants: tests/api.test.ts expects the seeded agency and insurers to be dark in parallel.
 */
async function ownActor(role: string, kind: string) {
  const id = randomUUID(),
    tenant = randomUUID();
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Hospital portal test (sample)',$2)",
    [tenant, kind],
  );
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Hospital portal test user')",
    [id, id],
  );
  await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
    id,
    tenant,
    role,
  ]);
  return { id, who: await actor(id) };
}
const send = (a: Actor, path: string, body: unknown) =>
  a.agent
    .post('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);

function groupDraft(): Application {
  return {
    kind: 'group',
    destination: 'Luang Prabang',
    startDate: '2026-12-01',
    endDate: '2026-12-03',
    travellers: [
      {
        name: 'Synthetic Traveller',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: 'TEST-' + randomUUID().slice(0, 8),
      },
    ],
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
    vehicleLicence: { number: 'TEST-CAR', expiresOn: '2027-01-01', capacity: 20 },
  };
}

/** A submitted, paid synthetic group case with an insurer A task and one QR token. */
async function paidGroup(operator: Actor) {
  const created = (await send(operator, '/cases', groupDraft()).expect(201)).body;
  const group = (
    await send(operator, `/cases/${created.id}/submit`, {
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body;
  const quote = (
    await send(operator, `/cases/${group.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    }).expect(201)
  ).body.quotes[0];
  await send(operator, `/quotes/${quote.id}/accept`, {
    termsVersion: quote.termsVersion,
    accepted: true,
  }).expect(201);
  const payment = (
    await send(operator, `/quotes/${quote.id}/payment`, {
      idempotencyKey: randomUUID(),
      method: 'card',
    }).expect(201)
  ).body;
  await send(operator, `/payments/${payment.id}/simulate`, { outcome: 'success' }).expect(201);
  const token = (await send(operator, `/cases/${group.id}/verification-handles`, {}).expect(201))
    .body.verification[0].token as string;
  return { group, token };
}

async function withFlag<T>(tenants: string[], run: () => Promise<T>) {
  const ids = tenants.map(() => randomUUID());
  for (const [i, tenant] of tenants.entries())
    await db.pool.query(
      "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'portal.hospital',$2,true)",
      [ids[i], tenant],
    );
  try {
    return await run();
  } finally {
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [ids]);
  }
}

test('note filter refuses identity-like and medical detail; references accept token or link', () => {
  for (const note of [
    'Passport P1234567',
    'Phone 020 5555 1234',
    'born 01/02/1990',
    'contact someone@example.com',
    'AB123456',
  ])
    assert.equal(noteProblem(note), 'NOTE_IDENTITY', note);
  // The e-mail check matches /\S+@\S+\.\S+/ exactly and stays fast on long input.
  const emailRe = /\S+@\S+\.\S+/;
  for (const note of [
    'a@b.c',
    '@b.c',
    'a@.c',
    'a@b.',
    'a@b.c.',
    'x a@@b..c y',
    'a@b c.d',
    '..@a.b',
    'a.b@c',
  ])
    assert.equal(noteProblem(note) === 'NOTE_IDENTITY', emailRe.test(note), note);
  const started = Date.now();
  noteProblem('!@'.repeat(50_000));
  noteProblem('!'.repeat(100_000));
  assert.ok(Date.now() - started < 1000);
  for (const note of ['Suspected fracture of the arm', 'High fever', 'ຜ່າຕັດ', 'Given 500 mg'])
    assert.equal(noteProblem(note), 'NOTE_MEDICAL', note);
  for (const note of ['Arrived with tour guide', 'Transferred by ambulance to provincial site'])
    assert.equal(noteProblem(note), null, note);
  const token = 'A'.repeat(43);
  assert.equal(tokenFromReference(token), token);
  assert.equal(tokenFromReference(` http://127.0.0.1:5180/#verify/${token} `), token);
  for (const bad of ['', 'A'.repeat(42), 'A'.repeat(44), `https://x/#claim/${token}`])
    assert.equal(tokenFromReference(bad), null, bad);
});

test('cover card: not started before the first trip day, valid through the last, then expired', () => {
  const v = {
    traveller: { name: 'Specimen Traveller' },
    trip: { startDate: '2026-12-09', endDate: '2026-12-12' },
    matching: true,
    statuses: { insurance: { status: 'READY' } },
    paymentStatus: 'SIMULATED_SUCCEEDED',
    bindStatus: null,
  };
  assert.equal(coverCard(v, '2026-12-06').validity, 'NOT_STARTED');
  assert.equal(coverCard(v, '2026-12-08').validity, 'NOT_STARTED');
  assert.equal(coverCard(v, '2026-12-09').validity, 'VALID');
  assert.equal(coverCard(v, '2026-12-12').validity, 'VALID');
  assert.equal(coverCard(v, '2026-12-13').validity, 'EXPIRED');
});

test('cover card: a refunded trip or traveller reads cancelled, never issued (retest R1)', () => {
  const v = {
    traveller: { name: 'Specimen Traveller' },
    trip: { startDate: '2026-12-09', endDate: '2026-12-12' },
    matching: true,
    cancelled: true,
    statuses: { insurance: { status: 'CANCELLED' } },
    paymentStatus: 'SIMULATED_SUCCEEDED',
    bindStatus: 'SIMULATED_CONFIRMED',
    issue: null,
  };
  const card = coverCard(v, '2026-12-10');
  assert.equal(card.validity, 'CANCELLED');
  assert.equal(card.ePolicy.status, 'CANCELLED');
  assert.equal(card.issue, undefined);
});

test('guarantee admission dates stay inside the checked trip and the last 30 days', () => {
  const today = '2026-12-10',
    earliest = '2026-11-10';
  // Trip started 9 Dec: no admission before it, none after today.
  assert.deepEqual(
    admissionWindow({ startDate: '2026-12-09', endDate: '2026-12-20' }, today, earliest),
    { minAdmission: '2026-12-09', maxAdmission: '2026-12-10' },
  );
  // Trip ended 5 Dec: admissions up to its last day only.
  assert.deepEqual(
    admissionWindow({ startDate: '2026-11-01', endDate: '2026-12-05' }, today, earliest),
    { minAdmission: '2026-11-10', maxAdmission: '2026-12-05' },
  );
  // No trip dates: the API's 30-day rule alone.
  assert.deepEqual(admissionWindow(null, today, earliest), {
    minAdmission: '2026-11-10',
    maxAdmission: '2026-12-10',
  });
});

test('hospital portal is dark by default: placeholder flag off and every route 404', async () => {
  const keo = await actor(keoId);
  assert.equal(keo.me.role, 'hospital');
  assert.equal(keo.me.flags['portal.hospital'], false);
  await keo.agent.get('/api/v1/hospital/home').expect(404);
  await send(keo, '/hospital/cover-checks', {
    facilityId: capitalHospital,
    reference: 'A'.repeat(43),
    purpose: 'admission',
  }).expect(404);
  await send(keo, '/hospital/notices', {}).expect(404);
  // The pre-existing refusals for planned roles are unchanged.
  for (const path of ['/cases', '/reviews', '/insurer/tasks', '/wallet'])
    await keo.agent.get('/api/v1' + path).expect(403);
  // Nothing was recorded while off.
  assert.equal(
    (await db.pool.query('SELECT count(*) FROM hospital_cover_checks WHERE actor_id=$1', [keoId]))
      .rows[0].count,
    '0',
  );
});

test('cover check: facility-scoped, audited with purpose, minimal masked card, no identity', async () => {
  const operator = await actor(user(2)),
    keo = await actor(keoId),
    vanh = await actor(vanhId);
  const { group, token } = await paidGroup(operator);
  const traveller = group.payload.travellers[0];
  const platform = app.get(Platform);
  const realNow = platform.now;
  platform.now = () => new Date('2026-12-02T05:00:00Z');
  try {
    await withFlag([keoTenant, vanhTenant], async () => {
      const home = (await keo.agent.get('/api/v1/hospital/home').expect(200)).body;
      assert.deepEqual(
        home.facilities.map((f: { id: string }) => f.id),
        [capitalHospital],
      );
      assert.equal(home.demonstration, true);
      const before = Number(
        (
          await db.pool.query('SELECT count(*) FROM hospital_cover_checks WHERE actor_id=$1', [
            keoId,
          ])
        ).rows[0].count,
      );
      const res = await send(keo, '/hospital/cover-checks', {
        facilityId: capitalHospital,
        reference: `${origin}/#verify/${token}`,
        purpose: 'admission',
      }).expect(201);
      assert.equal(res.headers['cache-control'], 'no-store');
      const check = res.body;
      assert.equal(check.outcome, 'FOUND');
      assert.equal(check.noCoverage, true);
      assert.equal(check.demonstration, true);
      // Package benefits and network (migration 058): the proposed product terms and a yes/no,
      // no traveller data. The seed marks the sample Capital Hospital in every demo network.
      const { package: pkg, ...card } = check.card;
      assert.equal(pkg.inNetwork, true);
      assert.ok(pkg.name && pkg.insurerName && pkg.benefits.length > 0);
      assert.deepEqual(card, {
        validity: 'VALID',
        maskedName: 'S*** T***',
        trip: { startDate: '2026-12-01', endDate: '2026-12-03' },
        insurer: { status: 'AWAITING_INSURER' },
        payment: { status: 'SIMULATED_SUCCEEDED' },
        ePolicy: { status: 'EPOLICY_NOT_ISSUED' },
      });
      assert.deepEqual(Object.keys(check).sort(), [
        'card',
        'checkId',
        'checkedAt',
        'demonstration',
        'facilityId',
        'noCoverage',
        'outcome',
        'purpose',
      ]);
      const text = JSON.stringify(check);
      for (const secret of [
        traveller.name,
        'Synthetic',
        traveller.documentNumber,
        traveller.birthDate,
        traveller.membershipId,
        group.reference,
        group.id,
        'Luang Prabang',
        'nationality',
        'documentNumber',
        'birthDate',
        token,
      ])
        assert.ok(!text.includes(secret), `cover check leaks ${secret}`);

      // Audit: the lookup is recorded with its purpose, and the case trail shows it.
      const audit = (
        await db.pool.query('SELECT * FROM hospital_cover_checks WHERE id=$1', [check.checkId])
      ).rows[0];
      assert.equal(audit.actor_id, keoId);
      assert.equal(audit.tenant_id, keoTenant);
      assert.equal(audit.facility_id, capitalHospital);
      assert.equal(audit.purpose, 'admission');
      assert.equal(audit.outcome, 'FOUND');
      assert.equal(audit.case_id, group.id);
      const trail = (await operator.agent.get(`/api/v1/cases/${group.id}/audit`).expect(200)).body
        .items;
      assert.ok(
        trail.some(
          (e: { action: string; actor: string }) =>
            e.action === 'hospital.cover_check.admission.demo' &&
            e.actor === 'Keo · hospital desk (sample)',
        ),
      );

      // Unknown and malformed references are recorded too and reveal nothing.
      for (const reference of ['B'.repeat(43), 'not a reference']) {
        const miss = (
          await send(keo, '/hospital/cover-checks', {
            facilityId: capitalHospital,
            reference,
            purpose: 'outpatient_visit',
          }).expect(201)
        ).body;
        assert.equal(miss.outcome, 'NOT_FOUND');
        assert.equal(miss.card, null);
      }
      assert.equal(
        Number(
          (
            await db.pool.query('SELECT count(*) FROM hospital_cover_checks WHERE actor_id=$1', [
              keoId,
            ])
          ).rows[0].count,
        ),
        before + 3,
      );

      // Cross-facility: Keo does not act for the clinic or the provincial hospital.
      for (const facilityId of [riversideClinic, provincialHospital])
        await send(keo, '/hospital/cover-checks', {
          facilityId,
          reference: token,
          purpose: 'admission',
        })
          .expect(403)
          .expect(({ body }) => assert.equal(body.error.code, 'FACILITY_DENIED'));
      assert.equal(
        Number(
          (
            await db.pool.query('SELECT count(*) FROM hospital_cover_checks WHERE actor_id=$1', [
              keoId,
            ])
          ).rows[0].count,
        ),
        before + 3,
        'a refused lookup records nothing',
      );
      // Validation: unknown purpose, extra fields.
      for (const bad of [
        { facilityId: capitalHospital, reference: token, purpose: 'claim' },
        { facilityId: capitalHospital, reference: token, purpose: 'admission', name: 'x' },
      ])
        await send(keo, '/hospital/cover-checks', bad).expect(400);
      // Cross-tenant: Keo cannot select Vanh's hospital tenant.
      await keo.agent
        .get('/api/v1/hospital/home')
        .set('X-Tenant-ID', vanhTenant)
        .expect(403)
        .expect(({ body }) => assert.equal(body.error.code, 'NO_MEMBERSHIP'));
      // Vanh reads nothing of Keo's lookups, at the API and RLS layers.
      const vanhHome = (await vanh.agent.get('/api/v1/hospital/home').expect(200)).body;
      assert.deepEqual(
        vanhHome.facilities.map((f: { id: string }) => f.id),
        [provincialHospital],
      );
      await db.tx({ userId: vanhId, tenantId: vanhTenant }, async (client) => {
        assert.equal(
          (await client.query('SELECT 1 FROM hospital_cover_checks WHERE id=$1', [check.checkId]))
            .rowCount,
          0,
        );
        // The definer function refuses a facility the actor does not act for.
        await assert.rejects(
          client.query("SELECT * FROM hospital_cover_lookup($1,$2,'admission')", [
            capitalHospital,
            hash(token),
          ]),
          /FACILITY_DENIED/,
        );
      });
      // The runtime role cannot write lookups directly or change them.
      await db.tx({ userId: keoId, tenantId: keoTenant }, async (client) => {
        await client.query('SAVEPOINT direct');
        await assert.rejects(
          client.query(
            "INSERT INTO hospital_cover_checks(id,tenant_id,facility_id,actor_id,purpose,outcome) VALUES($1,$2,$3,$4,'admission','NOT_FOUND')",
            [randomUUID(), keoTenant, capitalHospital, keoId],
          ),
          /permission denied/,
        );
        await client.query('ROLLBACK TO SAVEPOINT direct');
        await assert.rejects(
          client.query("UPDATE hospital_cover_checks SET purpose='follow_up' WHERE id=$1", [
            check.checkId,
          ]),
          /permission denied/,
        );
      });
      // Wrong roles: flag on in their tenants, still refused.
      const wrongRoles: { id: string; who: Actor }[] = [];
      for (const [role, kind] of [
        ['submitter', 'operator'],
        ['insurer', 'insurer'],
      ]) {
        wrongRoles.push(await ownActor(role, kind));
      }
      const wrongTenants = wrongRoles.map(({ who }) => who.tenant);
      await withFlag(wrongTenants, async () => {
        for (const { id, who: other } of wrongRoles) {
          assert.equal(
            (await other.agent.get('/api/v1/me').expect(200)).body.flags['portal.hospital'],
            true,
          );
          await other.agent.get('/api/v1/hospital/home').expect(403);
          await send(other, '/hospital/cover-checks', {
            facilityId: capitalHospital,
            reference: token,
            purpose: 'admission',
          }).expect(403);
          await db.tx({ userId: id, tenantId: other.tenant }, async (client) =>
            assert.rejects(
              client.query("SELECT * FROM hospital_cover_lookup($1,$2,'admission')", [
                capitalHospital,
                hash(token),
              ]),
              /FACILITY_DENIED/,
            ),
          );
        }
      });
      // A hospital role holds facilities only through a hospital membership.
      await assert.rejects(
        db.pool.query(
          'INSERT INTO facility_staff(user_id,tenant_id,facility_id) VALUES($1,$2,$3)',
          [user(2), operator.tenant, capitalHospital],
        ),
        /Only a hospital membership/,
      );
      await assert.rejects(
        db.pool.query("UPDATE memberships SET role='staff' WHERE user_id=$1 AND tenant_id=$2", [
          keoId,
          keoTenant,
        ]),
        /Deactivate facility assignments/,
      );
      // UX test finding 3: before the first trip day the desk does not report "found".
      platform.now = () => new Date('2026-11-29T05:00:00Z');
      const early = (
        await send(keo, '/hospital/cover-checks', {
          facilityId: capitalHospital,
          reference: token,
          purpose: 'admission',
        }).expect(201)
      ).body;
      assert.equal(early.outcome, 'FOUND');
      assert.equal(early.card.validity, 'NOT_STARTED');
      assert.deepEqual(early.card.trip, { startDate: '2026-12-01', endDate: '2026-12-03' });
      platform.now = () => new Date('2026-12-02T05:00:00Z');
    });
  } finally {
    platform.now = realNow;
  }
});

test('visit notices: append-only, idempotent, filtered, fanned out to traveller and insurer', async () => {
  const operator = await actor(user(2)),
    unrelated = await actor(user(5)),
    keo = await actor(keoId),
    vanh = await actor(vanhId),
    insurerA = await actor(user(8)),
    insurerB = await actor(user(9));
  const { group, token } = await paidGroup(operator);
  const traveller = group.payload.travellers[0];
  const platform = app.get(Platform);
  const realNow = platform.now;
  platform.now = () => new Date('2026-12-02T05:00:00Z');
  const today = vientianeDate(platform.now());
  try {
    await withFlag([keoTenant, vanhTenant], async () => {
      const check = (
        await send(keo, '/hospital/cover-checks', {
          facilityId: capitalHospital,
          reference: token,
          purpose: 'emergency_attendance',
        }).expect(201)
      ).body;
      const notice = {
        checkId: check.checkId,
        visitDate: today,
        reason: 'emergency_attendance',
        note: 'Arrived with tour guide',
        idempotencyKey: randomUUID(),
      };
      // Refusals first: identity-like or medical notes, dates outside the window, a foreign
      // or missing check, extra fields.
      for (const [bad, code] of [
        [{ ...notice, note: 'Passport P1234567' }, 'NOTE_IDENTITY'],
        [{ ...notice, note: 'Suspected fracture' }, 'NOTE_MEDICAL'],
        [{ ...notice, visitDate: '2026-12-03' }, 'VISIT_DATE'],
        [{ ...notice, visitDate: '2026-10-01' }, 'VISIT_DATE'],
        [{ ...notice, reason: 'claim' }, 'VALIDATION_ERROR'],
        [{ ...notice, note: 'x'.repeat(141) }, 'VALIDATION_ERROR'],
        [{ ...notice, diagnosis: 'x' }, 'VALIDATION_ERROR'],
      ] as const)
        await send(keo, '/hospital/notices', { ...bad, idempotencyKey: randomUUID() })
          .expect(400)
          .expect(({ body }) => assert.equal(body.error.code, code));
      await send(keo, '/hospital/notices', { ...notice, checkId: randomUUID() })
        .expect(409)
        .expect(({ body }) => assert.equal(body.error.code, 'CHECK_REQUIRED'));
      // Another hospital cannot use Keo's lookup (RLS hides it).
      await send(vanh, '/hospital/notices', { ...notice, idempotencyKey: randomUUID() })
        .expect(409)
        .expect(({ body }) => assert.equal(body.error.code, 'CHECK_REQUIRED'));
      // A NOT_FOUND lookup cannot carry a notice.
      const miss = (
        await send(keo, '/hospital/notices', {
          ...notice,
          checkId: (
            await send(keo, '/hospital/cover-checks', {
              facilityId: capitalHospital,
              reference: 'C'.repeat(43),
              purpose: 'admission',
            }).expect(201)
          ).body.checkId,
          idempotencyKey: randomUUID(),
        }).expect(409)
      ).body;
      assert.equal(miss.error.code, 'CHECK_REQUIRED');

      const created = (await send(keo, '/hospital/notices', notice).expect(201)).body;
      assert.equal(created.reason, 'emergency_attendance');
      assert.equal(created.visitDate, today);
      assert.equal(created.note, 'Arrived with tour guide');
      assert.equal(created.facility.id, capitalHospital);
      assert.equal(created.demonstration, true);
      // Same key and input: the first notice again, nothing new. Different input: conflict.
      const again = (await send(keo, '/hospital/notices', notice).expect(200)).body;
      assert.equal(again.id, created.id);
      await send(keo, '/hospital/notices', { ...notice, reason: 'admission' })
        .expect(409)
        .expect(({ body }) => assert.equal(body.error.code, 'IDEMPOTENCY_CONFLICT'));
      assert.equal(
        (await db.pool.query('SELECT count(*) FROM hospital_notices WHERE case_id=$1', [group.id]))
          .rows[0].count,
        '1',
      );
      // Sealed at rest; append-only even for the migration identity.
      const stored = (
        await db.pool.query('SELECT * FROM hospital_notices WHERE id=$1', [created.id])
      ).rows[0];
      assert.ok(!stored.note_cipher.includes('tour guide'));
      await assert.rejects(
        db.pool.query("UPDATE hospital_notices SET reason='admission' WHERE id=$1", [created.id]),
        /Immutable record/,
      );
      await assert.rejects(
        db.pool.query('DELETE FROM hospital_notices WHERE id=$1', [created.id]),
        /Immutable record/,
      );
      await db.tx({ userId: keoId, tenantId: keoTenant }, async (client) => {
        await client.query('SAVEPOINT write');
        await assert.rejects(
          client.query("UPDATE hospital_notices SET reason='admission' WHERE id=$1", [created.id]),
          /permission denied/,
        );
        await client.query('ROLLBACK TO SAVEPOINT write');
        // A notice cannot point at a case its lookup did not find.
        const other = await paidGroupId();
        await assert.rejects(
          client.query(
            `INSERT INTO hospital_notices(id,tenant_id,facility_id,author_id,check_id,case_id,case_tenant_id,
              membership_id,visit_date,reason,idempotency_key,request_hash)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'admission',$10,$11)`,
            [
              randomUUID(),
              keoTenant,
              capitalHospital,
              keoId,
              check.checkId,
              other,
              operator.tenant,
              traveller.membershipId,
              today,
              randomUUID(),
              'a'.repeat(64),
            ],
          ),
          /row-level security/,
        );
      });

      // Hospital side: the notice shows at Keo's facility only.
      const keoHome = (await keo.agent.get('/api/v1/hospital/home').expect(200)).body;
      assert.ok(keoHome.notices.some((n: { id: string }) => n.id === created.id));
      assert.ok(keoHome.checksToday >= 2);
      const vanhHome = (await vanh.agent.get('/api/v1/hospital/home').expect(200)).body;
      assert.ok(!vanhHome.notices.some((n: { id: string }) => n.id === created.id));
      await db.tx({ userId: vanhId, tenantId: vanhTenant }, async (client) =>
        assert.equal(
          (await client.query('SELECT 1 FROM hospital_notices WHERE id=$1', [created.id])).rowCount,
          0,
        ),
      );
      const homeText = JSON.stringify(keoHome);
      for (const secret of [traveller.name, traveller.documentNumber, group.reference, group.id])
        assert.ok(!homeText.includes(secret), `hospital home leaks ${secret}`);

      // Traveller side: the case owner sees the notice and gets an inbox entry.
      const ownView = (
        await operator.agent.get(`/api/v1/cases/${group.id}/hospital-notices`).expect(200)
      ).body;
      assert.deepEqual(
        ownView.items.map((n: { id: string; note: string }) => [n.id, n.note]),
        [[created.id, 'Arrived with tour guide']],
      );
      await unrelated.agent.get(`/api/v1/cases/${group.id}/hospital-notices`).expect(404);
      await keo.agent.get(`/api/v1/cases/${group.id}/hospital-notices`).expect(403);
      const ownInbox = (await operator.agent.get('/api/v1/notifications').expect(200)).body.items;
      const ownNote = ownInbox.find(
        (n: { kind: string; caseId: string }) =>
          n.kind === 'hospital.notice.recorded' && n.caseId === group.id,
      );
      assert.ok(ownNote);
      assert.deepEqual(ownNote.params, { reference: group.reference });
      assert.equal(ownNote.titleKey, 'notifications.hospital.notice.recorded');

      // Insurer side: insurer A holds the pre-review task, insurer B does not.
      const task = (await insurerA.agent.get('/api/v1/insurer/tasks').expect(200)).body.find(
        (t: { caseReference: string }) => t.caseReference === group.reference,
      );
      const insurerView = (
        await insurerA.agent.get(`/api/v1/insurer/tasks/${task.id}/hospital-notices`).expect(200)
      ).body;
      assert.deepEqual(
        insurerView.items.map((n: { id: string }) => n.id),
        [created.id],
      );
      await insurerB.agent.get(`/api/v1/insurer/tasks/${task.id}/hospital-notices`).expect(404);
      await operator.agent.get(`/api/v1/insurer/tasks/${task.id}/hospital-notices`).expect(403);
      const inboxOf = async (a: Actor) =>
        (await a.agent.get('/api/v1/notifications?limit=50').expect(200)).body.items.filter(
          (n: { kind: string; params: { reference?: string } }) =>
            n.kind === 'hospital.notice.recorded' && n.params.reference === group.reference,
        );
      const insurerNotes = await inboxOf(insurerA);
      assert.equal(insurerNotes.length, 1);
      assert.equal(insurerNotes[0].caseId, null);
      assert.equal((await inboxOf(insurerB)).length, 0);
      assert.equal((await inboxOf(keo)).length, 0);
      assert.equal((await inboxOf(unrelated)).length, 0);
      await db.tx({ userId: user(9), tenantId: insurerB.tenant }, async (client) =>
        assert.equal(
          (await client.query('SELECT 1 FROM hospital_notices WHERE id=$1', [created.id])).rowCount,
          0,
        ),
      );
      // Readers never see identity fields.
      for (const body of [ownView, insurerView]) {
        const text = JSON.stringify(body);
        for (const secret of [traveller.name, traveller.documentNumber, traveller.birthDate])
          assert.ok(!text.includes(secret), `notice view leaks ${secret}`);
      }
      // Fan-out is idempotent and only for the author's own notice.
      await db.tx({ userId: keoId, tenantId: keoTenant }, async (client) => {
        await client.query('SELECT hospital_notice_fanout($1)', [created.id]);
      });
      assert.equal((await inboxOf(insurerA)).length, 1);
      assert.equal(
        (
          await db.pool.query(
            "SELECT count(*) FROM audit_events WHERE case_id=$1 AND action='hospital.notice.recorded.demo'",
            [group.id],
          )
        ).rows[0].count,
        '1',
      );
      await db.tx({ userId: vanhId, tenantId: vanhTenant }, async (client) =>
        assert.rejects(
          client.query('SELECT hospital_notice_fanout($1)', [created.id]),
          /NOTICE_NOT_FOUND/,
        ),
      );
    });
  } finally {
    platform.now = realNow;
  }

  async function paidGroupId() {
    return (await send(operator, '/cases', groupDraft()).expect(201)).body.id as string;
  }
});

test('NT8: a visit notice is not sent to an insurer that declined the bind', async () => {
  const operator = await actor(user(2)),
    keo = await actor(keoId),
    insurerA = await actor(user(8));
  const { group, token } = await paidGroup(operator);
  // Insurer A's only task on this case is declined (a demonstration decision, written as the
  // owner here): no insurer holds the cover, so no insurer is told; the traveller still is.
  const task = (
    await db.pool.query(
      'SELECT id,insurer_tenant_id,insured_hash FROM insurer_tasks WHERE case_id=$1',
      [group.id],
    )
  ).rows[0];
  await db.pool.query(
    `INSERT INTO insurer_decisions(id,task_id,insurer_tenant_id,set_version,kind,outcome,reason,
      insured_hash,idempotency_key,request_hash,decided_by)
     VALUES($1,$2,$3,1,'bind','DECLINED_DEMO','Outside appetite (test)',$4,$5,$6,$7)`,
    [
      randomUUID(),
      task.id,
      task.insurer_tenant_id,
      task.insured_hash,
      randomUUID(),
      'b'.repeat(64),
      user(8),
    ],
  );
  const platform = app.get(Platform);
  const realNow = platform.now;
  platform.now = () => new Date('2026-12-02T05:00:00Z');
  try {
    await withFlag([keoTenant], async () => {
      const check = (
        await send(keo, '/hospital/cover-checks', {
          facilityId: capitalHospital,
          reference: token,
          purpose: 'admission',
        }).expect(201)
      ).body;
      await send(keo, '/hospital/notices', {
        checkId: check.checkId,
        visitDate: vientianeDate(platform.now()),
        reason: 'admission',
        idempotencyKey: randomUUID(),
      }).expect(201);
    });
  } finally {
    platform.now = realNow;
  }
  const notes = async (a: Actor) =>
    (await a.agent.get('/api/v1/notifications?limit=50').expect(200)).body.items.filter(
      (n: { kind: string; params: { reference?: string } }) =>
        n.kind === 'hospital.notice.recorded' && n.params.reference === group.reference,
    ).length;
  assert.equal(await notes(operator), 1);
  assert.equal(await notes(insurerA), 0);
});

test('short reference lookup: only with the matching date of birth, recorded either way', async () => {
  const operator = await actor(user(2)),
    keo = await actor(keoId),
    vanh = await actor(vanhId);
  const { group, token } = await paidGroup(operator);
  const birthDate = group.payload.travellers[0].birthDate as string;
  const ref = formatShortRef(await shortRefFromToken(token));
  const platform = app.get(Platform);
  const realNow = platform.now;
  platform.now = () => new Date('2026-12-02T05:00:00Z');
  const check = (a: Actor, body: Record<string, unknown>) =>
    send(a, '/hospital/cover-checks', {
      facilityId: capitalHospital,
      purpose: 'outpatient_visit',
      ...body,
    });
  const outcomes = async () =>
    (
      await db.pool.query(
        'SELECT outcome FROM hospital_cover_checks WHERE actor_id=$1 ORDER BY created_at',
        [keoId],
      )
    ).rows.map((r) => r.outcome as string);
  try {
    await withFlag([keoTenant, vanhTenant], async () => {
      const before = (await outcomes()).length;
      // Typed as printed, in lower case: found with the right date of birth, same card as the QR.
      const viaRef = (await check(keo, { reference: ref.toLowerCase(), birthDate }).expect(201))
        .body;
      const viaQr = (await check(keo, { reference: token }).expect(201)).body;
      assert.equal(viaRef.outcome, 'FOUND');
      assert.deepEqual(viaRef.card, viaQr.card);
      assert.ok(!JSON.stringify(viaRef).includes(birthDate), 'birth date never echoed');
      // A wrong date of birth answers exactly like an unknown reference.
      const wrong = (await check(keo, { reference: ref, birthDate: '1991-02-02' }).expect(201))
        .body;
      const unknown = (await check(keo, { reference: 'ZZZZ-ZZZZ', birthDate }).expect(201)).body;
      assert.equal(wrong.outcome, 'NOT_FOUND');
      assert.equal(wrong.card, null);
      assert.deepEqual(
        { ...wrong, checkId: '', checkedAt: '' },
        { ...unknown, checkId: '', checkedAt: '' },
      );
      // Every attempt is recorded; no birth date is kept anywhere in the check rows.
      assert.deepEqual((await outcomes()).slice(before), [
        'FOUND',
        'FOUND',
        'NOT_FOUND',
        'NOT_FOUND',
      ]);
      const rows = (
        await db.pool.query('SELECT * FROM hospital_cover_checks WHERE actor_id=$1', [keoId])
      ).rows;
      assert.ok(!JSON.stringify(rows).includes(birthDate));
      // Without a date of birth a short reference is refused before any lookup.
      const refused = await check(keo, { reference: ref }).expect(400);
      assert.equal(refused.body.error.code, 'BIRTH_DATE_REQUIRED');
      assert.equal((await outcomes()).length, before + 4);
      await check(keo, { reference: ref, birthDate: '02/01/1990' }).expect(400);
      // Another hospital's staff cannot use this facility, short reference or not.
      const denied = await check(vanh, { reference: ref, birthDate }).expect(403);
      assert.equal(denied.body.error.code, 'FACILITY_DENIED');
    });
    // The candidate function answers no one but facility staff (runtime role, RLS context).
    await assert.rejects(
      db.tx({ userId: user(2), tenantId: operator.tenant }, (c) =>
        c.query('SELECT * FROM hospital_short_ref_candidates($1,$2)', [
          capitalHospital,
          hash(token).slice(0, 10),
        ]),
      ),
      /FACILITY_DENIED/,
    );
  } finally {
    platform.now = realNow;
  }
});

test('delegated demo ePolicy: hospital and public verify say who issued it for which insurer', async () => {
  const { id: operatorId, who: operator } = await ownActor('submitter', 'operator'),
    keo = await actor(keoId);
  const { group, token } = await paidGroup(operator);
  // The read path only: record the delegated demo bind the issue-after-payment flow writes
  // (migration 059) on this paid quote, then read it as each viewer.
  const quoteId = (
    await db.pool.query(
      'SELECT q.id FROM quotes q JOIN cases c ON c.current_snapshot=q.snapshot_id WHERE c.id=$1',
      [group.id],
    )
  ).rows[0].id;
  await db.pool.query(
    "INSERT INTO bind_attempts(id,case_id,tenant_id,quote_id,status,authority) VALUES($1,$2,$3,$4,'SIMULATED_CONFIRMED','delegated_demo')",
    [randomUUID(), group.id, operator.tenant, quoteId],
  );
  const agency = (
    await db.pool.query('SELECT name FROM organisations WHERE id=$1', [operator.tenant])
  ).rows[0].name as string;
  const insurer = await db.tx({ userId: operatorId, tenantId: operator.tenant }, async (c) =>
    insurerName(await insurerDirectory(c), 'demo-a'),
  );
  const expected = { by: agency, onBehalfOf: insurer };
  const platform = app.get(Platform);
  const realNow = platform.now;
  platform.now = () => new Date('2026-12-02T05:00:00Z');
  const rule = randomUUID();
  await db.pool.query(
    "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'traveller.public-verify',$2,true)",
    [rule, operator.tenant],
  );
  try {
    await withFlag([keoTenant], async () => {
      const card = (
        await send(keo, '/hospital/cover-checks', {
          facilityId: capitalHospital,
          reference: token,
          purpose: 'admission',
        }).expect(201)
      ).body.card;
      assert.equal(card.validity, 'VALID');
      assert.deepEqual(card.insurer, { status: 'DELEGATED_REVIEW_PENDING' });
      assert.deepEqual(card.ePolicy, { status: 'EPOLICY_ISSUED_DEMO' });
      assert.deepEqual(card.issue, expected);
    });
    const view = (
      await request(app.getHttpServer())
        .post('/api/v1/public/verification')
        .set('Origin', origin)
        .send({ token })
        .expect(201)
    ).body;
    assert.equal(view.validity, 'VALID');
    assert.equal(view.insurance.status, 'DELEGATED_REVIEW_PENDING');
    assert.deepEqual(view.issue, expected);
    assert.equal(view.noCoverage, true);
    // Only names: no case reference, id, document or birth date rides along.
    const text = JSON.stringify(view.issue);
    for (const secret of [group.reference, group.id, group.payload.travellers[0].birthDate])
      assert.ok(!text.includes(secret), `issue line leaks ${secret}`);
  } finally {
    platform.now = realNow;
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=$1', [rule]);
  }
});

test('a simulator bind (not delegated) shows no issuer line', () => {
  const card = coverCard(
    {
      traveller: { name: 'A B' },
      trip: { startDate: '2026-12-01', endDate: '2026-12-03' },
      matching: true,
      statuses: { insurance: { status: 'DEMO_CONFIRMED' } },
      paymentStatus: 'SIMULATED_SUCCEEDED',
      bindStatus: 'SIMULATED_CONFIRMED',
      issue: null,
    },
    '2026-12-02',
  );
  assert.equal(card.ePolicy.status, 'EPOLICY_NOT_ISSUED');
  assert.equal('issue' in card, false);
  // A QR that no longer matches the insured version never shows an issuer.
  const stale = coverCard(
    {
      traveller: { name: 'A B' },
      trip: { startDate: '2026-12-01', endDate: '2026-12-03' },
      matching: false,
      statuses: { insurance: { status: 'CANNOT_CONFIRM' } },
      paymentStatus: null,
      bindStatus: null,
      issue: { by: 'Agency', onBehalfOf: 'Insurer' },
    },
    '2026-12-02',
  );
  assert.equal('issue' in stale, false);
});
