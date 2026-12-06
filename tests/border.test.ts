import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { vientianeDate } from '../server/support.js';
import type { BorderArrival, BorderArrivals, BorderSyncResult } from '../shared/border.js';
import { noteLooksLikeIdentity } from '../shared/border.js';

// Border officer phone app API (ADR-037, migration 031). This file creates its own
// synthetic authorities, officers and rows so it never races other test files.

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const uid = () => randomUUID();
const authorityA = uid(),
  authorityB = uid();
const officerA1 = uid(), // checkpoint T1 in authority A
  officerA2 = uid(), // checkpoint T2 in authority A
  officerB1 = uid(), // checkpoint T1 in authority B
  staffA = uid(); // non-border role in authority A
const code1 = `T${randomUUID().slice(0, 6)}`,
  code2 = `U${randomUUID().slice(0, 6)}`;
const today = vientianeDate(new Date());
const shift = (days: number) => {
  const d = new Date(today + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
let refSeq = 0;
const ref = () => `ZT${String(++refSeq).padStart(2, '0')}${randomUUID().slice(0, 4).toUpperCase()}`;
const rules: string[] = [];

async function arrival(
  tenant: string,
  checkpoint: string,
  day: string,
  extra: Partial<{
    traveller: string;
    direction: 'entry' | 'exit';
    group: { key: string; label: string; size: number };
    revoked: boolean;
  }> = {},
) {
  const id = uid();
  await db.pool.query(
    `INSERT INTO border_arrivals(id,authority_tenant_id,checkpoint_code,direction,expected_date,traveller_key,
      group_key,group_label,group_size,masked_name,qr_ref,qr_hash,coverage_status,permit_status,revoked)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'S*** T***',$10,$11,'DEMO_CONFIRMED','NOT_APPLICABLE',$12)`,
    [
      id,
      tenant,
      checkpoint,
      extra.direction ?? 'entry',
      day,
      extra.traveller ?? uid(),
      extra.group?.key ?? null,
      extra.group?.label ?? null,
      extra.group?.size ?? null,
      ref(),
      sha(randomUUID()),
      extra.revoked ?? false,
    ],
  );
  return id;
}

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  for (const [tenant, name] of [
    [authorityA, 'Synthetic border authority A'],
    [authorityB, 'Synthetic border authority B'],
  ])
    await db.pool.query("INSERT INTO organisations(id,name,kind) VALUES($1,$2,'government')", [
      tenant,
      name,
    ]);
  for (const [user, tenant, role, code] of [
    [officerA1, authorityA, 'border', code1],
    [officerA2, authorityA, 'border', code2],
    [officerB1, authorityB, 'border', code1],
    [staffA, authorityA, 'staff', null],
  ] as const) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic border test')",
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
        [uid(), user, tenant, code],
      );
  }
  for (const tenant of [authorityA, authorityB]) {
    const rule = uid();
    rules.push(rule);
    await db.pool.query(
      "INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,'portal.border',$2,true)",
      [rule, tenant],
    );
  }
});
after(async () => {
  if (db) await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [rules]);
  await app?.close();
});

async function actor(userId: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf as string, tenant: body.tenantId as string };
}
type Actor = Awaited<ReturnType<typeof actor>>;
const list = async (a: Actor) =>
  (await a.agent.get('/api/v1/border/arrivals').expect(200)).body as BorderArrivals;
const sync = (a: Actor, actions: unknown[]) =>
  a.agent
    .post('/api/v1/border/sync')
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send({ actions });
const action = (
  item: Pick<BorderArrival, 'id' | 'version'>,
  kind: 'entry' | 'exit' | 'flag' = 'entry',
  extra: Record<string, unknown> = {},
) => ({
  idempotencyKey: uid(),
  arrivalId: item.id,
  kind,
  arrivalVersion: item.version,
  recordedAt: new Date().toISOString(),
  ...extra,
});
const results = async (a: Actor, actions: unknown[]) =>
  (await sync(a, actions).expect(200)).body.results as BorderSyncResult[];

test('an officer downloads only today and tomorrow at their own checkpoint and authority', async () => {
  const mineToday = await arrival(authorityA, code1, today),
    mineTomorrow = await arrival(authorityA, code1, shift(1)),
    yesterday = await arrival(authorityA, code1, shift(-1)),
    later = await arrival(authorityA, code1, shift(2)),
    otherCheckpoint = await arrival(authorityA, code2, today),
    otherTenantSameCode = await arrival(authorityB, code1, today);
  const a1 = await actor(officerA1);
  const body = await list(a1);
  const ids = body.items.map((i) => i.id);
  assert.ok(ids.includes(mineToday) && ids.includes(mineTomorrow));
  for (const hidden of [yesterday, later, otherCheckpoint, otherTenantSameCode])
    assert.ok(!ids.includes(hidden));
  assert.deepEqual(body.window, { from: today, to: shift(1) });
  // Finding 8: yesterday's and a later code are known by date and direction only, at the
  // officer's own checkpoint and authority; a revoked code is left out.
  const revokedLater = await arrival(authorityA, code1, shift(3), { revoked: true });
  const refOf = async (id: string) =>
    (
      await db.pool.query<{ qr_ref: string }>('SELECT qr_ref FROM border_arrivals WHERE id=$1', [
        id,
      ])
    ).rows[0].qr_ref;
  const known = new Map(body.otherDays.map((o) => [o.qrRef, o]));
  assert.deepEqual(known.get(await refOf(later))?.expectedDate, shift(2));
  assert.deepEqual(known.get(await refOf(yesterday))?.expectedDate, shift(-1));
  for (const hidden of [mineToday, mineTomorrow, otherCheckpoint, otherTenantSameCode])
    assert.ok(!known.has(await refOf(hidden)), hidden);
  const revokedRef = await refOf(revokedLater);
  assert.ok(!(await list(a1)).otherDays.some((o) => o.qrRef === revokedRef));
  for (const o of body.otherDays)
    assert.deepEqual(Object.keys(o).sort(), [
      'checkpointCode',
      'direction',
      'expectedDate',
      'qrHash',
      'qrRef',
    ]);
  assert.deepEqual(body.checkpoints, [{ code: code1, label: 'Synthetic checkpoint' }]);
  assert.equal(body.synthetic, true);
  assert.equal(body.noCoverage, true);
  assert.equal(body.noPermit, true);
  // Authority B's officer at the same checkpoint code sees only authority B's row.
  const b1 = await actor(officerB1);
  assert.deepEqual(
    (await list(b1)).items.map((i) => i.id),
    [otherTenantSameCode],
  );
  // Database isolation for the runtime role, not only the API filter.
  await db.tx({ userId: officerB1, tenantId: authorityA }, async (client) => {
    assert.equal((await client.query('SELECT 1 FROM border_arrivals')).rowCount, 0);
  });
  await db.tx({ userId: officerA1, tenantId: authorityA }, async (client) => {
    await assert.rejects(
      client.query('UPDATE border_arrivals SET revoked=true WHERE id=$1', [mineToday]),
      /permission denied/,
    );
  });
});

test('payloads hold only masked, minimal fields and no identity data', async () => {
  await arrival(authorityA, code1, today, {
    group: { key: uid(), label: 'G-ZT1', size: 3 },
  });
  const body = await list(await actor(officerA1));
  const allowed = [
    'id',
    'checkpointCode',
    'direction',
    'expectedDate',
    'groupId',
    'groupLabel',
    'groupSize',
    'maskedName',
    'qrRef',
    'qrHash',
    'coverageStatus',
    'permitStatus',
    'version',
    'revoked',
    'confirmations',
  ].sort();
  assert.ok(body.items.length > 0);
  for (const item of body.items) {
    assert.deepEqual(Object.keys(item).sort(), allowed);
    assert.match(item.maskedName, /^(\S\*\*\*)( \S\*\*\*)*$/);
    assert.match(item.qrHash, /^[0-9a-f]{64}$/);
  }
  const text = JSON.stringify(body);
  for (const forbidden of [
    'documentNumber',
    'birthDate',
    'nationality',
    'passport',
    '"name"',
    'reference',
    'destination',
    'travellerKey',
    'traveller_key',
  ])
    assert.ok(!text.includes(forbidden), forbidden);
  // The database itself refuses an unmasked name.
  await assert.rejects(
    db.pool.query(
      "INSERT INTO border_arrivals(id,authority_tenant_id,checkpoint_code,direction,expected_date,traveller_key,masked_name,qr_ref,qr_hash,coverage_status,permit_status) VALUES($1,$2,$3,'entry',$4,$5,'Synthetic Traveller','ZZZZ0000',$6,'NOT_STARTED','NOT_APPLICABLE')",
      [uid(), authorityA, code1, today, uid(), sha('x')],
    ),
    /border_arrivals_masked_name_check/,
  );
});

test('other roles and tenants are refused; the flag-off answer is 404', async () => {
  const staff = await actor(staffA);
  assert.equal(
    (await staff.agent.get('/api/v1/border/arrivals').expect(403)).body.error.code,
    'ROLE_DENIED',
  );
  await sync(staff, [action({ id: uid(), version: 1 })]).expect(403);
  // Seeded customer, submitter, insurer and the seeded border officer (flag off in their tenants).
  for (const n of [1, 2, 8, 14]) {
    const a = await actor(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
    await a.agent.get('/api/v1/border/arrivals').set('X-Tenant-ID', a.tenant).expect(404);
  }
  // An officer cannot select another authority's tenant.
  const a1 = await actor(officerA1);
  await a1.agent.get('/api/v1/border/arrivals').set('X-Tenant-ID', authorityB).expect(403);
  // Without CSRF a write is refused.
  await a1.agent
    .post('/api/v1/border/sync')
    .set('Origin', origin)
    .send({ actions: [] })
    .expect(403);
  await request(app.getHttpServer()).get('/api/v1/border/arrivals').expect(401);
});

test('a duplicate sync records one event; a reused key for another action is refused', async () => {
  const id = await arrival(authorityA, code1, today);
  const a1 = await actor(officerA1);
  const item = (await list(a1)).items.find((i) => i.id === id)!;
  const entry = action(item);
  const [first] = await results(a1, [entry]);
  assert.equal(first.outcome, 'RECORDED');
  assert.equal(first.arrival?.confirmations[0].here, true);
  // Retried after a lost response, including twice in one batch and concurrently.
  const again = await results(a1, [entry, entry]);
  assert.deepEqual(
    again.map((r) => r.outcome),
    ['DUPLICATE', 'DUPLICATE'],
  );
  await Promise.all([sync(a1, [entry]).expect(200), sync(a1, [entry]).expect(200)]);
  const count = await db.pool.query(
    'SELECT count(*)::int AS n FROM border_events WHERE arrival_id=$1',
    [id],
  );
  assert.equal(count.rows[0].n, 1);
  const [reused] = await results(a1, [{ ...entry, kind: 'flag', reason: 'other' }]);
  assert.equal(reused.outcome, 'REJECTED');
  assert.equal(reused.code, 'KEY_REUSED');
  // A second device confirming with a new key is a conflict, not a second event.
  const [second] = await results(a1, [action(item)]);
  assert.equal(second.outcome, 'CONFLICT');
  assert.equal(second.code, 'ALREADY_CONFIRMED');
  // Events are append-only for everyone.
  await assert.rejects(
    db.pool.query('DELETE FROM border_events WHERE arrival_id=$1', [id]),
    /immutable|append|cannot/i,
  );
});

test('another checkpoint confirmed first: conflict with the server view', async () => {
  const traveller = uid();
  const atOne = await arrival(authorityA, code1, today, { traveller }),
    atTwo = await arrival(authorityA, code2, today, { traveller });
  const a1 = await actor(officerA1),
    a2 = await actor(officerA2);
  const item1 = (await list(a1)).items.find((i) => i.id === atOne)!;
  const item2 = (await list(a2)).items.find((i) => i.id === atTwo)!;
  assert.equal((await results(a2, [action(item2)]))[0].outcome, 'RECORDED');
  const [conflict] = await results(a1, [action(item1)]);
  assert.equal(conflict.outcome, 'CONFLICT');
  assert.equal(conflict.code, 'ALREADY_CONFIRMED');
  assert.deepEqual(
    conflict.arrival?.confirmations.map((c) => [c.kind, c.checkpointCode, c.here]),
    [['entry', code2, false]],
  );
  // The next download shows it too; authority B learns nothing.
  const fresh = (await list(a1)).items.find((i) => i.id === atOne)!;
  assert.equal(fresh.confirmations.length, 1);
  await db.tx({ userId: officerB1, tenantId: authorityB }, async (client) => {
    assert.equal(
      (await client.query('SELECT 1 FROM border_events WHERE traveller_key=$1', [traveller]))
        .rowCount,
      0,
    );
  });
});

test('a changed or revoked case since download returns a conflict and records nothing', async () => {
  const changed = await arrival(authorityA, code1, today),
    revoked = await arrival(authorityA, code1, today);
  const a1 = await actor(officerA1);
  const items = (await list(a1)).items;
  const before1 = items.find((i) => i.id === changed)!,
    before2 = items.find((i) => i.id === revoked)!;
  // Upstream changes after the morning download (migration identity stands in for the feed).
  await db.pool.query("UPDATE border_arrivals SET coverage_status='CANNOT_CONFIRM' WHERE id=$1", [
    changed,
  ]);
  await db.pool.query('UPDATE border_arrivals SET revoked=true WHERE id=$1', [revoked]);
  const [r1, r2] = await results(a1, [action(before1), action(before2)]);
  assert.deepEqual([r1.outcome, r1.code], ['CONFLICT', 'CASE_CHANGED']);
  assert.equal(r1.arrival?.version, before1.version + 1);
  assert.equal(r1.arrival?.coverageStatus, 'CANNOT_CONFIRM');
  assert.deepEqual([r2.outcome, r2.code], ['CONFLICT', 'CASE_REVOKED']);
  assert.equal(r2.arrival?.revoked, true);
  const n = await db.pool.query(
    'SELECT count(*)::int AS n FROM border_events WHERE arrival_id=ANY($1::uuid[])',
    [[changed, revoked]],
  );
  assert.equal(n.rows[0].n, 0);
  // An unknown or other-checkpoint row is never confirmed.
  const otherCheckpoint = await arrival(authorityA, code2, today);
  const [hidden] = await results(a1, [action({ id: otherCheckpoint, version: 1 })]);
  assert.deepEqual(
    [hidden.outcome, hidden.code, hidden.arrival],
    ['REJECTED', 'NOT_ON_LIST', null],
  );
  // Direction must match the expected crossing.
  const [wrong] = await results(a1, [action(before1, 'exit')]);
  assert.equal(wrong.outcome, 'CONFLICT');
});

test('group mode and flagged issues: per-person exceptions and identity-free notes', async () => {
  const group = { key: uid(), label: 'G-ZT2', size: 3 };
  const ids = [
    await arrival(authorityA, code1, today, { group }),
    await arrival(authorityA, code1, today, { group }),
    await arrival(authorityA, code1, today, { group }),
  ];
  const a1 = await actor(officerA1);
  const members = (await list(a1)).items.filter((i) => i.groupId === group.key);
  assert.equal(members.length, 3);
  assert.ok(members.every((m) => m.groupLabel === 'G-ZT2' && m.groupSize === 3));
  const [absent, ...present] = members;
  const out = await results(a1, [
    ...present.map((m) => action(m)),
    action(absent, 'flag', { reason: 'headcount_mismatch', note: 'Not present at the counter' }),
  ]);
  assert.deepEqual(
    out.map((r) => r.outcome),
    ['RECORDED', 'RECORDED', 'RECORDED'],
  );
  const kinds = await db.pool.query(
    'SELECT kind,reason,note,synthetic FROM border_events WHERE arrival_id=ANY($1::uuid[]) ORDER BY kind',
    [ids],
  );
  assert.deepEqual(
    kinds.rows.map((r) => [r.kind, r.reason, r.synthetic]),
    [
      ['entry', null, true],
      ['entry', null, true],
      ['flag', 'headcount_mismatch', true],
    ],
  );
  // Identity details in a note are refused; reason is required for a flag.
  const [idNote] = await results(a1, [
    action(absent, 'flag', { reason: 'document_mismatch', note: 'Passport AB1234567 differs' }),
  ]);
  assert.deepEqual([idNote.outcome, idNote.code], ['REJECTED', 'NOTE_IDENTITY']);
  await sync(a1, [action(absent, 'flag')]).expect(400);
  await sync(a1, [action(absent, 'entry', { note: 'x' })]).expect(400);
  await sync(a1, [
    action(absent, 'entry', { recordedAt: new Date(Date.now() + 3600_000).toISOString() }),
  ]).expect(400);
  assert.equal(noteLooksLikeIdentity('Bus delayed, group arrives 14:00'), false);
  assert.equal(noteLooksLikeIdentity('ID 1234 5678 90'), true);
});

// Device store (src/border/borderStore.ts): offline matching and the wallet-style storage rules.
test('device store: offline match by reference or token hash, minimal copy, per-officer storage', async () => {
  const store = await import('../src/border/borderStore.js');
  const token = createHash('sha256').update('device-store-token').digest('base64url');
  const item = {
    id: uid(),
    checkpointCode: '20',
    direction: 'entry',
    expectedDate: today,
    groupId: null,
    groupLabel: null,
    groupSize: null,
    maskedName: 'S*** T***',
    qrRef: 'ABCD1234',
    qrHash: sha(token),
    coverageStatus: 'DEMO_CONFIRMED',
    permitStatus: 'NOT_APPLICABLE',
    version: 1,
    revoked: false,
    confirmations: [],
    documentNumber: 'X1234567',
  } as unknown as BorderArrival;
  const list = store.sanitizeList({
    checkpoints: [{ code: '20', label: 'Boten' }],
    window: { from: today, to: shift(1) },
    generatedAt: new Date().toISOString(),
    items: [item],
    otherDays: [
      {
        checkpointCode: '20',
        direction: 'entry',
        expectedDate: shift(3),
        qrRef: 'LATE0003',
        qrHash: sha('later-token'),
        maskedName: 'S*** T***',
      } as unknown as BorderArrivals['otherDays'][number],
    ],
    synthetic: true,
    noCoverage: true,
    noPermit: true,
  });
  assert.ok(!('documentNumber' in list.items[0]));
  assert.deepEqual(store.parseScan(' abcd-1234 '), { ref: 'ABCD1234' });
  assert.deepEqual(store.parseScan(`https://x.invalid/#verify/${token}`), { token });
  assert.equal(store.parseScan('AB-12'), null);
  assert.equal((await store.matchScan(list, 'abcd 1234')).matches.length, 1);
  assert.equal((await store.matchScan(list, token)).matches.length, 1);
  const unknown = await store.matchScan(list, 'ZZZZ9999');
  assert.deepEqual([unknown.readable, unknown.matches.length], [true, 0]);
  assert.equal(unknown.otherDays.length, 0);
  // A known code for another day is told apart from an unknown one, with minimal fields.
  const later = await store.matchScan(list, 'late-0003');
  assert.deepEqual(
    [later.matches.length, later.otherDays.map((o) => o.expectedDate)],
    [0, [shift(3)]],
  );
  assert.ok(!('maskedName' in list.otherDays[0]));
  assert.equal((await store.matchScan(null, 'ABCD1234')).matches.length, 0);
  // Storage: one officer per device, cleared on sign-out.
  const data = new Map<string, string>();
  const mem = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
  const snap = (userId: string) => ({
    v: 1 as const,
    userId,
    tenantId: authorityA,
    savedAt: new Date().toISOString(),
    list,
    queue: [],
    notices: [],
  });
  assert.equal(store.saveBorderSnapshot(snap('officer-1'), mem), true);
  assert.equal(store.readLastBorderSnapshot(mem)?.userId, 'officer-1');
  store.saveBorderSnapshot(snap('officer-2'), mem);
  assert.equal(store.readBorderSnapshot('officer-1', mem), null);
  store.clearBorderData(mem);
  assert.equal(data.size, 0);
});
