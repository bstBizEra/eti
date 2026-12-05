import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import type { Role } from '../shared/contracts.js';
import {
  ruleKinds,
  ruleReaders,
  syntheticRuleDefaults,
  type ActiveRules,
  type RuleDiff,
  type RuleVersion,
  type RuleVersionList,
} from '../shared/rules.js';

// Rules as configuration (ADR-039, migration 033): versioned rule sets behind `rules.config`,
// written by operations admin/staff, decided by a different admin or finance member, frozen
// once approved, one approved version per kind per tenant. Values are synthetic placeholders.

let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const operations = user(2900);
const admin = 2901,
  staff = 2902,
  secondAdmin = 2903,
  finance = 2904;
// customer, submitter, preparer, tourism, security, insurer, province officer, border, hospital
const others: [number, Role][] = [
  [1, 'customer'],
  [2, 'submitter'],
  [7, 'preparer'],
  [3, 'tourism'],
  [4, 'security'],
  [8, 'insurer'],
  [13, 'gov_province'],
  [14, 'border'],
  [3201, 'hospital'],
];
const ruleIds: string[] = [];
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
  if (ruleIds.length)
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [ruleIds]);
  await app?.close();
});
async function flagOn(tenantId: string, flag = 'rules.config') {
  const id = randomUUID();
  ruleIds.push(id);
  await db.pool.query(
    'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING',
    [id, flag, tenantId],
  );
}
async function actor(n: number | string) {
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/dev')
    .set('Origin', origin)
    .send({ userId: typeof n === 'number' ? user(n) : n })
    .expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return {
    agent,
    csrf: body.csrf as string,
    tenant: body.tenantId as string,
    userId: body.userId as string,
    role: body.role as Role,
    flags: body.flags as Record<string, boolean>,
  };
}
type Actor = Awaited<ReturnType<typeof actor>>;
const send = (a: Actor, method: 'post' | 'put', path: string, body: unknown = {}) =>
  a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .send(body);
const get = (a: Actor, path: string) => a.agent.get('/api/v1' + path);
const runtime = <T>(a: Actor, run: Parameters<Database['tx']>[1]) =>
  db.tx({ userId: a.userId, tenantId: a.tenant }, run) as Promise<T>;

/** A submitted refund-table version authored and submitted by `author`. */
async function submittedRefund(author: Actor, percent = 80) {
  const draft = (await send(author, 'post', '/admin/rules', { kind: 'refund_table' }).expect(201))
    .body as RuleVersion;
  const body = structuredClone(syntheticRuleDefaults.refund_table);
  body.bands[0].percent = percent;
  await send(author, 'put', `/admin/rules/${draft.id}`, {
    body,
    expectedRevision: draft.revision,
  }).expect(200);
  return (await send(author, 'post', `/admin/rules/${draft.id}/submit`).expect(201))
    .body as RuleVersion;
}

test('ADR-039: rules ship dark; every rules route answers 404 while the flag is off', async () => {
  const a = await actor(admin);
  assert.equal(a.flags['rules.config'], false);
  await get(a, '/admin/rules').expect(404);
  await send(a, 'post', '/admin/rules', { kind: 'refund_table' }).expect(404);
  await get(a, '/rules/active').expect(404);
  await get(await actor(1), '/rules/active').expect(404);
});

test('ADR-039: the seed holds synthetic draft version 1 per kind and the publisher', async () => {
  const rows = (
    await db.pool.query(
      'SELECT kind,status,synthetic,body FROM rule_set_versions WHERE tenant_id=$1 AND version=1 ORDER BY kind',
      [operations],
    )
  ).rows;
  assert.deepEqual(
    rows.map((r) => [r.kind, r.status, r.synthetic]),
    [
      ['claim_types', 'draft', true],
      ['gop_thresholds', 'draft', true],
      ['refund_table', 'draft', true],
    ],
  );
  for (const r of rows) assert.deepEqual(r.body, syntheticRuleDefaults[r.kind as 'refund_table']);
  // `synthetic` cannot be false: nothing here may claim signed terms.
  await assert.rejects(
    db.pool.query(
      "INSERT INTO rule_set_versions(id,tenant_id,kind,version,body,created_by,synthetic) VALUES($1,$2,'claim_types',999,'{}',$3,false)",
      [randomUUID(), operations, user(staff)],
    ),
    /check constraint/,
  );
});

test('ADR-039: non-operations roles cannot write or list versions, at the API or the database', async () => {
  await flagOn(operations);
  const somebody = randomUUID();
  for (const [n] of others) {
    const a = await actor(n);
    await flagOn(a.tenant);
    for (const path of ['/admin/rules', `/admin/rules/${somebody}`]) {
      const refused = await get(a, path).expect(403);
      assert.equal(refused.body.error.code, 'ROLE_DENIED', `${n} ${path}`);
    }
    await send(a, 'post', '/admin/rules', { kind: 'refund_table' }).expect(403);
    await send(a, 'put', `/admin/rules/${somebody}`, { body: {}, expectedRevision: 1 }).expect(403);
    await send(a, 'post', `/admin/rules/${somebody}/submit`).expect(403);
    await send(a, 'post', `/admin/rules/${somebody}/decision`, { approve: true }).expect(403);
    const seen = await runtime<number | null>(
      a,
      async (c) => (await c.query('SELECT * FROM rule_set_versions')).rowCount,
    );
    assert.equal(seen, 0, `${n} reads no versions`);
    await assert.rejects(
      runtime(a, (c) =>
        c.query(
          "INSERT INTO rule_set_versions(id,tenant_id,kind,version,body,created_by) VALUES($1,$2,'refund_table',900,'{}',$3)",
          [randomUUID(), a.tenant, a.userId],
        ),
      ),
      /row-level security/,
    );
  }
  await get(await actor(admin), '/admin/rules').expect(200);
  await get(await actor(finance), '/admin/rules').expect(200);
  // Finance decides but never writes; staff writes but never decides.
  const f = await actor(finance);
  await send(f, 'post', '/admin/rules', { kind: 'claim_types' }).expect(403);
  const pending = await submittedRefund(await actor(admin));
  const refused = await send(await actor(staff), 'post', `/admin/rules/${pending.id}/decision`, {
    approve: true,
  }).expect(403);
  assert.equal(refused.body.error.code, 'ROLE_DENIED');
  await send(f, 'post', `/admin/rules/${pending.id}/decision`, {
    approve: false,
    reason: 'Tidy-up of a negative-test version',
  }).expect(201);
});

test('ADR-039: draft, edit, submit and a four-eyes decision, each audited', async () => {
  await flagOn(operations);
  const a = await actor(admin),
    s = await actor(staff),
    f = await actor(finance);
  const draft = (
    await send(a, 'post', '/admin/rules', {
      kind: 'gop_thresholds',
      note: 'Synthetic review',
    }).expect(201)
  ).body as RuleVersion;
  assert.equal(draft.status, 'draft');
  assert.ok(draft.version >= 2);
  assert.deepEqual(draft.body, syntheticRuleDefaults.gop_thresholds);
  assert.equal(draft.synthetic, true);
  // The contract refuses invalid bodies and unknown fields.
  const bad = await send(a, 'put', `/admin/rules/${draft.id}`, {
    body: { ...syntheticRuleDefaults.gop_thresholds, seniorReviewAbove: 100 },
    expectedRevision: draft.revision,
  }).expect(400);
  assert.ok(bad.body.error.fields.some((x: { path: string }) => x.path === 'seniorReviewAbove'));
  await send(a, 'put', `/admin/rules/${draft.id}`, {
    body: { ...syntheticRuleDefaults.gop_thresholds, extra: 1 },
    expectedRevision: draft.revision,
  }).expect(400);
  const edited = (
    await send(a, 'put', `/admin/rules/${draft.id}`, {
      body: { ...syntheticRuleDefaults.gop_thresholds, autoReviewBelow: 400 },
      expectedRevision: draft.revision,
    }).expect(200)
  ).body as RuleVersion;
  assert.equal(edited.revision, draft.revision + 1);
  // A stale revision is refused rather than overwriting the other edit.
  const stale = await send(a, 'put', `/admin/rules/${draft.id}`, {
    body: syntheticRuleDefaults.gop_thresholds,
    expectedRevision: draft.revision,
  }).expect(409);
  assert.equal(stale.body.error.code, 'STALE_REVISION');
  // Only the author edits and submits.
  assert.equal(
    (
      await send(s, 'put', `/admin/rules/${draft.id}`, {
        body: syntheticRuleDefaults.gop_thresholds,
        expectedRevision: edited.revision,
      }).expect(403)
    ).body.error.code,
    'AUTHOR_ONLY',
  );
  await send(s, 'post', `/admin/rules/${draft.id}/submit`).expect(403);
  // Nothing to decide before submission.
  await send(f, 'post', `/admin/rules/${draft.id}/decision`, { approve: true }).expect(409);
  const submitted = (await send(a, 'post', `/admin/rules/${draft.id}/submit`).expect(201))
    .body as RuleVersion;
  assert.equal(submitted.status, 'submitted');
  await send(a, 'post', `/admin/rules/${draft.id}/submit`).expect(409);
  await send(a, 'put', `/admin/rules/${draft.id}`, {
    body: syntheticRuleDefaults.gop_thresholds,
    expectedRevision: submitted.revision,
  }).expect(409);
  // Four-eyes: the author, an admin, cannot approve their own version.
  const own = await send(a, 'post', `/admin/rules/${draft.id}/decision`, { approve: true }).expect(
    403,
  );
  assert.equal(own.body.error.code, 'FOUR_EYES_REQUIRED');
  // The database refuses the same thing when the API check is skipped.
  await assert.rejects(
    runtime(a, (c) =>
      c.query("UPDATE rule_set_versions SET status='approved',decided_by=$2 WHERE id=$1", [
        draft.id,
        a.userId,
      ]),
    ),
    /second admin or finance|check constraint/,
  );
  // A rejection needs a reason.
  await send(f, 'post', `/admin/rules/${draft.id}/decision`, { approve: false }).expect(422);
  const approved = (
    await send(f, 'post', `/admin/rules/${draft.id}/decision`, { approve: true }).expect(201)
  ).body as RuleVersion;
  assert.equal(approved.status, 'approved');
  assert.equal(approved.decidedByName, 'Vanh · eTravel finance');
  assert.equal(approved.body.currency, 'USD');
  await send(await actor(secondAdmin), 'post', `/admin/rules/${draft.id}/decision`, {
    approve: true,
  }).expect(409);
  // Audit: every transition lands in the console trail (admin_audit_events, read by admin
  // and staff at the runtime role; /admin/audit shows it when `admin.console` is on).
  const actions = await runtime<string[]>(s, async (c) =>
    (
      await c.query(
        'SELECT action,actor_id,reason FROM admin_audit_events WHERE rule_version_id=$1 ORDER BY created_at,action',
        [draft.id],
      )
    ).rows.map((r) => `${r.action}:${r.actor_id === f.userId ? 'finance' : 'author'}`),
  );
  assert.deepEqual(actions.sort(), [
    'rules.approved:finance',
    'rules.draft_created:author',
    'rules.draft_edited:author',
    'rules.submitted:author',
  ]);
  // Finance does not read the console trail (migration 027 policy).
  assert.equal(
    await runtime<number | null>(
      f,
      async (c) =>
        (await c.query('SELECT 1 FROM admin_audit_events WHERE rule_version_id=$1', [draft.id]))
          .rowCount,
    ),
    0,
  );
});

test('ADR-039: approved versions are immutable and never deleted', async () => {
  await flagOn(operations);
  const a = await actor(admin),
    f = await actor(finance);
  const v = await submittedRefund(a, 85);
  await send(f, 'post', `/admin/rules/${v.id}/decision`, { approve: true }).expect(201);
  const refused = await send(a, 'put', `/admin/rules/${v.id}`, {
    body: syntheticRuleDefaults.refund_table,
    expectedRevision: v.revision,
  }).expect(409);
  assert.equal(refused.body.error.code, 'NOT_DRAFT');
  // Even the approver at the runtime role, and the owner role, cannot change or delete it.
  await assert.rejects(
    runtime(f, (c) =>
      c.query('UPDATE rule_set_versions SET body=\'{"bands":[]}\' WHERE id=$1', [v.id]),
    ),
    /Only a draft rule version can change/,
  );
  await assert.rejects(
    runtime(f, (c) => c.query("UPDATE rule_set_versions SET status='draft' WHERE id=$1", [v.id])),
    /cannot become|check constraint/,
  );
  await assert.rejects(
    db.pool.query("UPDATE rule_set_versions SET note='changed' WHERE id=$1", [v.id]),
    /Only a draft rule version can change/,
  );
  await assert.rejects(
    db.pool.query('DELETE FROM rule_set_versions WHERE id=$1', [v.id]),
    /Immutable record/,
  );
  await assert.rejects(
    runtime(f, (c) => c.query('DELETE FROM rule_set_versions WHERE id=$1', [v.id])),
    /permission denied/,
  );
});

test('ADR-039: exactly one approved version per kind; approving retires the previous one', async () => {
  await flagOn(operations);
  const a = await actor(admin),
    s = await actor(staff),
    f = await actor(finance),
    b = await actor(secondAdmin);
  const first = await submittedRefund(a, 70);
  const second = await submittedRefund(s, 60);
  // Two approvers at once: the kind lock serialises them; both end decided, one active.
  const [x, y] = await Promise.all([
    send(f, 'post', `/admin/rules/${first.id}/decision`, { approve: true }),
    send(b, 'post', `/admin/rules/${second.id}/decision`, { approve: true }),
  ]);
  assert.deepEqual([x.status, y.status], [201, 201]);
  const list = (await get(a, '/admin/rules?kind=refund_table').expect(200)).body as RuleVersionList;
  const approved = list.items.filter((v) => v.status === 'approved');
  assert.equal(approved.length, 1);
  const statuses = new Set(
    list.items.filter((v) => [first.id, second.id].includes(v.id)).map((v) => v.status),
  );
  assert.deepEqual([...statuses].sort(), ['approved', 'retired']);
  assert.ok(list.items.filter((v) => v.status === 'retired').every((v) => v.retiredAt));
  // The partial unique index holds even for a write that skips the API and the trigger.
  await assert.rejects(
    db.pool.query(
      "INSERT INTO rule_set_versions(id,tenant_id,kind,version,status,body,created_by,submitted_by,decided_by) VALUES($1,$2,'refund_table',99999,'approved',$3,$4,$4,$5)",
      [
        randomUUID(),
        operations,
        JSON.stringify(syntheticRuleDefaults.refund_table),
        user(staff),
        user(admin),
      ],
    ),
    /rule_set_versions_one_active/,
  );
  // New drafts copy an existing version of the same kind only.
  const copy = (
    await send(s, 'post', '/admin/rules', {
      kind: 'refund_table',
      fromVersionId: approved[0].id,
    }).expect(201)
  ).body as RuleVersion;
  assert.deepEqual(copy.body, approved[0].body);
  await send(s, 'post', '/admin/rules', {
    kind: 'claim_types',
    fromVersionId: approved[0].id,
  }).expect(422);
});

test('ADR-039: diff of two versions lists changed fields only', async () => {
  await flagOn(operations);
  const a = await actor(admin);
  const base = (await send(a, 'post', '/admin/rules', { kind: 'claim_types' }).expect(201))
    .body as RuleVersion;
  const body = structuredClone(syntheticRuleDefaults.claim_types);
  body.types[1].maxDaysToFile = 45;
  body.types[2].requiredDocuments.push('Photos of the damage');
  const next = (await send(a, 'post', '/admin/rules', { kind: 'claim_types' }).expect(201))
    .body as RuleVersion;
  await send(a, 'put', `/admin/rules/${next.id}`, { body, expectedRevision: 1 }).expect(200);
  const diff = (
    await get(await actor(finance), `/admin/rules/diff?from=${base.id}&to=${next.id}`).expect(200)
  ).body as RuleDiff;
  assert.deepEqual(diff.changes, [
    { path: 'types[1].maxDaysToFile', before: 30, after: 45 },
    { path: 'types[2].requiredDocuments[3]', before: null, after: 'Photos of the damage' },
  ]);
  const gop = (await send(a, 'post', '/admin/rules', { kind: 'gop_thresholds' }).expect(201))
    .body as RuleVersion;
  await get(a, `/admin/rules/diff?from=${base.id}&to=${gop.id}`).expect(422);
  await get(a, `/admin/rules/diff?from=${base.id}`).expect(400);
});

test('ADR-039: each role reads only the active kinds it needs, without author identities', async () => {
  await flagOn(operations);
  // Make sure refund_table has an approved version (earlier tests approve one).
  const a = await actor(admin),
    f = await actor(finance);
  const v = await submittedRefund(a, 75);
  await send(f, 'post', `/admin/rules/${v.id}/decision`, { approve: true }).expect(201);
  for (const [n, role] of others) {
    const r = await actor(n);
    await flagOn(r.tenant);
    assert.equal(r.role, role);
    if (!ruleReaders[role].length) {
      assert.equal((await get(r, '/rules/active').expect(403)).body.error.code, 'ROLE_DENIED');
      continue;
    }
    const active = (await get(r, '/rules/active').expect(200)).body as ActiveRules;
    assert.deepEqual(
      active.items.map((i) => i.kind),
      [...ruleReaders[role]],
      role,
    );
    assert.equal(active.synthetic, true);
    assert.equal(active.notSignedTerms, true);
    const refund = active.items.find((i) => i.kind === 'refund_table');
    if (refund) {
      assert.equal(refund.source, 'approved');
      assert.equal(refund.versionId, v.id);
      assert.equal((refund.body as { bands: { percent: number }[] }).bands[0].percent, 75);
    }
    const text = JSON.stringify(active);
    for (const name of ['Anousone', 'Souk', 'Vanh', 'Chanthala'])
      assert.ok(!text.includes(name), `${role} sees no author names`);
    for (const kind of ruleKinds)
      if (!ruleReaders[role].includes(kind)) await get(r, `/rules/active?kind=${kind}`).expect(403);
    // The database function applies the same filter at the runtime role.
    const kinds = await runtime<string[]>(r, async (c) =>
      (await c.query('SELECT kind FROM rules_active_for_actor()')).rows.map((x) => x.kind),
    );
    assert.ok(kinds.every((k) => ruleReaders[role].includes(k as never)));
  }
  // The SQL role map mirrors shared/rules.ts for every role.
  for (const role of Object.keys(ruleReaders) as Role[]) {
    const sql = (await db.pool.query('SELECT rule_kinds_for_role($1) AS k', [role])).rows[0].k;
    assert.deepEqual(sql, [...ruleReaders[role]], role);
  }
  // Flag off for a reader's tenant: 404 again.
  const customer = await actor(1);
  await db.pool.query(
    "DELETE FROM feature_flag_rules WHERE flag_key='rules.config' AND tenant_id=$1",
    [customer.tenant],
  );
  await get(customer, '/rules/active').expect(404);
});

test('ADR-039: a second operations tenant cannot see, change or decide this one', async () => {
  await flagOn(operations);
  const other = randomUUID(),
    otherAdmin = randomUUID();
  await db.pool.query(
    "INSERT INTO organisations(id,name,kind) VALUES($1,'Synthetic second operations (rules)','operations')",
    [other],
  );
  await db.pool.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Synthetic other rules admin')",
    [otherAdmin, otherAdmin],
  );
  await db.pool.query("INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'admin')", [
    otherAdmin,
    other,
  ]);
  await flagOn(other);
  const a = await actor(admin),
    z = await actor(otherAdmin);
  const v = await submittedRefund(a, 65);
  const theirs = (await get(z, '/admin/rules').expect(200)).body as RuleVersionList;
  assert.deepEqual(theirs.items, []);
  await get(z, `/admin/rules/${v.id}`).expect(404);
  await send(z, 'post', `/admin/rules/${v.id}/decision`, { approve: true }).expect(404);
  await send(z, 'put', `/admin/rules/${v.id}`, {
    body: syntheticRuleDefaults.refund_table,
    expectedRevision: 1,
  }).expect(404);
  await get(z, `/admin/rules/diff?from=${v.id}&to=${v.id}`).expect(404);
  const updated = await runtime<number | null>(
    z,
    async (c) =>
      (await c.query("UPDATE rule_set_versions SET status='rejected' WHERE id=$1", [v.id]))
        .rowCount,
  );
  assert.equal(updated, 0);
  // Its own version numbers start at 1; its active reads its own tenant only.
  const own = (await send(z, 'post', '/admin/rules', { kind: 'refund_table' }).expect(201))
    .body as RuleVersion;
  assert.equal(own.version, 1);
  const active = (await get(z, '/rules/active').expect(200)).body as ActiveRules;
  assert.ok(active.items.every((i) => i.source === 'synthetic_default'));
  // A tenant header naming the other tenant is refused: no membership there.
  await a.agent.get('/api/v1/admin/rules').set('X-Tenant-ID', other).expect(403);
  await send(await actor(finance), 'post', `/admin/rules/${v.id}/decision`, {
    approve: false,
    reason: 'Tidy-up of a cross-tenant check',
  }).expect(201);
});
