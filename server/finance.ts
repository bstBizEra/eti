import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Context } from '../shared/contracts.js';
import { productCatalog } from './catalog.js';
import {
  exceptionResolutions,
  noticeResolutions,
  financeApprovers,
  financeReaders,
  settlementHeader,
  settlementMaxBytes,
  settlementMaxRows,
  statementKinds,
  overviewMaxDays,
  statementMaxDays,
  statementNet,
  type FinanceException,
  type FinanceExceptionList,
  type FinanceParties,
  type Ledger,
  type LedgerItem,
  type MatchOutcome,
  type MoneyOverview,
  type MoneyOverviewInsurer,
  type PaymentNotice,
  type PaymentNoticeList,
  type SettlementImport,
  type SettlementImportDetail,
  type SettlementImportList,
  type Statement,
  type StatementDetail,
  type StatementKind,
  type StatementList,
} from '../shared/finance.js';
import { fail } from './auth.js';
import { insurerDirectory } from './insurerDirectory.js';

// Finance screens (ADR-044, migration 038). Every function runs inside a runtime-role
// transaction; RLS, the guard triggers and the finance_* SECURITY DEFINER read functions
// repeat the role, tenant, four-eyes and immutability checks made here. SYNTHETIC ONLY: no
// bank, payment provider, insurer or agency account is called and no money moves.

type Row = Record<string, any>;
const uuid = z.string().uuid();
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);
const hex8 = () => randomBytes(4).toString('hex').toUpperCase();

export function assertFinanceReader(ctx: Context) {
  if (!(financeReaders as readonly string[]).includes(ctx.role))
    fail(403, 'ROLE_DENIED', 'Your role cannot open the finance screens.');
}
const assertWriter = (ctx: Context) => {
  if (ctx.role !== 'finance') fail(403, 'ROLE_DENIED', 'Only finance can do this.');
};

// ---------------------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------------------

export const importInput = z
  .object({
    csv: z.string().min(1).max(settlementMaxBytes),
    source: z.enum(['upload', 'paste']),
    fileName: z
      .string()
      .regex(/^[A-Za-z0-9 ._()-]{1,120}$/)
      .optional(),
  })
  .strict();

const rowSchema = z
  .object({
    provider_reference: z
      .string()
      .regex(
        /^(DEMO-[0-9A-F]{8}-[0-9]{2}|ET[0-9A-HJKMNP-TV-Z]{12})$/,
        'Use the simulator reference DEMO-XXXXXXXX-NN or the 14-character gateway reference.',
      ),
    amount_minor: z
      .string()
      .regex(/^[1-9][0-9]{0,10}$/, 'Whole minor units, greater than zero.')
      .transform(Number),
    currency: z.string().regex(/^[A-Z]{3}$/, 'Three capital letters, such as LAK or USD.'),
    paid_at: z.iso.datetime({ offset: true, message: 'ISO 8601 time with a time zone.' }),
  })
  .strict();
export type ParsedRow = {
  lineNo: number;
  providerReference: string;
  amountMinor: number;
  currency: string;
  paidAt: string;
};

const schemaError = (message: string, fields: { path: string; message: string }[] = []) => {
  throw new HttpException({ code: 'CSV_SCHEMA', message, fields: fields.slice(0, 20) }, 422);
};

/**
 * Parses a synthetic settlement file under the strict schema: the exact header
 * `provider_reference,amount_minor,currency,paid_at`, then 1 to 2000 rows. Any bad row
 * rejects the whole file (nothing is stored), with the line numbers.
 */
export function parseSettlementCsv(csv: string): ParsedRow[] {
  let records: string[][];
  try {
    records = parse(csv.replace(/^﻿/, ''), {
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
    }) as string[][];
  } catch {
    return schemaError('The file is not valid CSV.');
  }
  const [header, ...rows] = records;
  if (!header || header.join(',') !== settlementHeader.join(','))
    schemaError(`The first line must be exactly: ${settlementHeader.join(',')}`);
  if (!rows.length) schemaError('The file has no settlement rows.');
  if (rows.length > settlementMaxRows)
    schemaError(`A file holds at most ${settlementMaxRows} rows.`);
  const errors: { path: string; message: string }[] = [];
  const parsed: ParsedRow[] = [];
  rows.forEach((cells, index) => {
    const lineNo = index + 1;
    if (cells.length !== settlementHeader.length) {
      errors.push({
        path: `row ${lineNo}`,
        message: `Expected ${settlementHeader.length} columns, found ${cells.length}.`,
      });
      return;
    }
    const result = rowSchema.safeParse(
      Object.fromEntries(settlementHeader.map((h, i) => [h, cells[i]])),
    );
    if (!result.success) {
      for (const issue of result.error.issues)
        errors.push({ path: `row ${lineNo}.${issue.path.join('.')}`, message: issue.message });
      return;
    }
    parsed.push({
      lineNo,
      providerReference: result.data.provider_reference,
      amountMinor: result.data.amount_minor,
      currency: result.data.currency,
      paidAt: new Date(result.data.paid_at).toISOString(),
    });
  });
  if (errors.length) schemaError('The file does not match the settlement schema.', errors);
  return parsed;
}

export type RecordedPayment = {
  paymentId: string;
  succeeded: boolean;
  amountMinor: number;
  currency: string;
  caseReference: string;
  /** The reference of the capture that settled the payment, when it succeeded. */
  successReference: string | null;
};
export type Classified = ParsedRow & { outcome: MatchOutcome; recorded: RecordedPayment | null };

/**
 * Classifies each line, in file order:
 * - unmatched: no recorded synthetic payment for the reference, or the payment never
 *   succeeded (the provider reports money we have no success for);
 * - duplicate: the reference was already reconciled (earlier in this file or in an earlier
 *   import), or it is a second capture for a quote whose payment already succeeded under
 *   another reference;
 * - amount_mismatch: the amount or currency differs from the recorded payment;
 * - matched: otherwise.
 */
export function classifyLines(
  rows: ParsedRow[],
  recorded: Map<string, RecordedPayment>,
  alreadyReconciled: Set<string>,
): Classified[] {
  const seen = new Set(alreadyReconciled);
  return rows.map((row) => {
    const payment = recorded.get(row.providerReference) ?? null;
    if (!payment || !payment.succeeded) return { ...row, outcome: 'unmatched', recorded: null };
    const repeat = seen.has(row.providerReference);
    seen.add(row.providerReference);
    if (repeat || payment.successReference !== row.providerReference)
      return { ...row, outcome: 'duplicate', recorded: payment };
    if (payment.amountMinor !== row.amountMinor || payment.currency !== row.currency)
      return { ...row, outcome: 'amount_mismatch', recorded: payment };
    return { ...row, outcome: 'matched', recorded: payment };
  });
}

const importColumns = `i.*, u.name AS imported_by_name`;
function importView(row: Row): SettlementImport {
  return {
    id: row.id,
    reference: row.reference,
    source: row.source,
    fileName: row.file_name,
    lineCount: row.line_count,
    counts: {
      matched: row.matched_count,
      unmatched: row.unmatched_count,
      amount_mismatch: row.mismatch_count,
      duplicate: row.duplicate_count,
    },
    importedByName: row.imported_by_name,
    createdAt: iso(row.created_at)!,
    synthetic: true,
  };
}

export async function importSettlement(
  db: PoolClient,
  ctx: Context,
  input: unknown,
): Promise<SettlementImportDetail> {
  assertWriter(ctx);
  const body = importInput.parse(input);
  const rows = parseSettlementCsv(body.csv);
  const refs = [...new Set(rows.map((r) => r.providerReference))];
  const recorded = new Map<string, RecordedPayment>();
  for (const r of (await db.query('SELECT * FROM finance_payment_lookup($1)', [refs])).rows)
    recorded.set(r.reference, {
      paymentId: r.payment_id,
      succeeded: r.payment_status === 'SIMULATED_SUCCEEDED',
      amountMinor: Number(r.amount_minor),
      currency: r.currency,
      caseReference: r.case_reference,
      successReference: r.success_reference,
    });
  // Serialise imports per operations tenant so two files cannot both claim a first capture.
  await db.query("SELECT pg_advisory_xact_lock(hashtext('finance.reconcile:' || $1))", [
    ctx.tenantId,
  ]);
  const earlier = new Set<string>(
    (
      await db.query(
        'SELECT DISTINCT provider_reference FROM finance_settlement_lines WHERE tenant_id=$1 AND payment_id IS NOT NULL AND provider_reference=ANY($2)',
        [ctx.tenantId, refs],
      )
    ).rows.map((r) => r.provider_reference),
  );
  const lines = classifyLines(rows, recorded, earlier);
  const count = (o: MatchOutcome) => lines.filter((l) => l.outcome === o).length;
  const id = randomUUID();
  await db.query(
    `INSERT INTO finance_settlement_imports(id,tenant_id,reference,source,file_name,file_sha256,
      line_count,matched_count,unmatched_count,mismatch_count,duplicate_count,imported_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      id,
      ctx.tenantId,
      'REC-' + hex8(),
      body.source,
      body.fileName ?? null,
      createHash('sha256').update(body.csv).digest('hex'),
      lines.length,
      count('matched'),
      count('unmatched'),
      count('amount_mismatch'),
      count('duplicate'),
      ctx.userId,
    ],
  );
  for (const line of lines) {
    const lineId = randomUUID();
    await db.query(
      `INSERT INTO finance_settlement_lines(id,import_id,tenant_id,line_no,provider_reference,
        amount_minor,currency,paid_at,outcome,payment_id,case_reference,recorded_amount_minor,
        recorded_currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        lineId,
        id,
        ctx.tenantId,
        line.lineNo,
        line.providerReference,
        line.amountMinor,
        line.currency,
        line.paidAt,
        line.outcome,
        line.recorded?.paymentId ?? null,
        line.recorded?.caseReference ?? null,
        line.recorded?.amountMinor ?? null,
        line.recorded?.currency ?? null,
      ],
    );
    if (line.outcome === 'duplicate')
      await db.query(
        `INSERT INTO finance_exceptions(id,tenant_id,reference,kind,line_id,payment_id,
          case_reference,amount_minor,currency) VALUES($1,$2,$3,'duplicate_payment',$4,$5,$6,$7,$8)`,
        [
          randomUUID(),
          ctx.tenantId,
          'FEX-' + hex8(),
          lineId,
          line.recorded!.paymentId,
          line.recorded!.caseReference,
          line.amountMinor,
          line.currency,
        ],
      );
  }
  return importDetail(db, id);
}

export async function listImports(db: PoolClient): Promise<SettlementImportList> {
  const rows = (
    await db.query(
      `SELECT ${importColumns} FROM finance_settlement_imports i JOIN users u ON u.id=i.imported_by
       ORDER BY i.created_at DESC, i.id LIMIT 100`,
    )
  ).rows;
  return { items: rows.map(importView), synthetic: true };
}

export async function importDetail(db: PoolClient, id: string): Promise<SettlementImportDetail> {
  uuid.parse(id);
  const row = (
    await db.query(
      `SELECT ${importColumns} FROM finance_settlement_imports i JOIN users u ON u.id=i.imported_by WHERE i.id=$1`,
      [id],
    )
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Settlement import was not found.');
  const lines = (
    await db.query('SELECT * FROM finance_settlement_lines WHERE import_id=$1 ORDER BY line_no', [
      id,
    ])
  ).rows;
  return {
    ...importView(row),
    lines: lines.map((l) => ({
      lineNo: l.line_no,
      providerReference: l.provider_reference,
      amountMinor: Number(l.amount_minor),
      currency: l.currency,
      paidAt: iso(l.paid_at)!,
      outcome: l.outcome,
      caseReference: l.case_reference,
      recordedAmountMinor:
        l.recorded_amount_minor === null ? null : Number(l.recorded_amount_minor),
      recordedCurrency: l.recorded_currency,
    })),
  };
}

const exceptionSelect = `SELECT x.*, l.provider_reference, i.reference AS import_reference,
  u.name AS resolved_by_name FROM finance_exceptions x
  JOIN finance_settlement_lines l ON l.id=x.line_id
  JOIN finance_settlement_imports i ON i.id=l.import_id
  LEFT JOIN users u ON u.id=x.resolved_by`;
const exceptionView = (row: Row): FinanceException => ({
  id: row.id,
  reference: row.reference,
  kind: row.kind,
  importReference: row.import_reference,
  providerReference: row.provider_reference,
  caseReference: row.case_reference,
  amountMinor: Number(row.amount_minor),
  currency: row.currency,
  status: row.status,
  resolution: row.resolution,
  resolvedByName: row.resolved_by_name,
  createdAt: iso(row.created_at)!,
  resolvedAt: iso(row.resolved_at),
});

export async function listExceptions(db: PoolClient): Promise<FinanceExceptionList> {
  const rows = (
    await db.query(`${exceptionSelect} ORDER BY x.status, x.created_at DESC, x.id LIMIT 200`)
  ).rows;
  return { items: rows.map(exceptionView), synthetic: true };
}

const resolveInput = z.object({ resolution: z.enum(exceptionResolutions) }).strict();
export async function resolveException(
  db: PoolClient,
  ctx: Context,
  id: string,
  input: unknown,
): Promise<FinanceException> {
  assertWriter(ctx);
  uuid.parse(id);
  const { resolution } = resolveInput.parse(input);
  const row = (await db.query('SELECT status FROM finance_exceptions WHERE id=$1 FOR UPDATE', [id]))
    .rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Exception was not found.');
  if (row.status !== 'open') fail(409, 'ALREADY_RESOLVED', 'This exception is already resolved.');
  await db.query(
    "UPDATE finance_exceptions SET status='resolved',resolution=$2,resolved_by=$3 WHERE id=$1",
    [id, resolution, ctx.userId],
  );
  return exceptionView((await db.query(`${exceptionSelect} WHERE x.id=$1`, [id])).rows[0]);
}

// ---------------------------------------------------------------------------------------
// Gateway payment notices that did not settle (ADR-107, migration 092). Read and closed only
// through the two finance functions; closing records a result and never marks a trip paid.
// ---------------------------------------------------------------------------------------

const noticeView = (row: Row): PaymentNotice => ({
  id: row.id,
  receivedAt: iso(row.received_at)!,
  reference: row.reference,
  billId: row.bill_id,
  paidStatus: row.paid_status,
  amountMinor: Number(row.amount_minor),
  currency: row.currency,
  payingBank: row.paying_bank,
  paymentAt: iso(row.payment_at),
  deliveries: row.deliveries,
  stuck: row.stuck,
  reason: row.reason,
  caseReference: row.case_reference,
  expectedMinor: row.expected_minor === null ? null : Number(row.expected_minor),
  expectedCurrency: row.expected_currency,
  tripPaid: row.payment_status === 'SIMULATED_SUCCEEDED',
  resolution: row.resolution,
  resolvedByName: row.resolved_by_name,
  resolvedAt: iso(row.resolved_at),
});
const openNotices = async (db: PoolClient) =>
  Number(
    (
      await db.query(
        'SELECT count(*)::int AS n FROM finance_payment_notices() WHERE resolution IS NULL',
      )
    ).rows[0].n,
  );

/** Open notices first, then the newest closed ones. */
export async function listNotices(db: PoolClient): Promise<PaymentNoticeList> {
  const rows = (
    await db.query(
      `SELECT * FROM finance_payment_notices()
       ORDER BY resolution IS NOT NULL, received_at DESC, id LIMIT 200`,
    )
  ).rows;
  return { items: rows.map(noticeView), open: await openNotices(db), synthetic: true };
}

/** The notice as finance sees it, or 404. */
export async function noticeForWriter(db: PoolClient, ctx: Context, id: string) {
  assertWriter(ctx);
  uuid.parse(id);
  const row = (await db.query('SELECT * FROM finance_payment_notices() WHERE id=$1', [id])).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Payment notice was not found.');
  return noticeView(row);
}

const closeInput = z.object({ resolution: z.enum(noticeResolutions) }).strict();
export async function resolveNotice(
  db: PoolClient,
  ctx: Context,
  id: string,
  input: unknown,
): Promise<PaymentNotice> {
  const { resolution } = closeInput.parse(input);
  const notice = await noticeForWriter(db, ctx, id);
  if (notice.stuck) fail(409, 'NOTICE_OPEN', 'Check this notice again before closing it.');
  const closed = (await db.query('SELECT finance_notice_resolve($1,$2) AS ok', [id, resolution]))
    .rows[0].ok;
  if (!closed) fail(409, 'ALREADY_RESOLVED', 'This payment notice is already closed.');
  return noticeForWriter(db, ctx, id);
}

// ---------------------------------------------------------------------------------------
// Ledger: read-only, across the ADR-040 refund and ADR-041 claim payout money tracks.
// ---------------------------------------------------------------------------------------

export async function ledger(db: PoolClient): Promise<Ledger> {
  const refunds = (
    await db.query(
      `SELECT reference,case_reference,insurer_id,approved_minor,currency,request_status,
        decision_status,money_status,submitted_at,decided_at,
        CASE WHEN money_status<>'not_started' THEN money_at END AS money_at
       FROM refund_requests WHERE request_status<>'draft'
       ORDER BY submitted_at DESC NULLS LAST, id LIMIT 1000`,
    )
  ).rows;
  const claims = (await db.query('SELECT * FROM finance_claim_payouts()')).rows;
  // Automatic refunds when a changed trip's new premium was below the premium held (ADR-103).
  const replacements = (
    await db.query(
      "SELECT * FROM finance_replacement_refunds('2000-01-01','2999-12-31',NULL) ORDER BY paid_at DESC LIMIT 1000",
    )
  ).rows;
  const item = (track: LedgerItem['track'], r: Row, amount: unknown): LedgerItem => ({
    track,
    reference: r.reference,
    caseReference: r.case_reference,
    insurerId: r.insurer_id,
    amountMinor: amount === null || amount === undefined ? null : Number(amount),
    currency: r.currency,
    requestStatus: r.request_status,
    decisionStatus: r.decision_status,
    moneyStatus: r.money_status,
    submittedAt: iso(r.submitted_at),
    decidedAt: iso(r.decided_at),
    moneyAt: iso(r.money_at),
  });
  const items = [
    ...refunds.map((r) => item('refund', r, r.approved_minor)),
    ...claims.map((r) => item('claim_payout', r, r.amount_minor)),
    ...replacements.map((r) =>
      item(
        'replacement_refund',
        {
          reference: r.provider_reference,
          case_reference: r.case_reference,
          insurer_id: r.insurer_id,
          currency: r.currency,
          request_status: 'closed',
          decision_status: 'automatic',
          money_status: 'refunded_synthetic',
          submitted_at: r.paid_at,
          decided_at: r.paid_at,
          money_at: r.paid_at,
        },
        r.amount_minor,
      ),
    ),
  ].sort((a, b) => (b.submittedAt ?? '').localeCompare(a.submittedAt ?? ''));
  return { items, synthetic: true, noMoneyMoves: true };
}

/** A CSV cell; formula-looking text is prefixed so a spreadsheet never evaluates it. */
const cell = (value: unknown) => {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
export const ledgerCsvHeader = [
  'synthetic',
  'track',
  'reference',
  'case_reference',
  'insurer_id',
  'amount_minor',
  'currency',
  'request_status',
  'decision_status',
  'money_status',
  'submitted_at',
  'decided_at',
  'money_at',
];
export function ledgerCsv(data: Ledger) {
  const lines = [ledgerCsvHeader.join(',')];
  for (const i of data.items)
    lines.push(
      [
        'true',
        i.track,
        i.reference,
        i.caseReference,
        i.insurerId,
        i.amountMinor,
        i.currency,
        i.requestStatus,
        i.decisionStatus,
        i.moneyStatus,
        i.submittedAt,
        i.decidedAt,
        i.moneyAt,
      ]
        .map(cell)
        .join(','),
    );
  return lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------------------------------
// Statements: insurer settlement and agency commission.
// ---------------------------------------------------------------------------------------

const dateText = z.iso.date();
export const statementInput = z
  .object({
    kind: z.enum(statementKinds),
    /** Insurer brand id (demo-a..e) or agency tenant id. */
    party: z.string().min(1).max(60),
    periodStart: dateText,
    periodEnd: dateText,
    /** Kip only (ADR-071): every premium, refund and commission is stored in LAK. */
    currency: z.literal('LAK').default('LAK'),
  })
  .strict()
  .superRefine((v, ctx) => {
    const days = (Date.parse(v.periodEnd) - Date.parse(v.periodStart)) / 86_400_000;
    if (days < 0)
      ctx.addIssue({ code: 'custom', path: ['periodEnd'], message: 'End on or after the start.' });
    else if (days >= statementMaxDays)
      ctx.addIssue({
        code: 'custom',
        path: ['periodEnd'],
        message: `A period is at most ${statementMaxDays} days.`,
      });
  });

const statementSelect = `SELECT s.*, s.period_start::text AS start_text,
  s.period_end::text AS end_text, c.name AS created_by_name, a.name AS approved_by_name,
  t.name AS settled_by_name FROM finance_statements s JOIN users c ON c.id=s.created_by
  LEFT JOIN users a ON a.id=s.approved_by LEFT JOIN users t ON t.id=s.settled_by`;
function statementView(row: Row, ctx: Context): Statement {
  return {
    id: row.id,
    reference: row.reference,
    kind: row.kind,
    partyTenantId: row.party_tenant_id,
    partyName: row.party_name,
    insurerId: row.insurer_id,
    periodStart: row.start_text,
    periodEnd: row.end_text,
    currency: row.currency,
    premiumsMinor: Number(row.premiums_minor),
    refundsMinor: Number(row.refunds_minor),
    rateBps: row.rate_bps,
    rateSource: row.rate_source,
    netMinor: Number(row.net_minor),
    lineCount: row.line_count,
    status: row.status,
    createdByName: row.created_by_name,
    approvedByName: row.approved_by_name,
    settledByName: row.settled_by_name,
    settlementReference: row.settlement_reference,
    createdAt: iso(row.created_at)!,
    approvedAt: iso(row.approved_at),
    settledAt: iso(row.settled_at),
    canApprove:
      row.status === 'draft' &&
      row.created_by !== ctx.userId &&
      (financeApprovers as readonly string[]).includes(ctx.role),
    synthetic: true,
  };
}

export async function financeParties(db: PoolClient): Promise<FinanceParties> {
  const agencies = (await db.query('SELECT id,name FROM finance_agencies()')).rows;
  return {
    insurers: (await insurerDirectory(db)).insurers
      .filter((i) => i.tenantId)
      .map((i) => ({ id: i.id, name: i.name.en })),
    agencies: agencies.map((a) => ({ id: a.id, name: a.name })),
    commissionRateBps: (await productCatalog(db)).commissionRateBps,
  };
}

type DraftLine = {
  kind: 'premium' | 'refund';
  sourceId: string;
  sourceReference: string;
  caseReference: string;
  occurredAt: string;
  amountMinor: number;
};

export async function createStatement(
  db: PoolClient,
  ctx: Context,
  input: unknown,
): Promise<StatementDetail> {
  assertWriter(ctx);
  const body = statementInput.parse(input);
  let partyTenant: string, partyName: string, insurerId: string | null, rateBps: number | null;
  if (body.kind === 'insurer_settlement') {
    const brand = (await insurerDirectory(db)).insurers.find((i) => i.id === body.party);
    const tenant = brand?.tenantId;
    if (!brand || !tenant) fail(404, 'NOT_FOUND', 'Insurer was not found.');
    partyTenant = tenant!;
    partyName = brand!.name.en;
    insurerId = brand!.id;
    rateBps = null;
  } else {
    uuid.parse(body.party);
    const agency = (
      await db.query('SELECT id,name FROM finance_agencies() WHERE id=$1', [body.party])
    ).rows[0];
    if (!agency) fail(404, 'NOT_FOUND', 'Agency was not found.');
    partyTenant = agency.id;
    partyName = agency.name;
    insurerId = null;
    rateBps = (await productCatalog(db)).commissionRateBps;
  }
  const premiums = (
    await db.query('SELECT * FROM finance_paid_payments($1,$2,$3)', [
      body.periodStart,
      body.periodEnd,
      body.currency,
    ])
  ).rows.filter((p) =>
    insurerId
      ? p.insurer_id === insurerId
      : p.case_tenant_id === partyTenant && p.case_tenant_kind === 'operator',
  );
  // Refunds when a changed trip's premium fell below the premium held (ADR-103).
  const replacementRefunds = (
    await db.query('SELECT * FROM finance_replacement_refunds($1,$2,$3)', [
      body.periodStart,
      body.periodEnd,
      body.currency,
    ])
  ).rows.filter((p) =>
    insurerId
      ? p.insurer_id === insurerId
      : p.case_tenant_id === partyTenant && p.case_tenant_kind === 'operator',
  );
  // Refunds the simulator marked refunded in the period (ADR-040 money track).
  const refunds = (
    await db.query(
      `SELECT id,reference,case_reference,approved_minor,money_at FROM refund_requests
       WHERE money_status='refunded_synthetic' AND currency=$3
        AND money_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Vientiane')
        AND money_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Vientiane')
        AND (CASE WHEN $4::text IS NOT NULL THEN insurer_id=$4 ELSE tenant_id=$5 END)`,
      [body.periodStart, body.periodEnd, body.currency, insurerId, partyTenant],
    )
  ).rows;
  const lines: DraftLine[] = [
    ...premiums.map((p) => ({
      kind: 'premium' as const,
      sourceId: p.payment_id,
      sourceReference: p.provider_reference,
      caseReference: p.case_reference,
      occurredAt: iso(p.paid_at)!,
      amountMinor: Number(p.amount_minor),
    })),
    ...refunds.map((r) => ({
      kind: 'refund' as const,
      sourceId: r.id,
      sourceReference: r.reference,
      caseReference: r.case_reference,
      occurredAt: iso(r.money_at)!,
      amountMinor: Number(r.approved_minor),
    })),
    ...replacementRefunds.map((r) => ({
      kind: 'refund' as const,
      sourceId: r.payment_id,
      sourceReference: r.provider_reference,
      caseReference: r.case_reference,
      occurredAt: iso(r.paid_at)!,
      amountMinor: Number(r.amount_minor),
    })),
  ];
  if (lines.length > 5000) fail(422, 'TOO_MANY_LINES', 'Choose a shorter period.');
  const sum = (kind: DraftLine['kind']) =>
    lines.filter((l) => l.kind === kind).reduce((s, l) => s + l.amountMinor, 0);
  const premiumsMinor = sum('premium'),
    refundsMinor = sum('refund');
  const live = (
    await db.query(
      `SELECT 1 FROM finance_statements WHERE kind=$1 AND party_tenant_id=$2
        AND coalesce(insurer_id,'')=coalesce($3,'') AND period_start=$4 AND period_end=$5
        AND currency=$6 AND status<>'void'`,
      [body.kind, partyTenant, insurerId, body.periodStart, body.periodEnd, body.currency],
    )
  ).rowCount;
  if (live)
    fail(409, 'STATEMENT_EXISTS', 'A statement for this party, period and currency exists.');
  const id = randomUUID();
  await db.query(
    `INSERT INTO finance_statements(id,tenant_id,reference,kind,party_tenant_id,party_name,insurer_id,
      period_start,period_end,currency,premiums_minor,refunds_minor,rate_bps,rate_source,net_minor,
      line_count,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
    [
      id,
      ctx.tenantId,
      (body.kind === 'insurer_settlement' ? 'STL-' : 'COM-') + hex8(),
      body.kind,
      partyTenant,
      partyName,
      insurerId,
      body.periodStart,
      body.periodEnd,
      body.currency,
      premiumsMinor,
      refundsMinor,
      rateBps,
      rateBps === null ? null : 'placeholder_constant',
      statementNet(body.kind, premiumsMinor, refundsMinor, rateBps),
      lines.length,
      ctx.userId,
    ],
  );
  for (const l of lines)
    await db.query(
      `INSERT INTO finance_statement_lines(id,statement_id,tenant_id,line_kind,source_id,
        source_reference,case_reference,occurred_at,amount_minor,currency)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        randomUUID(),
        id,
        ctx.tenantId,
        l.kind,
        l.sourceId,
        l.sourceReference,
        l.caseReference,
        l.occurredAt,
        l.amountMinor,
        body.currency,
      ],
    );
  return statementDetail(db, ctx, id);
}

const listQuery = z.object({ kind: z.enum(statementKinds).optional() }).strict();
export async function listStatements(
  db: PoolClient,
  ctx: Context,
  query: unknown,
  kind?: StatementKind,
): Promise<StatementList> {
  const q = listQuery.parse(query ?? {});
  const rows = (
    await db.query(
      `${statementSelect} WHERE ($1::text IS NULL OR s.kind=$1) ORDER BY s.created_at DESC, s.id LIMIT 200`,
      [kind ?? q.kind ?? null],
    )
  ).rows;
  return { items: rows.map((r) => statementView(r, ctx)), synthetic: true, noMoneyMoves: true };
}

export async function statementDetail(
  db: PoolClient,
  ctx: Context,
  id: string,
  kind?: StatementKind,
): Promise<StatementDetail> {
  uuid.parse(id);
  const row = (
    await db.query(`${statementSelect} WHERE s.id=$1 AND ($2::text IS NULL OR s.kind=$2)`, [
      id,
      kind ?? null,
    ])
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Statement was not found.');
  const lines = (
    await db.query(
      'SELECT * FROM finance_statement_lines WHERE statement_id=$1 ORDER BY occurred_at, id',
      [id],
    )
  ).rows;
  return {
    ...statementView(row, ctx),
    lines: lines.map((l) => ({
      kind: l.line_kind,
      sourceReference: l.source_reference,
      caseReference: l.case_reference,
      occurredAt: iso(l.occurred_at)!,
      amountMinor: Number(l.amount_minor),
      currency: l.currency,
    })),
  };
}

const actionInput = z.object({ action: z.enum(['approve', 'void', 'settle']) }).strict();
/**
 * Moves a statement: approve (a different finance or admin member than the drafter), void a
 * draft (finance) or mark an approved statement settled/paid in the simulator (finance).
 */
export async function statementAction(
  db: PoolClient,
  ctx: Context,
  id: string,
  input: unknown,
): Promise<StatementDetail> {
  uuid.parse(id);
  const { action } = actionInput.parse(input);
  const row = (await db.query('SELECT * FROM finance_statements WHERE id=$1 FOR UPDATE', [id]))
    .rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Statement was not found.');
  if (action === 'approve') {
    if (!(financeApprovers as readonly string[]).includes(ctx.role))
      fail(403, 'ROLE_DENIED', 'Your role cannot approve statements.');
    if (row.status !== 'draft') fail(409, 'NOT_DRAFT', 'Only a draft statement can be approved.');
    if (row.created_by === ctx.userId)
      fail(
        403,
        'DIFFERENT_APPROVER_REQUIRED',
        'A different finance or admin member approves this statement.',
      );
    await db.query(
      "UPDATE finance_statements SET status='approved_by_finance',approved_by=$2 WHERE id=$1",
      [id, ctx.userId],
    );
  } else if (action === 'void') {
    assertWriter(ctx);
    if (row.status !== 'draft') fail(409, 'NOT_DRAFT', 'An approved statement cannot be voided.');
    await db.query("UPDATE finance_statements SET status='void' WHERE id=$1", [id]);
  } else {
    assertWriter(ctx);
    if (row.status !== 'approved_by_finance')
      fail(409, 'NOT_APPROVED', 'Only an approved statement can be marked settled.');
    const insurer = row.kind === 'insurer_settlement';
    await db.query(
      'UPDATE finance_statements SET status=$2,settled_by=$3,settlement_reference=$4 WHERE id=$1',
      [
        id,
        insurer ? 'marked_settled_synthetic' : 'marked_paid_synthetic',
        ctx.userId,
        (insurer ? 'SIM-STL-' : 'SIM-COM-') + hex8(),
      ],
    );
  }
  return statementDetail(db, ctx, id);
}

// ---------------------------------------------------------------------------------------
// Money overview (audit G7): the finance and admin landing view.
// ---------------------------------------------------------------------------------------

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const overviewQuery = z
  .object({ from: isoDay.optional(), to: isoDay.optional() })
  .strip()
  .refine((q) => !q.from || !q.to || q.from <= q.to, 'The period ends before it starts.');

/** Money in and out for a Vientiane date period (default: this month to today). */
export async function moneyOverview(
  db: PoolClient,
  query: unknown,
  now = new Date(),
): Promise<MoneyOverview> {
  const q = overviewQuery.parse(query ?? {});
  const today = new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  const periodEnd = q.to ?? today,
    periodStart = q.from ?? periodEnd.slice(0, 8) + '01';
  const days = (Date.parse(periodEnd) - Date.parse(periodStart)) / 86_400_000 + 1;
  if (!(days >= 1 && days <= overviewMaxDays))
    fail(422, 'PERIOD_INVALID', `Choose a period of 1 to ${overviewMaxDays} days.`);
  const period = [periodStart, periodEnd, 'LAK'];
  const premiums = (await db.query('SELECT * FROM finance_paid_payments($1,$2,$3)', period)).rows;
  const replacements = (
    await db.query('SELECT * FROM finance_replacement_refunds($1,$2,$3)', period)
  ).rows;
  const inPeriod = `>= ($1::date::timestamp AT TIME ZONE 'Asia/Vientiane')
    AND {col} < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Vientiane')`;
  const refundsPaid = (
    await db.query(
      `SELECT insurer_id, approved_minor FROM refund_requests
        WHERE money_status='refunded_synthetic' AND currency=$3
          AND money_at ${inPeriod.replace('{col}', 'money_at')}`,
      period,
    )
  ).rows;
  const refundWaiting = (
    await db.query(
      `SELECT count(*) FILTER (WHERE decision_status='pending')::int AS decisions,
              count(*) FILTER (WHERE decision_status IN ('approved','partially_approved')
                AND money_status<>'refunded_synthetic')::int AS to_pay,
              coalesce(sum(approved_minor) FILTER (WHERE decision_status IN
                ('approved','partially_approved') AND money_status<>'refunded_synthetic'),0)::bigint
                AS to_pay_minor
         FROM refund_requests WHERE request_status NOT IN ('draft','withdrawn') AND currency='LAK'`,
    )
  ).rows[0];
  const claims = (await db.query('SELECT * FROM finance_claim_payouts()')).rows.filter(
    (c) => c.currency === 'LAK',
  );
  const from = Date.parse(`${periodStart}T00:00:00+07:00`),
    to = Date.parse(`${periodEnd}T00:00:00+07:00`) + 86_400_000;
  const claimsPaid = claims.filter((c) => {
    const at = c.money_at ? new Date(c.money_at).getTime() : NaN;
    return c.money_status === 'paid_synthetic' && at >= from && at < to;
  });
  const claimsToPay = claims.filter(
    (c) => c.money_status !== 'paid_synthetic' && c.request_status !== 'withdrawn',
  );
  const openExceptions = Number(
    (await db.query("SELECT count(*)::int AS n FROM finance_exceptions WHERE status='open'"))
      .rows[0].n,
  );
  const sum = (rows: Row[], col: string) => rows.reduce((t, r) => t + Number(r[col] ?? 0), 0);
  const dir = await insurerDirectory(db);
  const insurers = new Map<string, MoneyOverviewInsurer>();
  const line = (id: string) => {
    let l = insurers.get(id);
    if (!l) {
      l = {
        insurerId: id,
        name: dir.insurers.find((i) => i.id === id)?.name.en ?? id,
        premiumCount: 0,
        premiumsMinor: 0,
        refundsMinor: 0,
        claimsPaidMinor: 0,
      };
      insurers.set(id, l);
    }
    return l;
  };
  for (const p of premiums) {
    const l = line(p.insurer_id);
    l.premiumCount += 1;
    l.premiumsMinor += Number(p.amount_minor);
  }
  for (const r of refundsPaid) line(r.insurer_id).refundsMinor += Number(r.approved_minor ?? 0);
  for (const r of replacements) line(r.insurer_id).refundsMinor += Number(r.amount_minor);
  for (const c of claimsPaid) line(c.insurer_id).claimsPaidMinor += Number(c.amount_minor ?? 0);
  const premiumsMinor = sum(premiums, 'amount_minor'),
    refundsMinor = sum(refundsPaid, 'approved_minor'),
    replacementMinor = sum(replacements, 'amount_minor'),
    claimsPaidMinor = sum(claimsPaid, 'amount_minor');
  return {
    periodStart,
    periodEnd,
    currency: 'LAK',
    premiums: {
      count: premiums.length,
      amountMinor: premiumsMinor,
      groupMinor: sum(
        premiums.filter((p) => p.case_tenant_kind === 'operator'),
        'amount_minor',
      ),
      individualMinor: sum(
        premiums.filter((p) => p.case_tenant_kind !== 'operator'),
        'amount_minor',
      ),
    },
    refundsPaid: { count: refundsPaid.length, amountMinor: refundsMinor },
    replacementRefunds: { count: replacements.length, amountMinor: replacementMinor },
    claimsPaid: { count: claimsPaid.length, amountMinor: claimsPaidMinor },
    netMinor: premiumsMinor - refundsMinor - replacementMinor - claimsPaidMinor,
    waiting: {
      refundDecisions: Number(refundWaiting.decisions),
      refundsToPay: {
        count: Number(refundWaiting.to_pay),
        amountMinor: Number(refundWaiting.to_pay_minor),
      },
      claimsToPay: { count: claimsToPay.length, amountMinor: sum(claimsToPay, 'amount_minor') },
      openExceptions,
      paymentNotices: await openNotices(db),
    },
    byInsurer: [...insurers.values()].sort((a, b) => b.premiumsMinor - a.premiumsMinor),
    computedAt: now.toISOString(),
    synthetic: true,
    noMoneyMoves: true,
  };
}
