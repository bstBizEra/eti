import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import {
  discloseList,
  discloseOne,
  discloseSplit,
  discloseSplitTable,
  type GovCount,
  type GovDashboard,
} from '../shared/govDashboard.js';

// Government oversight dashboard (ADR-058, migration 053). This file writes its own
// government tenants, officers and aggregate cells in the year 2099, which no seed uses,
// so it never races other test files; it removes them afterwards.

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const uid = () => randomUUID();
const ministry = uid(),
  provinceOffice = uid(),
  districtOffice = uid(),
  darkOffice = uid(); // flag stays off here
const national = uid(),
  provincial = uid(), // Attapeu (17)
  district = uid(), // Sanamxay (1703)
  dark = uid(),
  staffInGov = uid(); // non-government role inside a government tenant
const rules: string[] = [];

type CellSpec = [string, string, number, number | null, string | null, number];
const cells: CellSpec[] = [
  // period, metric, province, district, checkpoint, value
  ['2099-02-01', 'insured_travellers', 17, 1701, null, 120],
  ['2099-02-01', 'insured_travellers', 17, 1702, null, 40],
  ['2099-02-01', 'insured_travellers', 17, 1703, null, 3],
  ['2099-02-01', 'insured_travellers', 17, 1704, null, 55],
  ['2099-02-01', 'insured_travellers', 15, 1501, null, 30],
  ['2099-02-01', 'hospital_visits', 17, 1701, null, 3],
  ['2099-02-01', 'hospital_visits', 17, 1702, null, 7],
  ['2099-02-01', 'hospital_visits', 17, 1704, null, 2],
  ['2099-02-01', 'hospital_visits', 15, 1501, null, 2],
  ['2099-02-01', 'traveller_nights', 17, 1701, null, 400],
  ['2099-02-01', 'border_crossings', 17, null, '37', 210],
  ['2099-02-01', 'border_crossings', 15, null, '35', 4],
  ['2099-01-01', 'insured_travellers', 17, 1701, null, 100],
];

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  for (const tenant of [ministry, provinceOffice, districtOffice, darkOffice])
    await db.pool.query(
      "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic government office','government')",
      [tenant],
    );
  for (const [user, tenant, role, scope, code] of [
    [national, ministry, 'gov_ministry', 'national', 'LA'],
    [provincial, provinceOffice, 'gov_province', 'province', '17'],
    [district, districtOffice, 'gov_district', 'district', '1703'],
    [dark, darkOffice, 'gov_department', 'national', 'LA'],
    [staffInGov, ministry, 'staff', null, null],
  ] as const) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic gov test')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
    if (scope)
      await db.pool.query(
        "INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version) VALUES($1,$2,$3,$4,$5,'Synthetic area','test')",
        [uid(), user, tenant, scope, code],
      );
  }
  for (const tenant of [ministry, provinceOffice, districtOffice]) {
    const rule = uid();
    rules.push(rule);
    await db.pool.query(
      "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'gov.dashboard',$2,true)",
      [rule, tenant],
    );
  }
  for (const [period, metric, province, d, checkpoint, value] of cells)
    await db.pool.query(
      `INSERT INTO gov_stat_cells(period,metric,province_id,district_id,checkpoint_code,value,catalog_version)
       VALUES($1,$2,$3,$4,$5,$6,'test')`,
      [period, metric, province, d, checkpoint, value],
    );
});
after(async () => {
  if (db) {
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [rules]);
    await db.pool.query("DELETE FROM gov_stat_cells WHERE period >= '2099-01-01'");
  }
  await app?.close();
});

async function actor(userId: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, me: body as { tenantId: string; flags: Record<string, boolean> } };
}
const dashboard = async (userId: string, query = '', status = 200) => {
  const { agent } = await actor(userId);
  const res = await agent.get('/api/v1/gov/dashboard' + query).expect(status);
  return res.body as GovDashboard & { error?: { code: string } };
};

/** Every disclosed count in a response, wherever it sits. */
function allCounts(value: unknown, into: GovCount[] = []): GovCount[] {
  if (Array.isArray(value)) value.forEach((v) => allCounts(v, into));
  else if (value && typeof value === 'object') {
    if ('withheld' in value && 'value' in value) into.push(value as GovCount);
    else Object.values(value).forEach((v) => allCounts(v, into));
  }
  return into;
}

test('individual and group travellers are disclosed together with their total (ADR-073)', () => {
  const one = (v: number) => discloseOne(v, 5);
  const shown = (v: number): GovCount => ({ value: v, withheld: null });
  const secondary: GovCount = { value: null, withheld: 'secondary' };
  // 23 = 3 individual (small) + 20 group: the group part would give the 3 away.
  assert.deepEqual(discloseSplit(one(23), one(3), one(20)), [
    { value: null, withheld: 'small' },
    secondary,
  ]);
  // A withheld total withholds both parts; a zero part stays zero.
  assert.deepEqual(discloseSplit(secondary, one(30), one(0)), [secondary, shown(0)]);
  assert.deepEqual(discloseSplit(one(50), one(10), one(40)), [shown(10), shown(40)]);

  // Table: rows A, B, C. B's individual part is small; its group part is hidden in the row,
  // and then the group column hides one more cell so its total cannot give B away.
  const raw: [number[], number[], number[]] = [
    [100, 24, 60],
    [40, 3, 20],
    [60, 21, 40],
  ];
  const [total, individual, group] = discloseSplitTable(raw, [
    discloseList(raw[0], 5),
    discloseList(raw[1], 5),
    discloseList(raw[2], 5),
  ]);
  assert.deepEqual(
    total.map((c) => c.value),
    [100, 24, 60],
  );
  assert.equal(individual[1].withheld, 'small');
  assert.equal(group[1].withheld, 'secondary');
  // Every row and every column now has zero or at least two withheld parts.
  for (const col of [individual, group]) assert.notEqual(col.filter((c) => c.withheld).length, 1);
  for (let i = 0; i < 3; i++)
    assert.notEqual([individual[i], group[i]].filter((c) => c.withheld).length, 1);
});

test('small-cell rule withholds 1..min-1 and one partner cell when only one is small', () => {
  assert.deepEqual(discloseList([10, 3, 0, 40], 5), [
    { value: null, withheld: 'secondary' },
    { value: null, withheld: 'small' },
    { value: 0, withheld: null },
    { value: 40, withheld: null },
  ]);
  // Two small cells already protect each other: no secondary withholding.
  assert.deepEqual(
    discloseList([2, 3, 40], 5).map((c) => c.withheld),
    ['small', 'small', null],
  );
});

test('the dashboard is dark (404) while gov.dashboard is off for the officer', async () => {
  const { me } = await actor(dark);
  assert.equal(me.flags['gov.dashboard'], false);
  const body = await dashboard(dark, '', 404);
  assert.equal(body.error?.code, 'NOT_FOUND');
});

test('a non-government role in a government tenant is refused (403)', async () => {
  const body = await dashboard(staffInGov, '', 403);
  assert.equal(body.error?.code, 'ROLE_DENIED');
});

test('a national officer sees every province, with small counts withheld', async () => {
  const d = await dashboard(national, '?period=2099-02');
  assert.equal(d.area.level, 'national');
  assert.equal(d.period, '2099-02');
  assert.equal(d.synthetic, true);
  assert.equal(d.aggregatesOnly, true);
  assert.deepEqual(d.totals.insured_travellers, { value: 248, withheld: null });
  assert.deepEqual(d.totals.border_crossings, { value: 214, withheld: null });
  const byProvince = Object.fromEntries(d.breakdown.map((r) => [r.code, r]));
  assert.deepEqual(Object.keys(byProvince).sort(), ['15', '17']);
  assert.equal(byProvince['17'].name.en, 'Attapu (Attapeu)');
  assert.equal(byProvince['17'].counts.insured_travellers.value, 218);
  assert.equal(byProvince['17'].canOpen, true);
  // Hospital visits: 15 has 2 (small), so 17's 12 is withheld too (secondary).
  assert.deepEqual(byProvince['15'].counts.hospital_visits, { value: null, withheld: 'small' });
  assert.deepEqual(byProvince['17'].counts.hospital_visits, {
    value: null,
    withheld: 'secondary',
  });
  const crossings = Object.fromEntries(d.checkpoints.map((c) => [c.code, c.count]));
  // Only one checkpoint is small, so the other is withheld too: 214 - x cannot reveal it.
  assert.deepEqual(crossings['37'], { value: null, withheld: 'secondary' });
  assert.deepEqual(crossings['35'], { value: null, withheld: 'small' });
  // No count from 1 to minCell-1 ever leaves the server.
  for (const c of allCounts(d))
    assert.ok(c.value === null || c.value === 0 || c.value >= d.minCell, JSON.stringify(c));
  // Months: 2099-01 then 2099-02 lead the trend for the national view.
  assert.equal(d.periods[0], '2099-02');
  assert.deepEqual(d.trend.at(-1), { period: '2099-02', count: { value: 248, withheld: null } });
});

test('the response carries counts only: no person, case or traveller field', async () => {
  const d = await dashboard(national, '?period=2099-02');
  const text = JSON.stringify(d);
  for (const key of ['traveller_key', 'masked_name', 'reference', 'passport', 'userId', 'caseId'])
    assert.ok(!text.includes(`"${key}"`), key);
});

test('a province officer sees only their province and its districts', async () => {
  const d = await dashboard(provincial, '?period=2099-02');
  assert.equal(d.area.level, 'province');
  assert.equal(d.area.provinceId, '17');
  assert.deepEqual(
    d.trail.map((a) => a.level),
    ['province'],
  );
  assert.equal(d.totals.insured_travellers.value, 218);
  const byDistrict = Object.fromEntries(d.breakdown.map((r) => [r.code, r.counts]));
  assert.deepEqual(Object.keys(byDistrict).sort(), ['1701', '1702', '1703', '1704']);
  assert.deepEqual(byDistrict['1703'].insured_travellers, { value: null, withheld: 'small' });
  // The smallest other district (40) is withheld so 1703 cannot be worked out.
  assert.deepEqual(byDistrict['1702'].insured_travellers, { value: null, withheld: 'secondary' });
  assert.deepEqual(
    d.checkpoints.map((c) => c.code),
    ['37'],
  );
  // Opening one of their districts works; another province or its district is refused.
  const inside = await dashboard(provincial, '?period=2099-02&district=1701');
  assert.equal(inside.area.level, 'district');
  assert.deepEqual(
    inside.trail.map((a) => a.level),
    ['province', 'district'],
  );
  assert.equal(
    (await dashboard(provincial, '?province=15', 403)).error?.code,
    'OUTSIDE_JURISDICTION',
  );
  assert.equal(
    (await dashboard(provincial, '?district=1501', 403)).error?.code,
    'OUTSIDE_JURISDICTION',
  );
});

test('a district officer sees one district and no checkpoints', async () => {
  const d = await dashboard(district, '?period=2099-02');
  assert.equal(d.area.level, 'district');
  assert.equal(d.area.districtId, '1703');
  assert.deepEqual(d.totals.insured_travellers, { value: null, withheld: 'small' });
  assert.deepEqual(d.breakdown, []);
  assert.deepEqual(d.checkpoints, []);
  assert.equal(
    (await dashboard(district, '?province=17', 403)).error?.code,
    'OUTSIDE_JURISDICTION',
  );
  assert.equal(
    (await dashboard(district, '?district=1701', 403)).error?.code,
    'OUTSIDE_JURISDICTION',
  );
});

test('bad query values are rejected', async () => {
  for (const q of ['?period=2099-13', '?province=abc', '?extra=1'])
    assert.equal((await dashboard(national, q, 400)).error?.code, 'VALIDATION_FAILED', q);
});

test('RLS: the runtime role returns only cells inside the actor jurisdiction', async () => {
  const count = (userId: string, tenantId: string) =>
    db.tx({ userId, tenantId }, async (q) =>
      Number(
        (
          await q.query<{ n: string }>(
            "SELECT count(*) AS n FROM gov_stat_cells WHERE period >= '2099-01-01'",
          )
        ).rows[0].n,
      ),
    );
  assert.equal(await count(national, ministry), cells.length);
  // Province 17: every row of 17, district and checkpoint cells alike.
  assert.equal(await count(provincial, provinceOffice), cells.filter((c) => c[2] === 17).length);
  assert.equal(await count(district, districtOffice), 1);
  // eTravel staff in a government tenant, and a signed-out context, read nothing.
  assert.equal(await count(staffInGov, ministry), 0);
  assert.equal(await count(uid(), uid()), 0);
  // The runtime role cannot write cells or the disclosure policy.
  await assert.rejects(
    db.tx({ userId: national, tenantId: ministry }, (q) =>
      q.query('UPDATE gov_dashboard_policy SET min_cell=3'),
    ),
  );
  await assert.rejects(
    db.tx({ userId: national, tenantId: ministry }, (q) =>
      q.query(
        "INSERT INTO gov_stat_cells(period,metric,province_id,district_id,value,catalog_version) VALUES('2099-03-01','sos_cases',17,1701,1,'x')",
      ),
    ),
  );
});
