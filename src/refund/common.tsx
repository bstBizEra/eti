// Refund and cancel (ADR-040): labels and pieces shared by the traveller, agency, insurer and
// operations screens. Each screen is its own lazy chunk; nothing here is in the entry chunk.
import type {
  ProofKind,
  RefundDecisionStatus,
  RefundItem,
  RefundMoneyStatus,
  RefundReasonCode,
  RefundRequestStatus,
} from '../../shared/refunds';
import { money } from '../lib';
import { t } from '../i18n';
import { KIND_TONE } from '../status';
import './refund.css';

export const reasonLabel = (reason: RefundReasonCode) =>
  t(
    {
      traveller_cancel: 'I am cancelling the trip',
      illness_or_injury: 'Illness or injury',
      visa_or_entry_refused: 'Visa or entry refused',
      permit_rejected: 'Tour permit rejected',
      other: 'Another reason',
    }[reason],
  );
export const proofLabel = (kind: ProofKind) =>
  t(
    {
      rejection_letter: 'Rejection letter',
      medical_certificate: 'Medical certificate',
      booking_change: 'Booking change or cancellation',
      other: 'Other document',
    }[kind],
  );
const requestLabel: Record<RefundRequestStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  withdrawn: 'Withdrawn',
  closed: 'Closed',
};
const decisionLabel: Record<RefundDecisionStatus, string> = {
  pending: 'Awaiting insurer',
  approved: 'Approved (demo)',
  partially_approved: 'Partly approved (demo)',
  declined: 'Declined (demo)',
};
const moneyLabel: Record<RefundMoneyStatus, string> = {
  not_started: 'Not started',
  refund_queued_synthetic: 'Queued (simulator)',
  refunded_synthetic: 'Refunded (simulator)',
  failed_synthetic: 'Failed (simulator)',
};
// Chip colour by state, as src/status.ts. Withdrawn is the requester's own choice, not a
// refusal, so it is idle rather than blocked.
const tone = (value: string) =>
  ['approved', 'refunded_synthetic', 'partially_approved'].includes(value)
    ? KIND_TONE.demo
    : ['declined', 'failed_synthetic'].includes(value)
      ? KIND_TONE.blocked
      : ['submitted', 'pending', 'refund_queued_synthetic'].includes(value)
        ? KIND_TONE.waiting
        : KIND_TONE.idle;

/** The visible notice every refund screen carries. */
export function SyntheticNotice() {
  return (
    <p className="notice refund-synthetic" role="note">
      <strong>{t('Synthetic, no real payment or cover')}</strong>
      <span>
        {t(
          'Estimates use placeholder rules, not signed terms. Insurer decisions and refunds here are demonstrations: no money moves and no cover changes.',
        )}
      </span>
    </p>
  );
}

/** The three separate tracks, side by side and never merged into one status. */
export function StatusChips({ item }: { item: RefundItem }) {
  const chips: [string, string, string][] = [
    [t('Request'), item.request, t(requestLabel[item.request])],
    [t('Insurer decision'), item.decision, t(decisionLabel[item.decision])],
    [t('Money'), item.money, t(moneyLabel[item.money])],
  ];
  return (
    <ul className="refund-chips" aria-label={t('Refund status')}>
      {chips.map(([name, value, shown]) => (
        <li key={name}>
          <span className="refund-chip-name">{name}</span>
          <span className={`badge ${tone(value)}`}>
            <span />
            {shown}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One line on where the estimate came from: an approved rule version or the default. */
export function RuleLine({
  source,
  version,
}: {
  source: 'approved' | 'synthetic_default';
  version: number | null;
}) {
  return (
    <span className="refund-rule">
      {source === 'approved'
        ? t('Refund table version {n} (placeholder values, not signed terms)').replace(
            '{n}',
            String(version),
          )
        : t('Synthetic default refund table (no approved version)')}
    </span>
  );
}

export function EstimateSummary({ item }: { item: RefundItem }) {
  const e = item.estimate;
  const why =
    e.rule === 'permit_rejected'
      ? t('Permit rejection: {percent} % of the premium')
      : e.rule === 'after_start'
        ? t('On or after the start date: {percent} % of the premium')
        : t('{days} days before travel: {percent} % of the premium').replace(
            '{days}',
            String(e.daysBefore),
          );
  return (
    <dl className="refund-estimate">
      <div>
        <dt>{t('Estimated refund')}</dt>
        <dd className="refund-amount">{money(item.estimateMinor, item.currency)}</dd>
      </div>
      <div>
        <dt>{t('How it is worked out')}</dt>
        <dd>{why.replace('{percent}', String(e.percent))}</dd>
      </div>
      <div>
        <dt>{t('Premium share')}</dt>
        <dd>
          {money(item.basisMinor, item.currency)}{' '}
          {item.scope === 'people' &&
            t('({selected} of {total} people)')
              .replace('{selected}', String(item.selectedCount))
              .replace('{total}', String(item.travellerCount))}
        </dd>
      </div>
      <div>
        <dt>{t('Rule used')}</dt>
        <dd>
          <RuleLine source={item.ruleSource} version={item.ruleVersion} />
        </dd>
      </div>
      {item.approvedMinor !== null && (
        <div>
          <dt>{t('Approved amount (demo)')}</dt>
          <dd>{money(item.approvedMinor, item.currency)}</dd>
        </div>
      )}
      {item.decisionReason && (
        <div>
          <dt>{t('Insurer reason')}</dt>
          <dd>{item.decisionReason}</dd>
        </div>
      )}
    </dl>
  );
}
