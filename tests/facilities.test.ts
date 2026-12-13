import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Auth } from '../server/auth.js';
import { Database } from '../server/database.js';
import type { Facility, FacilityDirectory } from '../shared/contracts.js';

// Hospital finder directory API (ADR-029, migration 021): any signed-in role reads active
// rows; only admin and staff write; RLS repeats both rules for the runtime role.

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const admin = 2901,
  staff = 2902;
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
  await app?.close();
});
async function actor(n: number) {
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: user(n) })
    .expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf as string, tenant: body.tenantId as string, n };
}
type Actor = Awaited<ReturnType<typeof actor>>;
const write = (a: Actor, method: 'post' | 'put', path: string, body: unknown) =>
  a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);
const sample = (overrides: Record<string, unknown> = {}) => ({
  nameEn: `Synthetic Test Clinic ${randomUUID().slice(0, 6)} (sample)`,
  nameLo: 'ຄລີນິກທົດສອບ ຈຳລອງ (ຕົວຢ່າງ)',
  kind: 'clinic',
  provinceId: '9',
  districtId: '901',
  address: 'Sample Road 9',
  phone: '+856 00 000 0901',
  openingHours: 'Daily 08:00–16:00',
  openingHoursLo: 'ທຸກມື້ 08:00–16:00',
  emergency24h: false,
  latitude: 19.45,
  longitude: 103.19,
  source: 'Synthetic API test',
  verifiedOn: '2026-12-01',
  ...overrides,
});

test('every signed-in role reads the active directory; anonymous requests are refused', async () => {
  await request(app.getHttpServer()).get('/api/v1/facilities').expect(401);
  // customer, submitter, tourism, security, insurer, preparer, province officer, border, admin, staff
  for (const n of [1, 2, 3, 4, 8, 7, 13, 14, admin, staff]) {
    const a = await actor(n);
    const { body } = await a.agent.get('/api/v1/facilities').expect(200);
    const directory = body as FacilityDirectory;
    assert.ok(directory.items.length >= 5, `role ${n} sees the seeded sample rows`);
    assert.ok(directory.items.every((f) => f.active));
    assert.ok(directory.items.every((f) => f.nameEn.includes('(sample)')));
    assert.equal(directory.provinces.length, 18);
    assert.equal(directory.province, null);
  }
});

test('the province filter returns only that province, emergency-capable first', async () => {
  const a = await actor(6);
  const { body } = await a.agent.get('/api/v1/facilities?province=6').expect(200);
  const directory = body as FacilityDirectory;
  assert.equal(directory.province, '6');
  assert.ok(directory.items.length >= 2);
  assert.ok(directory.items.every((f) => f.province.id === '6'));
  assert.equal(directory.items[0].emergency24h, true);
  const provincial = directory.items.find(
    (f) => f.nameEn === 'Synthetic Provincial Hospital (sample)',
  )!;
  assert.equal(provincial.province.en, 'Louang Phabang');
  assert.equal(provincial.district.en, 'Luangprabang');
  assert.equal(provincial.verifiedOn, '2026-11-28');
  // The retired sample clinic never reaches a traveller.
  assert.ok(!directory.items.some((f) => f.nameEn.includes('Retired')));
  const none = (await a.agent.get('/api/v1/facilities?province=18').expect(200))
    .body as FacilityDirectory;
  assert.deepEqual(none.items, []);
  for (const bad of ['99', 'abc', '6;DROP']) {
    const res = await a.agent.get('/api/v1/facilities?province=' + encodeURIComponent(bad));
    assert.equal(res.status, 400, bad);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  }
  await a.agent.get('/api/v1/facilities?other=1').expect(400);
});

test('only admin and staff write the directory; every other role is refused', async () => {
  for (const n of [1, 2, 3, 4, 7, 8, 13, 14]) {
    const a = await actor(n);
    const res = await write(a, 'post', '/facilities', sample()).expect(403);
    assert.equal(res.body.error.code, 'FORBIDDEN');
  }
  const seeded = (await (await actor(1)).agent.get('/api/v1/facilities').expect(200)).body
    .items[0] as Facility;
  const customer = await actor(1);
  await write(customer, 'put', `/facilities/${seeded.id}`, sample()).expect(403);
  // Without CSRF the editor is refused too.
  const editor = await actor(admin);
  await editor.agent.post('/api/v1/facilities').set('Origin', origin).send(sample()).expect(403);
});

test('an editor creates, updates and retires a facility; travellers see the change', async () => {
  for (const n of [admin, staff]) {
    const editor = await actor(n);
    const created = (await write(editor, 'post', '/facilities', sample()).expect(201))
      .body as Facility;
    assert.equal(created.kind, 'clinic');
    assert.equal(created.province.en, 'Xiangkhoang');
    assert.equal(created.district.en, 'Pek');
    assert.equal(created.verifiedOn, '2026-12-01');
    assert.deepEqual(created.insurerNetworks, []);
    assert.equal(created.openingHoursLo, 'ທຸກມື້ 08:00–16:00');
    const traveller = await actor(1);
    const listed = (await traveller.agent.get('/api/v1/facilities?province=9').expect(200)).body
      .items as Facility[];
    assert.ok(listed.some((f) => f.id === created.id));

    const updated = (
      await write(
        editor,
        'put',
        `/facilities/${created.id}`,
        sample({
          nameEn: created.nameEn,
          emergency24h: true,
          verifiedOn: null,
          phone: null,
          openingHoursLo: 'ເປີດທຸກມື້, 24 ຊົ່ວໂມງ',
        }),
      ).expect(200)
    ).body as Facility;
    assert.equal(updated.emergency24h, true);
    assert.equal(updated.openingHoursLo, 'ເປີດທຸກມື້, 24 ຊົ່ວໂມງ');
    assert.equal(updated.verifiedOn, null);
    assert.equal(updated.phone, null);

    await write(
      editor,
      'put',
      `/facilities/${created.id}`,
      sample({ nameEn: created.nameEn, active: false }),
    ).expect(200);
    const after = (await traveller.agent.get('/api/v1/facilities?province=9').expect(200)).body
      .items as Facility[];
    assert.ok(!after.some((f) => f.id === created.id));
    // Editors can still see retired rows when they ask; travellers cannot.
    const all = (
      await editor.agent.get('/api/v1/facilities?province=9&includeInactive=true').expect(200)
    ).body.items as Facility[];
    assert.ok(all.some((f) => f.id === created.id && !f.active));
    const asked = (
      await traveller.agent.get('/api/v1/facilities?province=9&includeInactive=true').expect(200)
    ).body.items as Facility[];
    assert.ok(!asked.some((f) => f.id === created.id));
  }
  const editor = await actor(admin);
  await write(editor, 'put', `/facilities/${randomUUID()}`, sample()).expect(404);
  await write(editor, 'put', '/facilities/not-a-uuid', sample()).expect(400);
});

test('directory writes are validated', async () => {
  const editor = await actor(staff);
  const invalid: Record<string, unknown>[] = [
    { nameEn: '' },
    { kind: 'pharmacy' },
    { provinceId: '6', districtId: '901' }, // district outside the province
    { provinceId: '99', districtId: '9901' },
    { phone: 'call me' },
    { phone: '+856 21<script>' },
    { latitude: 91 },
    { latitude: 18, longitude: null },
    { source: '' },
    { verifiedOn: '2026-13-01' },
    { openingHoursLo: 'ທ'.repeat(201) },
    { insurerNetworks: Array.from({ length: 21 }, (_, i) => `n${i}`) },
    { extra: true },
  ];
  for (const change of invalid) {
    const res = await write(editor, 'post', '/facilities', sample(change));
    assert.equal(res.status, 400, JSON.stringify(change));
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  }
});

test('RLS: the runtime role alone cannot read anonymously or write without an editor membership', async () => {
  const anyId = (await (await actor(1)).agent.get('/api/v1/facilities').expect(200)).body.items[0]
    .id as string;
  // Anonymous transaction: nothing visible.
  const anonymous = await db.tx(
    undefined,
    async (c) => (await c.query('SELECT id FROM facilities')).rowCount,
  );
  assert.equal(anonymous, 0);
  const customer = { userId: user(1), tenantId: '00000000-0000-4000-8000-000000000101' };
  // A customer inserting directly is refused by the policy.
  await assert.rejects(
    db.tx(customer, (c) =>
      c.query(
        `INSERT INTO facilities(id,name_en,name_lo,kind,province_id,district_id,catalog_version,source,created_by,updated_by)
         VALUES($1,'x','x','clinic',1,101,'v','s',$2,$2)`,
        [randomUUID(), user(1)],
      ),
    ),
    /row-level security/,
  );
  // A customer update matches no row; retired rows stay hidden from them.
  const updated = await db.tx(
    customer,
    async (c) =>
      (await c.query("UPDATE facilities SET name_en='changed' WHERE id=$1", [anyId])).rowCount,
  );
  assert.equal(updated, 0);
  const retired = await db.tx(
    customer,
    async (c) => (await c.query('SELECT 1 FROM facilities WHERE NOT active')).rowCount,
  );
  assert.equal(retired, 0);
  // An admin acting in another tenant (no admin membership there) is not an editor.
  const wrongTenant = { userId: user(admin), tenantId: '00000000-0000-4000-8000-000000000101' };
  await assert.rejects(
    db.tx(wrongTenant, (c) =>
      c.query(
        `INSERT INTO facilities(id,name_en,name_lo,kind,province_id,district_id,catalog_version,source,created_by,updated_by)
         VALUES($1,'x','x','clinic',1,101,'v','s',$2,$2)`,
        [randomUUID(), user(admin)],
      ),
    ),
    /row-level security/,
  );
  // An editor cannot write as someone else, delete, or move the creation stamp.
  const editor = { userId: user(admin), tenantId: '00000000-0000-4000-8000-000000002900' };
  await assert.rejects(
    db.tx(editor, (c) =>
      c.query(
        `INSERT INTO facilities(id,name_en,name_lo,kind,province_id,district_id,catalog_version,source,created_by,updated_by)
         VALUES($1,'x','x','clinic',1,101,'v','s',$2,$2)`,
        [randomUUID(), user(staff)],
      ),
    ),
    /row-level security/,
  );
  await assert.rejects(
    db.tx(editor, (c) => c.query('DELETE FROM facilities WHERE id=$1', [anyId])),
    /permission denied/,
  );
  await assert.rejects(
    db.tx(editor, (c) => c.query('UPDATE facilities SET created_at=now() WHERE id=$1', [anyId])),
    /permission denied/,
  );
});

test('a case summary carries its destination province for the finder default', async () => {
  const a = await actor(1);
  const draft = {
    kind: 'individual',
    destination: 'Luang Prabang',
    destinationPlace: {
      catalogVersion: 'lao-datamaps-6e9a38a-2026-06-05',
      province: { id: '6', lo: 'ຫຼວງພະບາງ', en: 'Louang Phabang' },
      district: { id: '601', lo: '', en: 'Luangprabang' },
    },
    startDate: '2026-12-01',
    endDate: '2026-12-02',
    travellers: [
      {
        name: 'Synthetic Traveller',
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: 'TEST-' + randomUUID().slice(0, 8),
      },
    ],
    itinerary: [],
  };
  const lo = (
    await import('../public/reference/lao-places.json', { with: { type: 'json' } })
  ).default.districts.find((d: { did: number }) => d.did === 601)!.name_lo;
  draft.destinationPlace.district.lo = lo;
  const created = (await write(a, 'post', '/cases', draft).expect(201)).body;
  const list = (await a.agent.get('/api/v1/cases').expect(200)).body as {
    id: string;
    destinationProvinceId?: string;
  }[];
  assert.equal(list.find((c) => c.id === created.id)?.destinationProvinceId, '6');
});

test('S5 (ADR-097): admin or staff of a non-operations organisation is not a directory editor', async () => {
  // A dedicated agency with its own admin: never the operations organisation.
  const agency = randomUUID(),
    agencyAdmin = randomUUID();
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'S5 test agency','agency')",
    [agency],
  );
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1::uuid,'s5-test',$1::text,'S5 Admin')",
    [agencyAdmin],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'admin')", [
    agencyAdmin,
    agency,
  ]);
  const ctx = { userId: agencyAdmin, tenantId: agency };
  const editor = await db.tx(
    ctx,
    async (c) => (await c.query('SELECT actor_is_directory_editor() AS e')).rows[0].e,
  );
  assert.equal(editor, false);
  await assert.rejects(
    db.tx(ctx, (c) =>
      c.query(
        `INSERT INTO facilities(id,name_en,name_lo,kind,province_id,district_id,catalog_version,source,created_by,updated_by)
         VALUES($1,'x','x','clinic',1,101,'v','s',$2,$2)`,
        [randomUUID(), agencyAdmin],
      ),
    ),
    /row-level security/,
  );
  // The API refuses before any write: 403 OPERATIONS_ONLY.
  const cookies: string[] = [];
  const { csrf } = await app.get(Auth).session(agencyAdmin, {
    cookie: (name: string, value: string) => cookies.push(`${name}=${value}`),
  } as never);
  const res = await request(app.getHttpServer())
    .post('/api/v1/facilities')
    .set('Origin', origin)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', csrf)
    .send(sample())
    .expect(403);
  assert.equal(res.body.error.code, 'OPERATIONS_ONLY');
  // The operations admin and staff remain editors.
  for (const n of [admin, staff]) {
    const ops = { userId: user(n), tenantId: '00000000-0000-4000-8000-000000002900' };
    const ok = await db.tx(
      ops,
      async (c) => (await c.query('SELECT actor_is_directory_editor() AS e')).rows[0].e,
    );
    assert.equal(ok, true);
  }
});
