import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { govDashboard } from '../server/govDashboard.js';
import { runGovRollup, vientianeMonth } from '../server/govRollup.js';
import { nextNightlyRun, nightlyPeriods, runNightlyOnce } from '../server/govNightly.js';
import { borders, checkpointProvinces, destinationIds, places } from '../server/references.js';

// Government dashboard rollup job (ADR-070, migration 060). Every fixture is written inside a
// transaction that is rolled back, in March 2098, which nothing else uses; so this file never
// changes what the other test files see, the live dashboard policy included.

let app: INestApplication, db: Database;
const uid = () => randomUUID();
const period = '2098-03-01';
const map = () => JSON.stringify(checkpointProvinces());

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin: 'http://127.0.0.1:5180', devLogin: true });
  db = app.get(Database);
});
after(async () => {
  if (db) await db.pool.query("DELETE FROM gov_rollup_runs WHERE period < '2098-01-01'");
  await app?.close();
});

/** Runs fn in a transaction that is always rolled back. */
async function rolledBack(fn: (c: PoolClient) => Promise<void>) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

async function rollup(c: PoolClient, month = period) {
  await c.query('SAVEPOINT job');
  await c.query('SET LOCAL ROLE etravel_gov_job');
  const { rows } = await c.query<{ n: number }>(
    'SELECT gov_rollup_month($1::date,$2::jsonb,$3,$4) AS n',
    [month, map(), places.version, borders.version],
  );
  await c.query('RESET ROLE');
  await c.query('RELEASE SAVEPOINT job');
  return rows[0].n;
}
async function cells(c: PoolClient, month = period) {
  const { rows } = await c.query<{
    metric: string;
    province_id: number;
    district_id: number | null;
    checkpoint_code: string | null;
    value: number;
    synthetic: boolean;
  }>(
    `SELECT metric,province_id,district_id,checkpoint_code,value,synthetic FROM gov_stat_cells
      WHERE source='activity_rollup' AND period=$1::date ORDER BY metric,province_id,district_id,checkpoint_code`,
    [month],
  );
  return rows;
}

/** Synthetic activity in March 2098, one or more rows for every metric the job counts. */
async function fixtures(c: PoolClient) {
  const q = (sql: string, args: unknown[] = []) => c.query(sql, args);
  const at = (day: number, hour = 12) => `2098-03-${String(day).padStart(2, '0')}T${hour}:00:00Z`;
  const user = async () => {
    const id = uid();
    await q(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1::text::uuid,'local-development',$1::text,'Synthetic')",
      [id],
    );
    return id;
  };
  const org = async (kind: string) => {
    const id = uid();
    await q("INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic rollup org',$2)", [
      id,
      kind,
    ]);
    return id;
  };
  const agency = await org('agency'),
    insurer = await org('insurer'),
    hospital = await org('hospital'),
    border = await org('government'),
    desk = await org('operator');
  const owner = await user(),
    reviewer = await user(),
    officer = await user(),
    staff = await user();
  await q("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'submitter')", [
    owner,
    agency,
  ]);
  await q("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'border')", [
    officer,
    border,
  ]);

  const kase = async () => {
    const id = uid(),
      snap = uid();
    await q(
      "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,$4,'group','SUBMITTED','sealed')",
      [id, agency, owner, 'RLP-' + id.slice(0, 8).toUpperCase()],
    );
    await q(
      "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,purpose) VALUES($1,$2,$3,1,'sealed','h','i','teletour')",
      [snap, id, agency],
    );
    return { id, snap };
  };

  // Insured travellers: two accepted groups to Luangprabang (601), one declined (not counted),
  // one with a free-text destination (not counted), one starting in April (not counted).
  const task = async (
    place: [number, number] | null,
    start: string,
    end: string,
    bands: Record<string, number>,
    outcome: string | null,
    delegated = false,
  ) => {
    const k = await kase();
    const quote = uid(),
      pay = uid(),
      id = uid();
    await q(
      "INSERT INTO quotes(id,case_id,tenant_id,snapshot_id,insured_hash,product_id,product_name,terms_version,amount_minor,currency,expires_at) VALUES($1,$2,$3,$4,'i','p','P','t',100,'USD',now())",
      [quote, k.id, agency, k.snap],
    );
    await q(
      "INSERT INTO payments(id,quote_id,tenant_id,idempotency_key,status,amount_minor,currency,snapshot_id) VALUES($1,$2,$3,$4,'SIMULATED_SUCCEEDED',100,'USD',$5)",
      [pay, quote, agency, uid(), k.snap],
    );
    await q(
      "INSERT INTO insurer_tasks(id,case_id,tenant_id,insurer_tenant_id,snapshot_id,quote_id,payment_id,insurer_id,case_reference,product_name,traveller_count,amount_minor,currency,status,insured_hash) VALUES($1,$2,$3,$4,$5,$6,$7,'demo','R','P',1,100,'USD','PRE_REVIEW_DEMO','i')",
      [id, k.id, agency, insurer, k.snap, quote, pay],
    );
    await q(
      "INSERT INTO insurer_task_trips(task_id,start_date,end_date,destination,age_bands,province_id,district_id) VALUES($1,$2,$3,'typed',$4,$5,$6)",
      [id, start, end, JSON.stringify(bands), place?.[0] ?? null, place?.[1] ?? null],
    );
    if (delegated)
      await q(
        "INSERT INTO bind_attempts(id,case_id,tenant_id,quote_id,status,authority) VALUES($1,$2,$3,$4,'SIMULATED_CONFIRMED','delegated_demo')",
        [uid(), k.id, agency, quote],
      );
    if (outcome)
      await q(
        "INSERT INTO insurer_decisions(id,task_id,insurer_tenant_id,set_version,kind,outcome,reason,insured_hash,idempotency_key,request_hash,decided_by) VALUES($1,$2,$3,1,'bind',$4,$5,'i',$6,'r',$7)",
        [
          uid(),
          id,
          insurer,
          outcome,
          outcome === 'ACCEPTED_DEMO' ? '' : 'Declined in test',
          uid(),
          reviewer,
        ],
      );
  };
  await task(
    [6, 601],
    '2098-03-02',
    '2098-03-06',
    { adult: 10, under18: 2, over64: 0, unknown: 0 },
    'ACCEPTED_DEMO',
  );
  await task(
    [6, 601],
    '2098-03-20',
    '2098-03-21',
    { adult: 5, under18: 0, over64: 1, unknown: 0 },
    'ACCEPTED_DEMO',
  );
  await task(
    [6, 601],
    '2098-03-10',
    '2098-03-12',
    { adult: 40, under18: 0, over64: 0, unknown: 0 },
    'DECLINED_DEMO',
  );
  // Delegated demo bind (migration 059): counted until the insurer declines it.
  await task(
    [6, 601],
    '2098-03-25',
    '2098-03-27',
    { adult: 3, under18: 0, over64: 0, unknown: 0 },
    null,
    true,
  );
  await task(
    [6, 601],
    '2098-03-25',
    '2098-03-27',
    { adult: 50, under18: 0, over64: 0, unknown: 0 },
    'DECLINED_DEMO',
    true,
  );
  await task(
    null,
    '2098-03-10',
    '2098-03-12',
    { adult: 30, under18: 0, over64: 0, unknown: 0 },
    'ACCEPTED_DEMO',
  );
  await task(
    [6, 601],
    '2098-04-01',
    '2098-04-03',
    { adult: 30, under18: 0, over64: 0, unknown: 0 },
    'ACCEPTED_DEMO',
  );

  // Individual travellers (migration 063): a confirmed bind of 2 people to Luangprabang (601)
  // for 3 nights is counted; a declined bind is not.
  const individual = async (people: number, status: string) => {
    const id = uid(),
      snap = uid(),
      quote = uid(),
      bind = uid();
    await q(
      "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,$4,'individual','SUBMITTED','sealed')",
      [id, agency, owner, 'RLP-' + id.slice(0, 8).toUpperCase()],
    );
    await q(
      "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,purpose) VALUES($1,$2,$3,1,'sealed','h','i','insurance')",
      [snap, id, agency],
    );
    await q(
      "INSERT INTO quotes(id,case_id,tenant_id,snapshot_id,insured_hash,product_id,product_name,terms_version,amount_minor,currency,expires_at) VALUES($1,$2,$3,$4,'i','p','P','t',100,'USD',now())",
      [quote, id, agency, snap],
    );
    await q(
      'INSERT INTO bind_attempts(id,case_id,tenant_id,quote_id,status) VALUES($1,$2,$3,$4,$5)',
      [bind, id, agency, quote, status],
    );
    await q(
      "INSERT INTO individual_policy_trips(bind_id,case_id,tenant_id,start_date,end_date,people,province_id,district_id) VALUES($1,$2,$3,'2098-03-05','2098-03-08',$4,6,601)",
      [bind, id, agency, people],
    );
  };
  await individual(2, 'SIMULATED_CONFIRMED');
  await individual(4, 'SIMULATED_DECLINED');

  // Group tours: one approved by both stages in March at Vangvieng (1005); one with only the
  // tourism stage (not counted).
  const tour = async (stages: string[], day: number) => {
    const k = await kase();
    await q(
      `INSERT INTO teletour_submissions(snapshot_id,tenant_id,case_id,version,policy_id,stage_order,tourism_sla_hours,security_sla_hours,readiness,start_date,end_date,submitted_by,province_id,district_id)
       VALUES($1,$2,$3,1,'default','tourism_then_security',72,72,'[{"id":"x","state":"ok"}]','2098-04-01','2098-04-05',$4,10,1005)`,
      [k.snap, agency, k.id, owner],
    );
    for (const stage of stages)
      await q(
        "INSERT INTO decisions(id,snapshot_id,tenant_id,reviewer_id,stage,outcome,reason,created_at) VALUES($1,$2,$3,$4,$5,'DEMO_APPROVED','ok',$6)",
        [uid(), k.snap, agency, reviewer, stage, at(day)],
      );
  };
  await tour(['tourism', 'security'], 9);
  await tour(['tourism'], 9);

  // Hospital visits: three notices at a facility in Pakse (1601), one in February.
  const facility = uid();
  await q(
    "INSERT INTO facilities(id,name_en,name_lo,kind,province_id,district_id,catalog_version,source) VALUES($1,'Synthetic','Synthetic','hospital',16,1601,$2,'test')",
    [facility, places.version],
  );
  const visit = async (date: string) => {
    const k = await kase(),
      check = uid(),
      member = uid();
    await q(
      "INSERT INTO hospital_cover_checks(id,tenant_id,facility_id,actor_id,purpose,outcome,case_id,case_tenant_id,membership_id) VALUES($1,$2,$3,$4,'admission','FOUND',$5,$6,$7)",
      [check, hospital, facility, staff, k.id, agency, member],
    );
    await q(
      "INSERT INTO hospital_notices(id,tenant_id,facility_id,author_id,check_id,case_id,case_tenant_id,membership_id,visit_date,reason,idempotency_key,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'outpatient_visit',$10,$11)",
      [uid(), hospital, facility, staff, check, k.id, agency, member, date, uid(), 'a'.repeat(64)],
    );
  };
  for (const d of ['2098-03-01', '2098-03-15', '2098-03-31', '2098-02-28']) await visit(d);

  // SOS: two drills in Vientiane capital, one in Luang Prabang, and a late one that would fall
  // in April Vientiane time. Drills are never counted (migration 061, owner decision); every
  // desk case is a drill today (migration 037 CHECK), so no SOS cell is written.
  for (const [area, when] of [
    ['vientiane', at(3)],
    ['vientiane', at(4)],
    ['luang_prabang', at(5)],
    ['luang_prabang', at(31, 18)],
  ])
    await q(
      "INSERT INTO sos_desk_cases(id,tenant_id,reference,drill,category,priority,area,opened_by,opened_at) VALUES($1,$2,$3,true,'medical','normal',$4,$5,$6)",
      [uid(), desk, 'DRILL-' + uid().slice(0, 8).toUpperCase(), area, staff, when],
    );

  // Border: entries and exits at Wattay (4) count, a flag does not, an unknown checkpoint is
  // skipped and logged.
  const crossing = async (code: string, kind: string, day: number) => {
    const arrival = uid(),
      key = uid();
    await q(
      `INSERT INTO border_arrivals(id,authority_tenant_id,checkpoint_code,direction,expected_date,traveller_key,masked_name,qr_ref,qr_hash,coverage_status,permit_status)
       VALUES($1,$2,$3,'entry','2098-03-01',$4,'S***','ABCD1234',$5,'DEMO_CONFIRMED','NOT_APPLICABLE')`,
      [arrival, border, code, key, 'b'.repeat(64)],
    );
    await q(
      `INSERT INTO border_events(id,authority_tenant_id,officer_id,arrival_id,traveller_key,checkpoint_code,kind,reason,arrival_version,idempotency_key,recorded_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,$9,$10)`,
      [
        uid(),
        border,
        officer,
        arrival,
        key,
        code,
        kind,
        kind === 'flag' ? 'other' : null,
        uid(),
        at(day),
      ],
    );
  };
  await crossing('4', 'entry', 2);
  await crossing('4', 'exit', 3);
  await crossing('4', 'flag', 3);
  await crossing('99999', 'entry', 3);
}

test('catalog maps: every checkpoint has a province, destination ids follow the catalog', () => {
  const mapped = checkpointProvinces();
  for (const row of borders.checkpoints)
    assert.ok(mapped[String(row.id)], `checkpoint ${row.id} (${row.province_en}) has no province`);
  assert.equal(mapped['4'], 1); // Wattay, Vientiane capital
  const district = places.districts.find((d) => d.did === 601)!;
  const province = places.provinces.find((p) => p.pid === district.pid)!;
  const place = {
    catalogVersion: places.version,
    province: { id: String(province.pid), en: province.name_en, lo: province.name_lo },
    district: { id: '601', en: district.name_en, lo: district.name_lo },
  };
  assert.deepEqual(destinationIds(place), { provinceId: 6, districtId: 601 });
  assert.equal(destinationIds({ ...place, catalogVersion: 'old' }), null);
  assert.equal(destinationIds({ ...place, province: { ...place.province, id: '1' } }), null);
  assert.equal(destinationIds(undefined), null);
});

test('rollup turns March activity into count cells, nothing else', async () => {
  await rolledBack(async (c) => {
    await fixtures(c);
    const n = await rollup(c);
    const rows = await cells(c);
    assert.equal(n, rows.length);
    const value = (metric: string, district: number | null, checkpoint: string | null = null) =>
      rows.find(
        (r) =>
          r.metric === metric && r.district_id === district && r.checkpoint_code === checkpoint,
      )?.value;
    // 12 + 6 accepted + 3 delegated group travellers and 2 individual ones; 12x4 + 6x1 + 3x2
    // + 2x3 nights; declined (also after a delegated bind), free-text and April trips left out.
    assert.equal(value('insured_travellers', 601), 23);
    assert.equal(value('traveller_nights', 601), 66);
    assert.equal(value('individual_travellers', 601), 2);
    assert.equal(value('group_tours_approved', 1005), 1);
    assert.equal(value('hospital_visits', 1601), 3);
    assert.ok(!rows.some((r) => r.metric === 'sos_cases'), 'SOS drills are not counted');
    assert.equal(value('border_crossings', null, '4'), 2);
    assert.equal(rows.find((r) => r.checkpoint_code === '4')?.province_id, 1);
    assert.equal(rows.length, 6);
    assert.ok(rows.every((r) => r.synthetic && r.value > 0));
    const run = (
      await c.query(
        'SELECT cells,skipped_crossings,places_version,borders_version FROM gov_rollup_runs WHERE period=$1 ORDER BY id DESC LIMIT 1',
        [period],
      )
    ).rows[0];
    assert.deepEqual(run, {
      cells: 6,
      skipped_crossings: 1,
      places_version: places.version,
      borders_version: borders.version,
    });

    // Re-running gives the same cells (idempotent); the late April drill is not counted either.
    assert.equal(await rollup(c), 6);
    assert.deepEqual(await cells(c), rows);
    await rollup(c, '2098-04-01');
    const april = await cells(c, '2098-04-01');
    assert.equal(
      april.find((r) => r.metric === 'sos_cases'),
      undefined,
    );
    assert.equal(april.find((r) => r.metric === 'insured_travellers')?.value, 30);
    // The sample cells of the same month are left alone.
    await c.query(
      "INSERT INTO gov_stat_cells(period,metric,province_id,district_id,value,catalog_version) VALUES($1,'sos_cases',1,101,77,'test')",
      [period],
    );
    await rollup(c);
    assert.equal(
      (
        await c.query(
          "SELECT value FROM gov_stat_cells WHERE source='synthetic_seed' AND period=$1",
          [period],
        )
      ).rows[0].value,
      77,
    );
  });
});

test('only the job role may run the rollup, and it can do nothing else', async () => {
  await rolledBack(async (c) => {
    await c.query('SAVEPOINT a');
    await c.query('SET LOCAL ROLE etravel_runtime');
    await assert.rejects(
      c.query("SELECT gov_rollup_month('2098-03-01',$1::jsonb,'v','v')", [map()]),
      /permission denied/,
    );
    await c.query('ROLLBACK TO SAVEPOINT a');
    for (const sql of [
      'SELECT count(*) FROM border_events',
      'SELECT count(*) FROM hospital_notices',
      'SELECT count(*) FROM insurer_task_trips',
      'SELECT count(*) FROM individual_policy_trips',
      "DELETE FROM gov_stat_cells WHERE period='2098-03-01'",
      "INSERT INTO gov_rollup_runs(period,places_version,borders_version,cells,skipped_crossings,run_by) VALUES('2098-03-01','v','v',0,0,'x')",
    ]) {
      await c.query('SET LOCAL ROLE etravel_gov_job');
      await assert.rejects(c.query(sql), /permission denied/, sql);
      await c.query('ROLLBACK TO SAVEPOINT a');
    }
    await c.query('SET LOCAL ROLE etravel_gov_job');
    await assert.rejects(
      c.query("SELECT gov_rollup_month('2098-03-02',$1::jsonb,'v','v')", [map()]),
      /first day of a month/,
    );
    await c.query('ROLLBACK TO SAVEPOINT a');
  });
});

test('the dashboard shows the source the approved policy names', async () => {
  await rolledBack(async (c) => {
    await fixtures(c);
    await rollup(c);
    const tenant = uid(),
      officer = uid();
    await c.query(
      "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic ministry','government')",
      [tenant],
    );
    await c.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1::text::uuid,'local-development',$1::text,'Synthetic')",
      [officer],
    );
    await c.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'gov_ministry')", [
      officer,
      tenant,
    ]);
    await c.query(
      "INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version) VALUES($1,$2,$3,'national','LA','Lao PDR','test')",
      [uid(), officer, tenant],
    );
    const read = async () => {
      await c.query('SAVEPOINT read');
      await c.query('SET LOCAL ROLE etravel_runtime');
      await c.query(
        "SELECT set_config('app.user_id',$1,true),set_config('app.tenant_id',$2,true)",
        [officer, tenant],
      );
      const d = await govDashboard(
        c,
        { userId: officer, tenantId: tenant, role: 'gov_ministry', name: 'Synthetic' },
        { period: '2098-03', province: '6' },
      );
      await c.query('RESET ROLE');
      await c.query('RELEASE SAVEPOINT read');
      return d;
    };
    // The sample (default): no 2098 cells, so the month is not offered.
    const sample = await read();
    assert.equal(sample.source, 'synthetic_seed');
    assert.equal(sample.refreshedAt, null);
    assert.ok(!sample.periods.includes('2098-03'));

    await c.query("UPDATE gov_dashboard_policy SET data_source='activity_rollup'");
    const live = await read();
    assert.equal(live.source, 'activity_rollup');
    assert.equal(live.period, '2098-03');
    assert.equal(live.totals.insured_travellers.value, 23);
    assert.equal(live.totals.traveller_nights.value, 66);
    // 2 individual travellers are under the minimum, so the group part (21) is withheld too.
    assert.deepEqual(live.totals.individual_travellers, { value: null, withheld: 'small' });
    assert.deepEqual(live.totals.group_travellers, { value: null, withheld: 'secondary' });
    // SOS drills are not counted, so the live month shows zero SOS cases.
    assert.deepEqual(live.totals.sos_cases, { value: 0, withheld: null });
    assert.ok(live.refreshedAt && !Number.isNaN(Date.parse(live.refreshedAt)));
  });
});

test('runGovRollup commits one month at a time as the job role', async () => {
  const client = await db.pool.connect();
  try {
    const result = await runGovRollup(client, ['2097-01-01']);
    assert.deepEqual(result, [{ period: '2097-01-01', cells: 0 }]);
    const run = (
      await client.query("SELECT run_by,cells FROM gov_rollup_runs WHERE period='2097-01-01'")
    ).rows;
    assert.equal(run.length, 1);
    assert.equal(run[0].cells, 0);
    await assert.rejects(runGovRollup(client, ['2097-01-15']), /Not a month start/);
  } finally {
    client.release();
  }
  assert.match(vientianeMonth(0, new Date('2098-03-31T18:00:00Z')), /^2098-04-01$/);
  assert.equal(vientianeMonth(2, new Date('2098-01-10T00:00:00Z')), '2097-11-01');
});

test('nightly schedule: 02:00 Vientiane, three months, runs as the job role', async () => {
  // 2026-12-07 08:00 UTC is 15:00 in Vientiane: next run is 8 December 02:00 local (19:00 UTC).
  assert.equal(
    nextNightlyRun(new Date('2026-12-07T08:00:00Z')).toISOString(),
    '2026-12-07T19:00:00.000Z',
  );
  // 01:30 local (18:30 UTC the day before) runs the same night, at 02:00 local.
  assert.equal(
    nextNightlyRun(new Date('2026-12-06T18:30:00Z')).toISOString(),
    '2026-12-06T19:00:00.000Z',
  );
  // Exactly at run time, the next one is a day later.
  assert.equal(
    nextNightlyRun(new Date('2026-12-06T19:00:00Z')).toISOString(),
    '2026-12-07T19:00:00.000Z',
  );
  assert.equal(
    nextNightlyRun(new Date('2026-12-31T20:00:00Z'), 23).toISOString(),
    '2027-01-01T16:00:00.000Z',
  );
  assert.throws(() => nextNightlyRun(new Date(), 24));
  // 1 January 01:00 local: the current month and the two before it, across the year.
  assert.deepEqual(nightlyPeriods(new Date('2026-12-31T18:00:00Z')), [
    '2027-01-01',
    '2026-12-01',
    '2026-11-01',
  ]);
  const results = await runNightlyOnce(db.pool, new Date('2096-03-15T00:00:00Z'));
  assert.deepEqual(
    results.map((r) => r.period),
    ['2096-03-01', '2096-02-01', '2096-01-01'],
  );
  const runs = (
    await db.pool.query(
      "SELECT DISTINCT run_by FROM gov_rollup_runs WHERE period IN ('2096-03-01','2096-02-01')",
    )
  ).rows;
  assert.equal(runs.length, 1);
});

/**
 * A refund/cancel request on a bound policy (migration 034): pending stays submitted; a
 * decided one is closed (declined, or approved and the synthetic refund paid out).
 */
async function refund(
  c: PoolClient,
  quote: string,
  decision: 'approved' | 'partially_approved' | 'declined' | 'pending',
  scope: 'trip' | 'people' = 'trip',
  selected = 0,
) {
  const k = (
    await c.query(
      `SELECT q.case_id, q.tenant_id, q.snapshot_id, c.kind, c.owner_id, c.reference
         FROM quotes q JOIN cases c ON c.id=q.case_id WHERE q.id=$1`,
      [quote],
    )
  ).rows[0];
  let pay = (await c.query('SELECT id FROM payments WHERE quote_id=$1', [quote])).rows[0]?.id;
  if (!pay) {
    pay = uid();
    await c.query(
      "INSERT INTO payments(id,quote_id,tenant_id,idempotency_key,status,amount_minor,currency,snapshot_id) VALUES($1,$2,$3,$4,'SIMULATED_SUCCEEDED',100,'USD',$5)",
      [pay, quote, k.tenant_id, uid(), k.snapshot_id],
    );
  }
  const insurer = uid();
  await c.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic insurer','insurer')",
    [insurer],
  );
  const people = scope === 'people' ? Array.from({ length: selected }, () => uid()) : [];
  const decided = decision !== 'pending';
  const approved = decision === 'approved' ? 50 : decision === 'partially_approved' ? 20 : null;
  await c.query(
    `INSERT INTO refund_requests(id,reference,case_id,tenant_id,case_reference,case_kind,snapshot_id,
       quote_id,payment_id,insurer_id,insurer_tenant_id,opened_via,requested_by,scope,selected_people,
       traveller_count,selected_count,reason,rule_source,estimate,premium_minor,basis_minor,
       estimate_percent,estimate_minor,currency,idempotency_key,request_status,submitted_at,
       decision_status,decision_reason,approved_minor,decided_by,decided_at,closed_at,
       money_status,money_reference,money_by,money_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'demo',$10,$11,$12,$13,$14::uuid[],$15,$16,'traveller_cancel',
       'synthetic_default','{}',100,100,50,50,'USD',$17,$23,now(),$18,$19,$20,$21,$22,$24,
       $25,$26,$27,$28)`,
    [
      uid(),
      'RFD-' + uid().slice(0, 8).toUpperCase(),
      k.case_id,
      k.tenant_id,
      k.reference,
      k.kind,
      k.snapshot_id,
      quote,
      pay,
      insurer,
      k.kind === 'group' ? 'agency' : 'traveller',
      k.owner_id,
      scope,
      people,
      100,
      scope === 'trip' ? 100 : selected,
      uid(),
      decision,
      decision === 'approved' || decision === 'pending' ? null : 'Decided in test',
      approved,
      decided ? k.owner_id : null,
      decided ? new Date() : null,
      // A decided request is closed: declined, or approved and the synthetic refund paid out.
      decided ? 'closed' : 'submitted',
      decided ? new Date() : null,
      approved ? 'refunded_synthetic' : 'not_started',
      approved ? 'SIM-RFD-' + uid().slice(0, 8).toUpperCase() : null,
      approved ? k.owner_id : null,
      approved ? new Date() : null,
    ],
  );
}

test('approved cancellations leave the counts; pending and declined ones do not (ADR-075)', async () => {
  await rolledBack(async (c) => {
    await fixtures(c);
    const individualQuote = (
      await c.query(
        `SELECT b.quote_id FROM individual_policy_trips it JOIN bind_attempts b ON b.id=it.bind_id
          WHERE it.start_date='2098-03-05' AND b.status='SIMULATED_CONFIRMED'`,
      )
    ).rows[0].quote_id;
    const groupQuote = async (start: string, accepted = true) =>
      (
        await c.query(
          `SELECT t.quote_id FROM insurer_task_trips tt JOIN insurer_tasks t ON t.id=tt.task_id
            WHERE tt.start_date=$1 AND tt.district_id=601 AND ($2 = EXISTS(SELECT 1 FROM insurer_decisions d
              WHERE d.task_id=t.id AND d.outcome='ACCEPTED_DEMO'))
            ORDER BY tt.age_bands->>'adult' LIMIT 1`,
          [start, accepted],
        )
      ).rows[0].quote_id;
    // Declined and pending requests change nothing.
    await refund(c, individualQuote, 'declined');
    await refund(c, await groupQuote('2098-03-20'), 'pending');
    await rollup(c);
    const value = async (metric: string) =>
      (await cells(c)).find((r) => r.metric === metric && r.district_id === 601)?.value;
    assert.equal(await value('insured_travellers'), 23);
    assert.equal(await value('traveller_nights'), 66);
    assert.equal(await value('individual_travellers'), 2);

    // The individual trip (2 people, 3 nights) is cancelled as a whole; 3 of the 12 people on
    // the first accepted group (4 nights) are taken off with a partial refund; the delegated
    // group (3 people, 2 nights) is cancelled under delegated authority.
    await refund(c, individualQuote, 'approved');
    await refund(c, await groupQuote('2098-03-02'), 'partially_approved', 'people', 3);
    await refund(c, await groupQuote('2098-03-25', false), 'approved');
    await rollup(c);
    assert.equal(await value('insured_travellers'), 23 - 2 - 3 - 3);
    assert.equal(await value('traveller_nights'), 66 - 6 - 12 - 6);
    assert.equal(await value('individual_travellers'), undefined);

    // More people taken off than are left never goes below zero.
    await refund(c, await groupQuote('2098-03-02'), 'approved', 'people', 50);
    await rollup(c);
    assert.equal(await value('insured_travellers'), 6);
    assert.equal(await value('traveller_nights'), 6);
  });
});

test('one-time backfill counts individual policies bound before migration 063 (ADR-075)', async () => {
  const { encrypt } = await import('../server/domain.js');
  const { backfillIndividualTrips, individualTripFacts } = await import('../server/govBackfill.js');
  const key = loadConfig().key;
  const district = places.districts.find((d) => d.did === 601)!;
  const province = places.provinces.find((p) => p.pid === district.pid)!;
  const place = {
    catalogVersion: places.version,
    province: { id: String(province.pid), en: province.name_en, lo: province.name_lo },
    district: { id: '601', en: district.name_en, lo: district.name_lo },
  };
  const app = (destinationPlace: unknown, people = 3) => ({
    startDate: '2098-05-10',
    endDate: '2098-05-14',
    destination: 'Luang Prabang',
    destinationPlace,
    travellers: Array.from({ length: people }, () => ({})),
  });
  // Facts: dates, people and catalog ids only; typed places and odd dates are not counted.
  assert.deepEqual(individualTripFacts(app(place) as never), {
    startDate: '2098-05-10',
    endDate: '2098-05-14',
    people: 3,
    provinceId: 6,
    districtId: 601,
  });
  assert.equal(individualTripFacts(app(undefined) as never), null);
  assert.equal(individualTripFacts({ ...app(place), endDate: '2098-05-01' } as never), null);
  assert.equal(individualTripFacts(app(place, 0) as never), null);

  await rolledBack(async (c) => {
    const agency = uid(),
      owner = uid();
    await c.query(
      "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic agency','agency')",
      [agency],
    );
    await c.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1::text::uuid,'local-development',$1::text,'Synthetic')",
      [owner],
    );
    const bound = async (
      payload: ((snap: string) => string) | null,
      status = 'SIMULATED_CONFIRMED',
      kind = 'individual',
    ) => {
      const id = uid(),
        snap = uid(),
        quote = uid(),
        bind = uid();
      await c.query(
        "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,$4,$5,'SUBMITTED','sealed')",
        [id, agency, owner, 'RLP-' + id.slice(0, 8).toUpperCase(), kind],
      );
      await c.query(
        "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,purpose) VALUES($1,$2,$3,1,$4,'h','i','insurance')",
        [snap, id, agency, payload ? payload(snap) : 'not-a-sealed-payload'],
      );
      await c.query(
        "INSERT INTO quotes(id,case_id,tenant_id,snapshot_id,insured_hash,product_id,product_name,terms_version,amount_minor,currency,expires_at) VALUES($1,$2,$3,$4,'i','p','P','t',100,'USD',now())",
        [quote, id, agency, snap],
      );
      await c.query(
        'INSERT INTO bind_attempts(id,case_id,tenant_id,quote_id,status) VALUES($1,$2,$3,$4,$5)',
        [bind, id, agency, quote, status],
      );
      return bind;
    };
    const sealed = (application: unknown) => (snap: string) =>
      encrypt({ application, reference: 'R', version: 1 }, `${agency}:${snap}`, key);
    const counted = await bound(sealed(app(place)));
    const typed = await bound(sealed(app(undefined)));
    const unreadable = await bound(null);
    const declined = await bound(sealed(app(place)), 'SIMULATED_DECLINED');
    const group = await bound(sealed(app(place)), 'SIMULATED_CONFIRMED', 'group');

    const first = await backfillIndividualTrips(c, key);
    assert.ok(first.added >= 1 && first.notCatalog >= 1 && first.unreadable >= 1);
    assert.ok(first.months.includes('2098-05-01'));
    const trips = async (bind: string) =>
      (
        await c.query(
          'SELECT start_date::text,end_date::text,people,province_id,district_id FROM individual_policy_trips WHERE bind_id=$1',
          [bind],
        )
      ).rows;
    assert.deepEqual(await trips(counted), [
      {
        start_date: '2098-05-10',
        end_date: '2098-05-14',
        people: 3,
        province_id: 6,
        district_id: 601,
      },
    ]);
    for (const none of [typed, unreadable, declined, group])
      assert.deepEqual(await trips(none), []);

    // Idempotent: a second run adds nothing.
    assert.equal((await backfillIndividualTrips(c, key)).added, 0);

    // The rollup now counts the backfilled policy.
    await rollup(c, '2098-05-01');
    const may = await cells(c, '2098-05-01');
    const v = (metric: string) =>
      may.find((r) => r.metric === metric && r.district_id === 601)?.value;
    assert.equal(v('insured_travellers'), 3);
    assert.equal(v('individual_travellers'), 3);
    assert.equal(v('traveller_nights'), 12);
  });
});
