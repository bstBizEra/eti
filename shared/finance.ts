// Finance screens (ADR-044, migration 038). Types and constants only, so the lazy finance
// chunks add almost no runtime. EVERYTHING HERE IS SYNTHETIC: the settlement file comes from
// the demonstration payment simulator, statements are demonstration statements, and the
// "settled" and "paid" states are simulator states. No bank, payment provider, insurer or
// agency account is ever called and no money moves.

/** Feature flag for every finance screen and route (default off, ADR-021). */
export const financeFlag = 'finance.console';

/** Operations roles that read the finance screens. */
export const financeReaders = ['finance', 'admin'] as const;
/** Operations roles that import files, draft statements, void drafts and mark them settled. */
export const financeWriters = ['finance'] as const;
/** Operations roles that may approve a draft (never the person who drafted it). */
export const financeApprovers = ['finance', 'admin'] as const;

/**
 * Strict synthetic settlement file schema: this exact header, then one row per capture.
 * `provider_reference` is the simulator's reference (`DEMO-XXXXXXXX-NN`; a desk payment
 * without attempts is `DEMO-<first 8 hex of the payment id>-00`).
 */
export const settlementHeader = ['provider_reference', 'amount_minor', 'currency', 'paid_at'];
export const settlementMaxRows = 2000;
export const settlementMaxBytes = 200_000;

export const matchOutcomes = ['matched', 'unmatched', 'amount_mismatch', 'duplicate'] as const;
export type MatchOutcome = (typeof matchOutcomes)[number];

export type SettlementLine = {
  lineNo: number;
  providerReference: string;
  amountMinor: number;
  currency: string;
  paidAt: string;
  outcome: MatchOutcome;
  caseReference: string | null;
  recordedAmountMinor: number | null;
  recordedCurrency: string | null;
};
export type SettlementImport = {
  id: string;
  reference: string;
  source: 'upload' | 'paste';
  fileName: string | null;
  lineCount: number;
  counts: Record<MatchOutcome, number>;
  importedByName: string;
  createdAt: string;
  synthetic: true;
};
export type SettlementImportDetail = SettlementImport & { lines: SettlementLine[] };
export type SettlementImportList = { items: SettlementImport[]; synthetic: true };

export const exceptionResolutions = ['refund_pending_provider', 'not_a_duplicate'] as const;
export type ExceptionResolution = (typeof exceptionResolutions)[number];
/**
 * A duplicate capture found by reconciliation. It is recorded here rather than as an
 * ADR-040 refund request: that track needs an insurer decision on premium and allows one
 * open request per case, which a duplicate provider capture is not (ADR-044).
 */
export type FinanceException = {
  id: string;
  reference: string;
  kind: 'duplicate_payment';
  importReference: string;
  providerReference: string;
  caseReference: string | null;
  amountMinor: number;
  currency: string;
  status: 'open' | 'resolved';
  resolution: ExceptionResolution | null;
  resolvedByName: string | null;
  createdAt: string;
  resolvedAt: string | null;
};
export type FinanceExceptionList = { items: FinanceException[]; synthetic: true };

export const noticeResolutions = [
  'refund_pending_provider',
  'no_money_received',
  'nothing_owed',
] as const;
export type NoticeResolution = (typeof noticeResolutions)[number];
/**
 * A gateway payment notice that did not settle a payment (ADR-107). `stuck` = still open after
 * ten minutes, so it can be checked again; otherwise `reason` says why it needs a person.
 * Closing it records a result only: it never marks the trip paid.
 */
export type PaymentNotice = {
  id: string;
  receivedAt: string;
  reference: string;
  billId: string;
  paidStatus: string;
  amountMinor: number;
  currency: string;
  payingBank: string | null;
  paymentAt: string | null;
  deliveries: number;
  stuck: boolean;
  reason: string | null;
  caseReference: string | null;
  expectedMinor: number | null;
  expectedCurrency: string | null;
  tripPaid: boolean;
  resolution: NoticeResolution | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
};
export type PaymentNoticeList = { items: PaymentNotice[]; open: number; synthetic: true };

/** `replacement_refund`: credit beyond a changed trip's new premium, refunded at once (ADR-103). */
export type LedgerTrack = 'refund' | 'claim_payout' | 'replacement_refund';
/** One row of the read-only ledger across the ADR-040 refund and ADR-041 payout tracks. */
export type LedgerItem = {
  track: LedgerTrack;
  reference: string;
  caseReference: string;
  insurerId: string;
  /** Insurer-approved amount; null while the decision is pending. */
  amountMinor: number | null;
  currency: string;
  requestStatus: string;
  decisionStatus: string;
  moneyStatus: string;
  submittedAt: string | null;
  decidedAt: string | null;
  moneyAt: string | null;
};
export type Ledger = { items: LedgerItem[]; synthetic: true; noMoneyMoves: true };

export const statementKinds = ['insurer_settlement', 'agency_commission'] as const;
export type StatementKind = (typeof statementKinds)[number];
export const statementStatuses = [
  'draft',
  'approved_by_finance',
  'marked_settled_synthetic',
  'marked_paid_synthetic',
  'void',
] as const;
export type StatementStatus = (typeof statementStatuses)[number];
/** Longest statement period in days (inclusive dates). */
export const statementMaxDays = 92;

export type StatementLine = {
  kind: 'premium' | 'refund';
  sourceReference: string;
  caseReference: string;
  occurredAt: string;
  amountMinor: number;
  currency: string;
};
export type Statement = {
  id: string;
  reference: string;
  kind: StatementKind;
  partyTenantId: string;
  partyName: string;
  insurerId: string | null;
  periodStart: string;
  periodEnd: string;
  currency: string;
  premiumsMinor: number;
  refundsMinor: number;
  /** Agency statements: the placeholder rate (basis points) snapshotted at drafting. */
  rateBps: number | null;
  rateSource: 'placeholder_constant' | null;
  /** Insurer: premiums - refunds. Agency: floor((premiums - refunds) x rate). */
  netMinor: number;
  lineCount: number;
  status: StatementStatus;
  createdByName: string;
  approvedByName: string | null;
  settledByName: string | null;
  settlementReference: string | null;
  createdAt: string;
  approvedAt: string | null;
  settledAt: string | null;
  /** True when this actor may approve it (four-eyes: a different finance/admin member). */
  canApprove: boolean;
  synthetic: true;
};
export type StatementDetail = Statement & { lines: StatementLine[] };
export type StatementList = { items: Statement[]; synthetic: true; noMoneyMoves: true };

/** Parties a statement can be drafted for. */
export type FinanceParties = {
  insurers: { id: string; name: string }[];
  agencies: { id: string; name: string }[];
  commissionRateBps: number;
};

/** Net for a statement, the same formula as the CHECK in migration 038. */
export const statementNet = (
  kind: StatementKind,
  premiumsMinor: number,
  refundsMinor: number,
  rateBps: number | null,
) =>
  kind === 'insurer_settlement'
    ? premiumsMinor - refundsMinor
    : Math.floor(((premiumsMinor - refundsMinor) * (rateBps ?? 0)) / 10000);

/** One insurer's line in the money overview (audit G7). Amounts in minor units of LAK. */
export type MoneyOverviewInsurer = {
  insurerId: string;
  name: string;
  premiumCount: number;
  premiumsMinor: number;
  refundsMinor: number;
  claimsPaidMinor: number;
};
/**
 * Finance and admin landing view (audit G7): money in and out over a Vientiane date period,
 * plus what is still waiting, from the synthetic payment, refund and claim tracks. Read-only;
 * no traveller data. `netMinor` = premiums − refunds − replacement refunds − claims paid.
 */
export type MoneyOverview = {
  periodStart: string;
  periodEnd: string;
  currency: 'LAK';
  premiums: { count: number; amountMinor: number; groupMinor: number; individualMinor: number };
  refundsPaid: { count: number; amountMinor: number };
  replacementRefunds: { count: number; amountMinor: number };
  claimsPaid: { count: number; amountMinor: number };
  netMinor: number;
  waiting: {
    refundDecisions: number;
    refundsToPay: { count: number; amountMinor: number };
    claimsToPay: { count: number; amountMinor: number };
    openExceptions: number;
    /** Gateway payment notices that need a person (ADR-107). */
    paymentNotices: number;
  };
  byInsurer: MoneyOverviewInsurer[];
  computedAt: string;
  synthetic: true;
  noMoneyMoves: true;
};
/** Longest money overview period in days (inclusive dates). */
export const overviewMaxDays = 366;
