import { t } from './i18n';

// One status dictionary for every portal (UX test finding 9). A status code has one English
// word (Lao in i18n.lo.ts) and one kind, and the kind decides the chip colour:
//   waiting  amber   someone else acts next (a ministry, the insurer, the payment)
//   action   blue    the person looking at the screen acts next
//   done     green   finished by a real authority (no synthetic status is ever "done")
//   demo     grey, outlined   finished in the demonstration only: no coverage or approval
//   blocked  red     declined, failed, rejected or cannot be confirmed
//   idle     grey    not started, not applicable or not issued
// Finished demonstration outcomes are never green: they create no coverage or approval.
export type StatusKind = 'waiting' | 'action' | 'done' | 'demo' | 'blocked' | 'idle';

type Entry = readonly [word: string, kind: StatusKind];

const STATUS: Record<string, Entry> = {
  // Case and TeleTour review
  DRAFT: ['Draft', 'idle'],
  TOURISM_REVIEW: ['Tourism review', 'waiting'],
  SECURITY_REVIEW: ['Security review', 'waiting'],
  CORRECTION_REQUIRED: ['Needs correction', 'action'],
  RETURNED: ['Correction requested', 'action'],
  READY_FOR_QUOTE: ['Ready for a quote', 'action'],
  DEMO_APPROVED: ['Demo approved', 'demo'],
  REJECTED: ['Rejected', 'blocked'],
  NOT_SUBMITTED: ['Not submitted', 'idle'],
  NOT_APPLICABLE: ['Not applicable', 'idle'],
  // Quote and payment
  AWAITING_DECISION: ['Awaiting your decision', 'action'],
  QUOTE_ACCEPTED: ['Quote accepted', 'action'],
  PENDING: ['Payment pending', 'waiting'],
  PAYMENT_PENDING: ['Payment pending', 'waiting'],
  SIMULATED_SUCCEEDED: ['Payment simulated', 'demo'],
  SIMULATED_FAILED: ['Payment failed (demo)', 'blocked'],
  PAYMENT_FAILED: ['Payment failed (demo)', 'blocked'],
  // Insurer and issuance
  NOT_STARTED: ['Not started', 'idle'],
  PRE_REVIEW_DEMO: ['Pre-review (demo)', 'waiting'],
  AWAITING_INSURER: ['Awaiting insurer', 'waiting'],
  PAID_AWAITING_INSURER: ['Paid · awaiting insurer', 'waiting'],
  ISSUANCE_PENDING: ['Insurance issuance pending', 'waiting'],
  ISSUANCE_BLOCKED_PERMIT: ['Insurance issuance blocked by TeleTour decision', 'blocked'],
  REFERRED_DEMO: ['Insurer needs information (demo)', 'action'],
  ACCEPTED_DEMO: ['Insurer accepted (demo)', 'demo'],
  DECLINED_DEMO: ['Insurer declined (demo)', 'blocked'],
  SIMULATED_CONFIRMED: ['Insurer confirmed (demo)', 'demo'],
  // Delegated issue (D1, 12 Dec 2026): issued before the insurer reviews it.
  DELEGATED_REVIEW_PENDING: ['Issued (demo) · insurer review pending', 'waiting'],
  DELEGATED_DECLINED: ['Cancelled · refund under review', 'blocked'],
  INSURER_CONFIRMED_DEMO: ['Insurer confirmed (demo)', 'demo'],
  DEMO_CONFIRMED: ['Insurer confirmed (demo)', 'demo'],
  SIMULATED_DECLINED: ['Insurer declined (demo)', 'blocked'],
  DEMO_DECLINED: ['Insurer declined (demo)', 'blocked'],
  SIMULATED_UNKNOWN: ['Insurer outcome unknown', 'action'],
  BIND_UNKNOWN: ['Insurer outcome unknown', 'action'],
  DEMO_COMPLETE: ['Demo complete', 'demo'],
  DEMO_RECORD_ONLY: ['Demonstration record only', 'demo'],
  NOT_ISSUED: ['Not issued', 'idle'],
  EPOLICY_NOT_ISSUED: ['Not issued', 'idle'],
  EPOLICY_ISSUED_DEMO: ['Issued (demo)', 'demo'],
  EPOLICY_CANCELLED_DEMO: ['Cancelled · refund under review', 'blocked'],
  NOT_RECORDED: ['Not recorded (older version)', 'idle'],
  // An approved refund cancelled the trip or this traveller (retest R1, 16 Dec 2026).
  CANCELLED: ['Cancelled (demo)', 'blocked'],
  CANNOT_CONFIRM: ['Cannot confirm', 'blocked'],
};

/** The chip class for each kind (styles.css `.badge.*`). */
export const KIND_TONE: Record<StatusKind, string> = {
  waiting: 'pending',
  action: 'info',
  done: 'success',
  demo: 'demo',
  blocked: 'danger',
  idle: 'neutral',
};

export const isKnownStatus = (code: string) => code in STATUS;

/** The kind of a status code; an unknown code is waiting, never done. */
export const statusKind = (code: string): StatusKind => STATUS[code]?.[1] ?? 'waiting';

/** The chip class for a status code. */
export const statusTone = (code: string) => KIND_TONE[statusKind(code)];

/** The shown word for a status code, in the current language. */
export const statusWord = (code: string) =>
  t(STATUS[code]?.[0] ?? code.replaceAll('_', ' ').toLowerCase());

/**
 * The one line hospital and public verify show for a delegated demo ePolicy (ADR-031/038
 * amendment, 7 Dec): "Valid, issued by <agency> on behalf of <insurer> (demo)". Names are
 * data, so the caller renders the result as text, never markup.
 */
export const issueLine = (issue: { by: string; onBehalfOf: string }, valid: boolean) =>
  t(
    valid
      ? 'Valid, issued by {by} on behalf of {insurer} (demo)'
      : 'Issued by {by} on behalf of {insurer} (demo)',
  )
    .replace('{by}', issue.by)
    .replace('{insurer}', issue.onBehalfOf);
