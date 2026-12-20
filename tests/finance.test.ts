import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import { classifyLines, ledgerCsv, parseSettlementCsv } from '../server/finance.js';
import { demoCommissionRateBps } from '../shared/agency.js';
import type { Application, CaseDetail } from '../shared/contracts.js';
import type {
  FinanceExceptionList,
  Ledger,
  MoneyOverview,
  SettlementImportDetail,
  StatementDetail,
  StatementList,
} from '../shared/finance.js';
import type { RefundItem } from '../shared/refunds.js';

// Finance screens (ADR-044, migration 038). Every actor here is a dedicated randomUUID user
// in its own organisation (operations, agencies, traveller), except the seeded insurers and
// officers, which are only signed in (no membership is added to a seeded user). Everything is
// synthetic: the settlement file, statements and settled/paid states move no money.
let app: INestApplication, db: Database;
const origin = 'http://127.0.0.1:5180';
const seeded = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const insurerTenantA = seeded(201);
const org = {
  ops: randomUUID(),
  otherOps: randomUUID(),
  agency: randomUUID(),
  otherAgency: randomUUID(),
  traveller: randomUUID(),
};
const ids = {
  financeA: randomUUID(),
  financeB: randomUUID(),
  opsAdmin: randomUUID(),
  opsStaff: randomUUID(),
  otherFinance: randomUUID(),
  submitter: randomUUID(),
  preparer: randomUUID(),
  otherSubmitter: randomUUID(),
  customer: randomUUID(),
};
const ruleIds: string[] = [];
type Actor = {
  agent: ReturnType<typeof request.agent>;
  csrf: string;
  tenant: string;
  userId: string;
};
let financeA: Actor, financeB: Actor, opsAdmin: Actor, opsStaff: Actor, otherFinance: Actor;
let submitter: Actor, preparer: Actor, otherSubmitter: Actor, customer: Actor;
let insurerA: Actor, insurerB: Actor, tourism: Actor, border: Actor;

async function signIn(userId: string): Promise<Actor> {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/dev').set('Origin', origin).send({ userId }).expect(201);
  const { body } = await agent.get('/api/v1/me').expect(200);
  return { agent, csrf: body.csrf, tenant: body.tenantId, userId: body.userId };
}
const call = (a: Actor, method: 'get' | 'post', path: string, body?: unknown) => {
  const r = a.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('X-CSRF-Token', a.csrf)
    .set('X-Tenant-ID', a.tenant);
  return body === undefined ? r : r.send(body as object);
};
async function flagOn(key: string, tenant: string) {
  const row = (
    await db.pool.query(
      'INSERT INTO feature_flag_rules(id,flag_key,tenant_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING RETURNING id',
      [randomUUID(), key, tenant],
    )
  ).rows[0];
  if (row) ruleIds.push(row.id);
}
const runtime = <T>(a: Actor, run: Parameters<Database['tx']>[1]) =>
  db.tx({ userId: a.userId, tenantId: a.tenant }, run) as Promise<T>;
/** Today in Asia/Vientiane, the statement period time zone. */
const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const daysAgo = (n: number) =>
  new Date(Date.parse(today()) - n * 86_400_000).toISOString().slice(0, 10);

const start = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const person = (n: number) => ({
  name: `Specimen Finance Traveller ${n}`,
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: `TEST-FIN-${n}-${randomUUID().slice(0, 6)}`,
});
const individual = (): Application => ({
  kind: 'individual',
  destination: 'Luang Prabang',
  startDate: start,
  endDate: start,
  travellers: [person(1)],
  itinerary: [],
});
const group = (): Application => ({
  kind: 'group',
  destination: 'Luang Prabang',
  startDate: start,
  endDate: start,
  travellers: [person(10), person(11)],
  itinerary: [
    {
      date: start,
      route: 'Vientiane to Luang Prabang',
      meals: 'Lunch',
      stay: 'Guesthouse',
      shopping: 'None',
    },
  ],
  companyLicence: { number: 'TEST-COMPANY', expiresOn: '2028-01-01' },
  guideLicence: { number: 'TEST-GUIDE', expiresOn: '2028-01-01' },
});

/** A submitted case with an accepted demo-a quote and a PENDING payment intent. */
async function pendingPayment(a: Actor, payload: Application, method: 'card' | 'lao_qr') {
  const created = (await call(a, 'post', '/cases', payload).expect(201)).body as CaseDetail;
  const c = (
    await call(a, 'post', `/cases/${created.id}/submit`, {
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      attested: true,
    }).expect(201)
  ).body as CaseDetail;
  const quote = (
    await call(a, 'post', `/cases/${c.id}/quotes`, {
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
      method,
    }).expect(201)
  ).body;
  return { c, payment: payment as { id: string; amountMinor: number; currency: string } };
}
async function attempt(a: Actor, paymentId: string, outcome: 'success' | 'failure') {
  const at = (
    await call(a, 'post', `/payments/${paymentId}/attempts`, {
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body;
  await call(a, 'post', `/payment-attempts/${at.id}/simulate`, { outcome }).expect(201);
  return at.reference as string;
}

// Fixtures built once: a customer LaoQR payment with a failed attempt then a success, and an
// agency desk payment (no attempts) refunded later through the ADR-040 track.
let qr: { caseRef: string; amount: number; currency: string; failedRef: string; paidRef: string };
let desk: { caseRef: string; amount: number; currency: string; ref: string };
let refund: RefundItem;

before(async () => {
  const config = loadConfig();
  if (
    config.production ||
    !['localhost', '127.0.0.1'].includes(new URL(config.databaseUrl).hostname)
  )
    throw new Error('Tests require an isolated local synthetic database.');
  app = await createApp({ ...config, origin, devLogin: true });
  db = app.get(Database);
  for (const [id, name, kind] of [
    [org.ops, 'Finance test operations', 'operations'],
    [org.otherOps, 'Finance test other operations', 'operations'],
    [org.agency, 'Finance test agency', 'operator'],
    [org.otherAgency, 'Finance test other agency', 'operator'],
    [org.traveller, 'Finance test traveller', 'individual'],
  ])
    await db.pool.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
      id,
      name,
      kind,
    ]);
  for (const [user, tenant, role] of [
    [ids.financeA, org.ops, 'finance'],
    [ids.financeB, org.ops, 'finance'],
    [ids.opsAdmin, org.ops, 'admin'],
    [ids.opsStaff, org.ops, 'staff'],
    [ids.otherFinance, org.otherOps, 'finance'],
    [ids.submitter, org.agency, 'submitter'],
    [ids.preparer, org.agency, 'preparer'],
    [ids.otherSubmitter, org.otherAgency, 'submitter'],
    [ids.customer, org.traveller, 'customer'],
  ]) {
    await db.pool.query(
      "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Finance test user')",
      [user, user],
    );
    await db.pool.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
      user,
      tenant,
      role,
    ]);
  }
  [
    financeA,
    financeB,
    opsAdmin,
    opsStaff,
    otherFinance,
    submitter,
    preparer,
    otherSubmitter,
    customer,
  ] = await Promise.all(
    [
      ids.financeA,
      ids.financeB,
      ids.opsAdmin,
      ids.opsStaff,
      ids.otherFinance,
      ids.submitter,
      ids.preparer,
      ids.otherSubmitter,
      ids.customer,
    ].map(signIn),
  );
  [insurerA, insurerB, tourism, border] = await Promise.all(
    [8, 9, 3, 14].map((n) => signIn(seeded(n))),
  );
  for (const tenant of [org.ops, org.otherOps]) await flagOn('admin.console', tenant);
  for (const tenant of [
    org.ops,
    org.agency,
    org.otherAgency,
    insurerTenantA,
    seeded(202),
    org.traveller,
  ])
    await flagOn('finance.console', tenant);
  for (const tenant of [org.agency, org.otherAgency]) await flagOn('agency.workspace', tenant);
  for (const tenant of [org.ops, org.traveller, insurerTenantA])
    await flagOn('refund.cancel', tenant);

  // Customer: a LaoQR payment whose first attempt failed and second succeeded.
  const q = await pendingPayment(customer, individual(), 'lao_qr');
  const failedRef = await attempt(customer, q.payment.id, 'failure');
  const paidRef = await attempt(customer, q.payment.id, 'success');
  qr = {
    caseRef: q.c.reference,
    amount: q.payment.amountMinor,
    currency: q.payment.currency,
    failedRef,
    paidRef,
  };
  // Agency: a desk payment through the one-shot simulator, which records its outcome on an
  // attempt (audit F2), so the settlement line carries that attempt's reference.
  const d = await pendingPayment(submitter, group(), 'card');
  const deskPaid = (
    await call(submitter, 'post', `/payments/${d.payment.id}/simulate`, {
      outcome: 'success',
    }).expect(201)
  ).body as { attemptId: string };
  desk = {
    caseRef: d.c.reference,
    amount: d.payment.amountMinor,
    currency: d.payment.currency,
    ref: (await call(submitter, 'get', `/payment-attempts/${deskPaid.attemptId}`).expect(200)).body
      .reference,
  };
  // The customer's policy is refunded through the ADR-040 track (insurer A approves, finance
  // runs the simulator), so the refund appears in the ledger and the insurer statement.
  const draft = (
    await call(customer, 'post', `/refunds/cases/${q.c.id}`, {
      scope: 'trip',
      reason: 'traveller_cancel',
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body as RefundItem;
  await call(customer, 'post', `/refunds/${draft.id}/submit`).expect(201);
  await call(insurerA, 'post', `/insurer/refunds/${draft.id}/decision`, {
    outcome: 'approve',
  }).expect(201);
  await call(financeA, 'post', `/admin/refunds/${draft.id}/money`, { action: 'queue' }).expect(201);
  refund = (
    await call(financeA, 'post', `/admin/refunds/${draft.id}/money`, { action: 'succeed' }).expect(
      201,
    )
  ).body as RefundItem;
  assert.equal(refund.money, 'refunded_synthetic');
});
after(async () => {
  if (ruleIds.length)
    await db.pool.query('DELETE FROM feature_flag_rules WHERE id=ANY($1::uuid[])', [ruleIds]);
  await app?.close();
});

const csv = (rows: (string | number)[][]) =>
  ['provider_reference,amount_minor,currency,paid_at', ...rows.map((r) => r.join(','))].join('\n');
const paidAt = '2026-12-05T10:00:00+07:00';
const reconcile = (a: Actor, text: string) =>
  call(a, 'post', '/admin/finance/reconciliations', { csv: text, source: 'paste' });

test('ADR-044: finance.console ships dark; every finance route answers 404 while off', async () => {
  const flags = (
    await db.pool.query("SELECT default_enabled FROM feature_flags WHERE key='finance.console'")
  ).rows[0];
  assert.equal(flags.default_enabled, false);
  // otherOps has admin.console but not finance.console.
  await call(otherFinance, 'get', '/admin/finance/ledger').expect(404);
  await call(otherFinance, 'get', '/admin/finance/statements').expect(404);
  await reconcile(otherFinance, csv([[qr.paidRef, qr.amount, qr.currency, paidAt]])).expect(404);
  await call(insurerB, 'get', '/insurer/finance/statements').expect(200); // tenant 202 is on
  const insurerC = await signIn(seeded(10));
  await call(insurerC, 'get', '/insurer/finance/statements').expect(404);
  const seededSubmitter = await signIn(seeded(2));
  await call(seededSubmitter, 'get', '/agency/finance/statements').expect(404);
});

test('ADR-044: only finance and admin of an operations tenant reach the finance screens', async () => {
  await call(financeA, 'get', '/admin/finance/ledger').expect(200);
  await call(opsAdmin, 'get', '/admin/finance/ledger').expect(200);
  for (const a of [opsStaff, customer, submitter, insurerA, tourism, border]) {
    const r = await call(a, 'get', '/admin/finance/ledger');
    assert.ok([403, 404].includes(r.status), `${a.userId} got ${r.status}`);
  }
  assert.equal((await call(opsStaff, 'get', '/admin/finance/statements')).status, 403);
  // Admin is read-only: no import, draft or exception resolution.
  await reconcile(opsAdmin, csv([[qr.paidRef, qr.amount, qr.currency, paidAt]])).expect(403);
  await call(opsAdmin, 'post', '/admin/finance/statements', {
    kind: 'insurer_settlement',
    party: 'demo-a',
    periodStart: today(),
    periodEnd: today(),
    currency: qr.currency,
  }).expect(403);
  // Runtime role: nobody else reads a finance row, even with a direct query.
  for (const a of [opsStaff, customer, submitter, insurerA, border]) {
    const counts = await runtime<Record<string, string>>(
      a,
      async (c) =>
        (
          await c.query(
            `SELECT (SELECT count(*) FROM finance_settlement_imports) AS imports,
          (SELECT count(*) FROM finance_settlement_lines) AS lines,
          (SELECT count(*) FROM finance_exceptions) AS exceptions,
          (SELECT count(*) FROM finance_paid_payments('2020-01-01','2020-03-01','LAK')) AS paid,
          (SELECT count(*) FROM finance_payment_lookup(ARRAY[$1])) AS lookup,
          (SELECT count(*) FROM finance_claim_payouts()) AS claims,
          (SELECT count(*) FROM finance_agencies()) AS agencies`,
            [qr.paidRef],
          )
        ).rows[0],
    );
    assert.deepEqual(
      Object.values(counts).map(Number),
      [0, 0, 0, 0, 0, 0, 0],
      `runtime reads for ${a.userId}`,
    );
  }
  // Finance of another operations tenant reads no finance table row of this tenant.
  const foreign = await runtime<Record<string, string>>(
    otherFinance,
    async (c) =>
      (
        await c.query(
          `SELECT (SELECT count(*) FROM finance_settlement_imports WHERE tenant_id=$1) AS i,
        (SELECT count(*) FROM finance_statements WHERE tenant_id=$1) AS s`,
          [org.ops],
        )
      ).rows[0],
  );
  assert.deepEqual(Object.values(foreign).map(Number), [0, 0]);
  // The runtime role cannot write imports directly as staff either.
  await assert.rejects(
    runtime(opsStaff, (c) =>
      c.query(
        "INSERT INTO finance_settlement_imports(id,tenant_id,reference,source,file_sha256,line_count,matched_count,unmatched_count,mismatch_count,duplicate_count,imported_by) VALUES($1,$2,'REC-00000000','paste',repeat('a',64),1,1,0,0,0,$3)",
        [randomUUID(), org.ops, ids.opsStaff],
      ),
    ),
    /row-level security/,
  );
});

test('ADR-044: the settlement CSV schema is strict and a bad file stores nothing', async () => {
  const before = Number(
    (await db.pool.query('SELECT count(*) FROM finance_settlement_imports')).rows[0].count,
  );
  const bad = [
    'reference,amount,currency,paid_at\nDEMO-00000000-01,1,LAK,' + paidAt, // wrong header
    csv([]), // no rows
    csv([['DEMO-00000000-01', '12.50', 'LAK', paidAt]]), // decimals
    csv([['DEMO-00000000-01', 100, 'lak', paidAt]]), // currency
    csv([['DEMO-00000000-01', 100, 'LAK', '2026-12-05']]), // no time zone
    csv([['ABC-1', 100, 'LAK', paidAt]]), // not a simulator reference
    csv([['DEMO-00000000-01', 100, 'LAK', paidAt, 'extra']]), // extra column
    csv([['DEMO-00000000-01', -5, 'LAK', paidAt]]), // negative
  ];
  for (const text of bad) {
    const r = await reconcile(financeA, text).expect(422);
    assert.equal(r.body.error.code, 'CSV_SCHEMA', text);
  }
  const many = csv([
    [qr.paidRef, qr.amount, qr.currency, paidAt],
    ['DEMO-ZZ', 1, 'LAK', paidAt],
  ]);
  const r = await reconcile(financeA, many).expect(422);
  assert.ok(r.body.error.fields.some((f: { path: string }) => f.path.startsWith('row 2')));
  await call(financeA, 'post', '/admin/finance/reconciliations', {
    csv: 'x',
    source: 'email',
  }).expect(400);
  const after = Number(
    (await db.pool.query('SELECT count(*) FROM finance_settlement_imports')).rows[0].count,
  );
  assert.equal(after, before);
  assert.throws(() => parseSettlementCsv(csv([['DEMO-00000000-01', 0, 'LAK', paidAt]])));
});

test('ADR-044: classification rules (pure)', () => {
  const paid = {
    paymentId: 'p',
    succeeded: true,
    amountMinor: 100,
    currency: 'LAK',
    caseReference: 'ET-1',
    successReference: 'DEMO-AAAAAAAA-02',
  };
  const rows = [
    { lineNo: 1, providerReference: 'DEMO-AAAAAAAA-02', amountMinor: 100, currency: 'LAK', paidAt },
    { lineNo: 2, providerReference: 'DEMO-AAAAAAAA-01', amountMinor: 100, currency: 'LAK', paidAt },
    { lineNo: 3, providerReference: 'DEMO-AAAAAAAA-02', amountMinor: 100, currency: 'LAK', paidAt },
    { lineNo: 4, providerReference: 'DEMO-BBBBBBBB-01', amountMinor: 100, currency: 'LAK', paidAt },
    { lineNo: 5, providerReference: 'DEMO-CCCCCCCC-01', amountMinor: 99, currency: 'LAK', paidAt },
  ];
  const recorded = new Map([
    ['DEMO-AAAAAAAA-02', paid],
    ['DEMO-AAAAAAAA-01', paid],
    ['DEMO-CCCCCCCC-01', { ...paid, paymentId: 'c', successReference: 'DEMO-CCCCCCCC-01' }],
  ]);
  assert.deepEqual(
    classifyLines(rows, recorded, new Set()).map((l) => l.outcome),
    ['matched', 'duplicate', 'duplicate', 'unmatched', 'amount_mismatch'],
  );
  // An earlier import already reconciled the success: a repeat is a duplicate.
  assert.equal(
    classifyLines([rows[0]], recorded, new Set(['DEMO-AAAAAAAA-02']))[0].outcome,
    'duplicate',
  );
});

test('ADR-044: reconciliation matches, flags mismatch and duplicates, and opens duplicate exceptions', async () => {
  const unknown =
    'DEMO-' +
    randomUUID()
      .slice(0, 8)
      .toUpperCase()
      .replace(/[^0-9A-F]/g, '0') +
    '-07';
  const result = (
    await reconcile(
      financeA,
      csv([
        [qr.paidRef, qr.amount, qr.currency, paidAt], // matched
        [qr.failedRef, qr.amount, qr.currency, paidAt], // second capture for one quote
        [desk.ref, desk.amount + 1, desk.currency, paidAt], // amount mismatch (desk payment)
        [unknown, 500, 'LAK', paidAt], // unmatched
        [qr.paidRef, qr.amount, qr.currency, paidAt], // same capture twice
      ]),
    ).expect(201)
  ).body as SettlementImportDetail;
  assert.match(result.reference, /^REC-[0-9A-F]{8}$/);
  assert.equal(result.synthetic, true);
  assert.deepEqual(
    result.lines.map((l) => l.outcome),
    ['matched', 'duplicate', 'amount_mismatch', 'unmatched', 'duplicate'],
  );
  assert.deepEqual(result.counts, { matched: 1, unmatched: 1, amount_mismatch: 1, duplicate: 2 });
  assert.equal(result.lines[0].caseReference, qr.caseRef);
  assert.equal(result.lines[2].recordedAmountMinor, desk.amount);
  assert.equal(result.lines[3].caseReference, null);
  // Admin reads it; the other operations tenant does not.
  await call(opsAdmin, 'get', `/admin/finance/reconciliations/${result.id}`).expect(200);
  const list = (await call(opsAdmin, 'get', '/admin/finance/reconciliations').expect(200)).body;
  assert.ok(list.items.some((i: { id: string }) => i.id === result.id));
  // Two duplicate exceptions, recorded instead of an ADR-040 refund (no refund row opened).
  const refundsBefore = Number(
    (await db.pool.query('SELECT count(*) FROM refund_requests')).rows[0].count,
  );
  const exceptions = (
    (await call(financeA, 'get', '/admin/finance/exceptions').expect(200))
      .body as FinanceExceptionList
  ).items.filter((x) => x.importReference === result.reference);
  assert.equal(exceptions.length, 2);
  assert.ok(exceptions.every((x) => x.kind === 'duplicate_payment' && x.status === 'open'));
  assert.deepEqual(
    exceptions.map((x) => x.providerReference).sort(),
    [qr.failedRef, qr.paidRef].sort(),
  );
  // Re-importing the matched capture later is a duplicate too.
  const again = (
    await reconcile(financeB, csv([[qr.paidRef, qr.amount, qr.currency, paidAt]])).expect(201)
  ).body as SettlementImportDetail;
  assert.equal(again.lines[0].outcome, 'duplicate');
  // Resolve: finance only, once.
  const x = exceptions[0];
  await call(opsAdmin, 'post', `/admin/finance/exceptions/${x.id}/resolve`, {
    resolution: 'refund_pending_provider',
  }).expect(403);
  const done = (
    await call(financeB, 'post', `/admin/finance/exceptions/${x.id}/resolve`, {
      resolution: 'refund_pending_provider',
    }).expect(201)
  ).body;
  assert.equal(done.status, 'resolved');
  await call(financeA, 'post', `/admin/finance/exceptions/${x.id}/resolve`, {
    resolution: 'not_a_duplicate',
  }).expect(409);
  await assert.rejects(
    runtime(financeA, (c) =>
      c.query(
        "UPDATE finance_exceptions SET resolution='not_a_duplicate',resolved_by=$2 WHERE id=$1",
        [x.id, ids.financeA],
      ),
    ),
    /resolved once/,
  );
  assert.equal(
    Number((await db.pool.query('SELECT count(*) FROM refund_requests')).rows[0].count),
    refundsBefore,
  );
  // Imported lines are immutable, even for finance.
  await assert.rejects(
    runtime(financeA, (c) =>
      c.query("UPDATE finance_settlement_lines SET outcome='matched' WHERE import_id=$1", [
        result.id,
      ]),
    ),
    /permission denied|Immutable/,
  );
  // Another operations tenant's finance member never sees these rows.
  const other = await runtime<number>(otherFinance, async (c) =>
    Number(
      (
        await c.query('SELECT count(*) FROM finance_settlement_lines WHERE import_id=$1', [
          result.id,
        ])
      ).rows[0].count,
    ),
  );
  assert.equal(other, 0);
});

test('ADR-044: ledger reads refunds and claim payouts read-only, with a CSV export', async () => {
  const data = (await call(opsAdmin, 'get', '/admin/finance/ledger').expect(200)).body as Ledger;
  assert.equal(data.noMoneyMoves, true);
  const row = data.items.find((i) => i.reference === refund.reference)!;
  assert.ok(row, 'refund in ledger');
  assert.equal(row.track, 'refund');
  assert.equal(row.moneyStatus, 'refunded_synthetic');
  assert.equal(row.caseReference, qr.caseRef);
  assert.equal(row.amountMinor, refund.approvedMinor);
  assert.ok(row.moneyAt);
  const exported = await call(financeA, 'get', '/admin/finance/ledger.csv').expect(200);
  assert.match(String(exported.headers['content-type']), /text\/csv/);
  assert.match(String(exported.headers['content-disposition']), /attachment/);
  const lines = exported.text.trim().split('\r\n');
  assert.equal(
    lines[0],
    'synthetic,track,reference,case_reference,insurer_id,amount_minor,currency,request_status,decision_status,money_status,submitted_at,decided_at,money_at',
  );
  assert.ok(lines.some((l) => l.includes(refund.reference) && l.includes('refunded_synthetic')));
  // Formula-looking cells are neutralised.
  const csvText = ledgerCsv({
    items: [{ ...row, caseReference: '=HYPERLINK("x")' }],
    synthetic: true,
    noMoneyMoves: true,
  });
  assert.ok(csvText.includes(`"'=HYPERLINK(""x"")"`));
  // The claim payout function returns money columns only.
  const columns = (
    await db.pool.query(
      "SELECT unnest(proargnames) AS n FROM pg_proc WHERE proname='finance_claim_payouts'",
    )
  ).rows.map((r) => r.n);
  for (const banned of [
    'payout_last4',
    'payout_bank',
    'claim_type',
    'incident_place',
    'insured_label',
  ])
    assert.ok(!columns.includes(banned), banned);
  await call(opsStaff, 'get', '/admin/finance/ledger.csv').expect(403);
});

test('audit G7: the money overview adds up, shows waiting work and stays finance/admin only', async () => {
  // A fresh individual payment today counts in today's premiums under its insurer.
  const { payment } = await pendingPayment(customer, individual(), 'card');
  await attempt(customer, payment.id, 'success');
  const day = today();
  const view = (a: Actor, q = `?from=${day}&to=${day}`) =>
    call(a, 'get', '/admin/finance/overview' + q);
  const o = (await view(financeA).expect(200)).body as MoneyOverview;
  assert.equal(o.synthetic, true);
  assert.equal(o.noMoneyMoves, true);
  assert.equal(o.currency, 'LAK');
  assert.deepEqual([o.periodStart, o.periodEnd], [day, day]);
  assert.ok(o.premiums.count >= 1);
  assert.ok(o.premiums.amountMinor >= payment.amountMinor);
  assert.equal(o.premiums.groupMinor + o.premiums.individualMinor, o.premiums.amountMinor);
  assert.ok(o.premiums.individualMinor >= payment.amountMinor);
  const a = o.byInsurer.find((i) => i.insurerId === 'demo-a')!;
  assert.ok(a && a.premiumsMinor >= payment.amountMinor && a.premiumCount >= 1);
  assert.equal(
    o.byInsurer.reduce((t, i) => t + i.premiumsMinor, 0),
    o.premiums.amountMinor,
  );
  assert.equal(
    o.byInsurer.reduce((t, i) => t + i.refundsMinor, 0),
    o.refundsPaid.amountMinor + o.replacementRefunds.amountMinor,
  );
  assert.equal(
    o.netMinor,
    o.premiums.amountMinor -
      o.refundsPaid.amountMinor -
      o.replacementRefunds.amountMinor -
      o.claimsPaid.amountMinor,
  );
  for (const n of [
    o.waiting.refundDecisions,
    o.waiting.refundsToPay.count,
    o.waiting.claimsToPay.count,
    o.waiting.openExceptions,
  ])
    assert.ok(Number.isInteger(n) && n >= 0);
  // The default period is this month to today; admin reads it too.
  const month = (await view(opsAdmin, '').expect(200)).body as MoneyOverview;
  assert.deepEqual([month.periodStart, month.periodEnd], [day.slice(0, 8) + '01', day]);
  assert.ok(month.premiums.amountMinor >= o.premiums.amountMinor);
  // A period with no activity reads zero; bad periods are refused.
  const empty = (await view(financeA, '?from=2001-01-01&to=2001-01-31').expect(200))
    .body as MoneyOverview;
  assert.equal(empty.premiums.count, 0);
  assert.equal(empty.netMinor, 0);
  assert.deepEqual(empty.byInsurer, []);
  await view(financeA, '?from=2026-12-10&to=2026-12-01').expect(400);
  await view(financeA, '?from=2024-01-01&to=2026-12-01').expect(422);
  await view(financeA, '?from=yesterday').expect(400);
  // Nobody else reads it.
  for (const x of [opsStaff, customer, submitter, insurerA, tourism, border]) {
    const r = await view(x);
    assert.ok([403, 404].includes(r.status), `${x.userId} got ${r.status}`);
  }
  await view(otherFinance).expect(404);
});

test('ADR-044: insurer settlement statement, four-eyes approval, immutability and insurer read', async () => {
  const body = {
    kind: 'insurer_settlement',
    party: 'demo-a',
    periodStart: daysAgo(3),
    periodEnd: today(),
    currency: qr.currency,
  };
  await call(financeA, 'post', '/admin/finance/statements', {
    ...body,
    periodStart: daysAgo(100),
  }).expect(400);
  await call(financeA, 'post', '/admin/finance/statements', { ...body, party: 'demo-z' }).expect(
    404,
  );
  const s = (await call(financeA, 'post', '/admin/finance/statements', body).expect(201))
    .body as StatementDetail;
  assert.match(s.reference, /^STL-[0-9A-F]{8}$/);
  assert.equal(s.status, 'draft');
  assert.equal(s.canApprove, false, 'the drafter never approves');
  const premiumRefs = s.lines.filter((l) => l.kind === 'premium').map((l) => l.sourceReference);
  assert.ok(premiumRefs.includes(qr.paidRef), 'LaoQR success line');
  assert.ok(premiumRefs.includes(desk.ref), 'desk payment line');
  assert.ok(!premiumRefs.includes(qr.failedRef), 'a failed attempt is not a premium');
  assert.ok(s.lines.some((l) => l.kind === 'refund' && l.sourceReference === refund.reference));
  const sum = (k: string) =>
    s.lines.filter((l) => l.kind === k).reduce((t, l) => t + l.amountMinor, 0);
  assert.equal(s.premiumsMinor, sum('premium'));
  assert.equal(s.refundsMinor, sum('refund'));
  assert.equal(s.netMinor, s.premiumsMinor - s.refundsMinor);
  assert.equal(s.lineCount, s.lines.length);
  // One live statement per party, period and currency.
  await call(financeB, 'post', '/admin/finance/statements', body).expect(409);
  // The insurer does not see a draft.
  const draftSeen = (
    (await call(insurerA, 'get', '/insurer/finance/statements').expect(200)).body as StatementList
  ).items.some((i) => i.id === s.id);
  assert.equal(draftSeen, false);
  // Four-eyes: the drafter cannot approve, through the API or the database.
  const self = await call(financeA, 'post', `/admin/finance/statements/${s.id}/action`, {
    action: 'approve',
  }).expect(403);
  assert.equal(self.body.error.code, 'DIFFERENT_APPROVER_REQUIRED');
  await assert.rejects(
    runtime(financeA, (c) =>
      c.query(
        "UPDATE finance_statements SET status='approved_by_finance',approved_by=$2 WHERE id=$1",
        [s.id, ids.financeA],
      ),
    ),
    /different finance or admin member|check constraint/,
  );
  // Cannot settle before approval; staff cannot approve.
  await call(financeA, 'post', `/admin/finance/statements/${s.id}/action`, {
    action: 'settle',
  }).expect(409);
  await call(opsStaff, 'post', `/admin/finance/statements/${s.id}/action`, {
    action: 'approve',
  }).expect(403);
  // Lines cannot be added to a draft after it was made.
  await assert.rejects(
    runtime(financeA, (c) =>
      c.query(
        "INSERT INTO finance_statement_lines(id,statement_id,tenant_id,line_kind,source_id,source_reference,case_reference,occurred_at,amount_minor,currency) VALUES($1,$2,$3,'premium',$1,'DEMO-00000000-01','ET-X',now(),1,'LAK')",
        [randomUUID(), s.id, org.ops],
      ),
    ),
    /fixed when the statement is drafted/,
  );
  // A different finance member approves.
  const approved = (
    await call(financeB, 'post', `/admin/finance/statements/${s.id}/action`, {
      action: 'approve',
    }).expect(201)
  ).body as StatementDetail;
  assert.equal(approved.status, 'approved_by_finance');
  assert.ok(approved.approvedAt);
  // Immutable after approval: no void, no second approval, no fact changes, no line changes.
  await call(financeA, 'post', `/admin/finance/statements/${s.id}/action`, {
    action: 'void',
  }).expect(409);
  await call(opsAdmin, 'post', `/admin/finance/statements/${s.id}/action`, {
    action: 'approve',
  }).expect(409);
  await assert.rejects(
    runtime(financeA, (c) =>
      c.query('UPDATE finance_statements SET net_minor=1 WHERE id=$1', [s.id]),
    ),
    /permission denied/,
  );
  await assert.rejects(
    db.pool.query('UPDATE finance_statements SET net_minor=net_minor+1 WHERE id=$1', [s.id]),
    /immutable|check constraint/,
  );
  await assert.rejects(
    db.pool.query('DELETE FROM finance_statement_lines WHERE statement_id=$1', [s.id]),
    /Immutable/,
  );
  // The insurer reads its own approved statement; another insurer does not.
  const own = (await call(insurerA, 'get', `/insurer/finance/statements/${s.id}`).expect(200))
    .body as StatementDetail;
  assert.equal(own.netMinor, s.netMinor);
  assert.equal(own.lines.length, s.lines.length);
  await call(insurerB, 'get', `/insurer/finance/statements/${s.id}`).expect(404);
  await call(submitter, 'get', `/agency/finance/statements/${s.id}`).expect(404);
  // Admin may not mark settled (finance only); finance marks it settled in the simulator.
  await call(opsAdmin, 'post', `/admin/finance/statements/${s.id}/action`, {
    action: 'settle',
  }).expect(403);
  const settled = (
    await call(financeA, 'post', `/admin/finance/statements/${s.id}/action`, {
      action: 'settle',
    }).expect(201)
  ).body as StatementDetail;
  assert.equal(settled.status, 'marked_settled_synthetic');
  assert.match(settled.settlementReference!, /^SIM-STL-[0-9A-F]{8}$/);
  await call(financeA, 'post', `/admin/finance/statements/${s.id}/action`, {
    action: 'settle',
  }).expect(409);
});

test('ADR-044: agency commission statement with the placeholder rate; agency reads its own only', async () => {
  const body = {
    kind: 'agency_commission',
    party: org.agency,
    periodStart: daysAgo(1),
    periodEnd: today(),
    currency: desk.currency,
  };
  await call(financeA, 'post', '/admin/finance/statements', {
    ...body,
    party: org.traveller,
  }).expect(404);
  const s = (await call(financeB, 'post', '/admin/finance/statements', body).expect(201))
    .body as StatementDetail;
  assert.match(s.reference, /^COM-[0-9A-F]{8}$/);
  assert.equal(s.rateBps, demoCommissionRateBps);
  assert.equal(s.rateSource, 'placeholder_constant');
  assert.deepEqual(
    s.lines.map((l) => [l.kind, l.sourceReference, l.amountMinor]),
    [['premium', desk.ref, desk.amount]],
  );
  assert.equal(s.netMinor, Math.floor((desk.amount * demoCommissionRateBps) / 10000));
  // The agency does not see a draft; void works on a draft only, then a new draft is allowed.
  assert.equal(
    ((await call(submitter, 'get', '/agency/finance/statements').expect(200)).body as StatementList)
      .items.length,
    0,
  );
  await call(financeB, 'post', `/admin/finance/statements/${s.id}/action`, {
    action: 'void',
  }).expect(201);
  const s2 = (await call(financeB, 'post', '/admin/finance/statements', body).expect(201))
    .body as StatementDetail;
  // Admin is a valid second approver.
  await call(opsAdmin, 'post', `/admin/finance/statements/${s2.id}/action`, {
    action: 'approve',
  }).expect(201);
  const paid = (
    await call(financeA, 'post', `/admin/finance/statements/${s2.id}/action`, {
      action: 'settle',
    }).expect(201)
  ).body as StatementDetail;
  assert.equal(paid.status, 'marked_paid_synthetic');
  assert.match(paid.settlementReference!, /^SIM-COM-[0-9A-F]{8}$/);
  // Agency preparer and submitter read their own; other agency, insurer, customer do not.
  for (const a of [submitter, preparer]) {
    const list = (await call(a, 'get', '/agency/finance/statements').expect(200))
      .body as StatementList;
    assert.deepEqual(
      list.items.map((i) => i.id),
      [s2.id],
    );
    assert.equal(list.items[0].canApprove, false);
    await call(a, 'get', `/agency/finance/statements/${s2.id}`).expect(200);
    await call(a, 'get', `/agency/finance/statements/${s.id}`).expect(404); // voided draft
  }
  assert.equal(
    (
      (await call(otherSubmitter, 'get', '/agency/finance/statements').expect(200))
        .body as StatementList
    ).items.length,
    0,
  );
  await call(otherSubmitter, 'get', `/agency/finance/statements/${s2.id}`).expect(404);
  await call(insurerA, 'get', `/insurer/finance/statements/${s2.id}`).expect(404);
  await call(customer, 'get', '/agency/finance/statements').expect(404); // no agency workspace
  const direct = await runtime<number>(customer, async (c) =>
    Number((await c.query('SELECT count(*) FROM finance_statements')).rows[0].count),
  );
  assert.equal(direct, 0);
  // An agency member cannot move its own statement.
  await assert.rejects(
    runtime(submitter, (c) =>
      c
        .query("UPDATE finance_statements SET status='void' WHERE id=$1 RETURNING id", [s2.id])
        .then((r) => {
          if (!r.rowCount) throw new Error('no row updated');
        }),
    ),
    /permission denied|no row updated/,
  );
});
