// Finance screens (ADR-044): labels and pieces shared by the admin finance screens and the
// agency's read-only statements. Each screen is its own lazy chunk; nothing here is in the
// entry chunk. Every figure is synthetic: no real money moves.
import type { MatchOutcome, StatementLine, StatementStatus } from '../../shared/finance';
import { money } from '../lib';
import { t } from '../i18n';
import './finance.css';

/** The visible notice every finance screen carries. */
export function FinanceNotice({ detail }: { detail?: string }) {
  return (
    <p className="notice finance-notice" role="note">
      <strong>{t('Synthetic: no real money moves')}</strong>
      <span>
        {detail ??
          t(
            'Statements, settlement files and payout states here are demonstrations. No bank, payment provider, insurer or agency account is called.',
          )}
      </span>
    </p>
  );
}

const statusText: Record<StatementStatus, string> = {
  draft: 'Draft',
  approved_by_finance: 'Approved by finance',
  marked_settled_synthetic: 'Marked settled (simulator)',
  marked_paid_synthetic: 'Marked paid (simulator)',
  void: 'Void',
};
const statusTone: Record<StatementStatus, string> = {
  draft: 'pending',
  approved_by_finance: 'demo',
  marked_settled_synthetic: 'demo',
  marked_paid_synthetic: 'demo',
  void: 'neutral',
};
export function StatementStatusBadge({ status }: { status: StatementStatus }) {
  return (
    <span className={`badge ${statusTone[status]}`}>
      <span />
      {t(statusText[status])}
    </span>
  );
}

const outcomeText: Record<MatchOutcome, string> = {
  matched: 'Matched',
  unmatched: 'Unmatched',
  amount_mismatch: 'Amount mismatch',
  duplicate: 'Duplicate',
};
const outcomeTone: Record<MatchOutcome, string> = {
  matched: 'demo',
  unmatched: 'pending',
  amount_mismatch: 'danger',
  duplicate: 'danger',
};
export const outcomeLabel = (o: MatchOutcome) => t(outcomeText[o]);
export function OutcomeBadge({ outcome }: { outcome: MatchOutcome }) {
  return (
    <span className={`badge ${outcomeTone[outcome]}`}>
      <span />
      {outcomeLabel(outcome)}
    </span>
  );
}

export const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Vientiane',
      })
    : '—';

/** Statement lines: premiums collected and refunds, each with its source reference. */
export function StatementLines({
  lines,
  label,
  compact = false,
}: {
  lines: StatementLine[];
  label: string;
  /** A stacked list for narrow cards (the agency side panel on a phone). */
  compact?: boolean;
}) {
  if (!lines.length) return <p className="muted">{t('No lines in this period.')}</p>;
  const kind = (l: StatementLine) =>
    l.kind === 'premium' ? t('Premium collected') : t('Refund (simulator)');
  if (compact)
    return (
      <ul className="finance-lines" aria-label={label}>
        {lines.map((l) => (
          <li key={l.kind + l.sourceReference}>
            <strong>
              {kind(l)}: {l.kind === 'refund' ? '−' : ''}
              {money(l.amountMinor, l.currency)}
            </strong>
            <span>
              {l.caseReference} · {l.sourceReference}
            </span>
            <span className="muted">{when(l.occurredAt)}</span>
          </li>
        ))}
      </ul>
    );
  return (
    <div className="table-scroll" role="region" aria-label={label} tabIndex={0}>
      <table className="finance-table">
        <thead>
          <tr>
            <th scope="col">{t('Line')}</th>
            <th scope="col">{t('Reference')}</th>
            <th scope="col">{t('Case')}</th>
            <th scope="col">{t('Date')}</th>
            <th scope="col" className="finance-amount">
              {t('Amount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.kind + l.sourceReference}>
              <td>{kind(l)}</td>
              <td>{l.sourceReference}</td>
              <td>{l.caseReference}</td>
              <td>{when(l.occurredAt)}</td>
              <td className="finance-amount">
                {l.kind === 'refund' ? '−' : ''}
                {money(l.amountMinor, l.currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
