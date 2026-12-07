// Shared pieces of the guarantee-of-payment screens (ADR-042): labels, the synthetic notice
// and the SLA timer. Imported only by lazy GOP chunks (hospital, insurer, traveller).
import { useEffect, useState } from 'react';
import { Clock, ShieldAlert } from 'lucide-react';
import { t } from '../i18n';
import type {
  GopCategory,
  GopDecisionStatus,
  GopDocumentKind,
  GopEventKind,
  GopInvoiceStatus,
  GopRequest,
  GopRequestStatus,
  GopReviewTier,
  GopSla,
  GopUrgency,
} from '../../shared/gop';
import './gop.css';
import { formatLak } from '../../shared/money';

export const categoryLabels: Record<GopCategory, string> = {
  accident_injury: 'Accident or injury',
  acute_illness: 'Acute illness',
  infection: 'Infection',
  surgical_procedure: 'Surgical procedure',
  observation: 'Observation',
  other: 'Other',
};
export const urgencyLabels: Record<GopUrgency, string> = {
  emergency: 'Emergency admission',
  planned: 'Planned admission',
};
export const documentLabels: Record<GopDocumentKind, string> = {
  admission_note: 'Admission note',
  cost_estimate: 'Cost estimate',
  medical_report: 'Medical report',
  invoice: 'Invoice',
  other: 'Other document',
};
export const requestLabels: Record<GopRequestStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  info_requested: 'Information requested',
  resubmitted: 'Resubmitted',
  closed: 'Closed',
  withdrawn: 'Withdrawn',
};
export const decisionLabels: Record<GopDecisionStatus, string> = {
  pending: 'Awaiting insurer decision',
  approved: 'Approved (demo)',
  partially_approved: 'Partly approved (demo)',
  declined: 'Declined (demo)',
};
export const invoiceLabels: Record<GopInvoiceStatus, string> = {
  none: 'No invoice yet',
  invoice_uploaded: 'Invoice sent',
  reconciled_synthetic: 'Reconciled (synthetic)',
};
export const tierLabels: Record<GopReviewTier, string> = {
  standard: 'Standard queue',
  review: 'Full review',
  senior: 'Senior review',
};
export const eventLabels: Record<GopEventKind, string> = {
  created: 'Request created',
  submitted: 'Submitted to the insurer',
  info_requested: 'Insurer asked for information',
  resubmitted: 'Hospital replied',
  approved: 'Approved (demo)',
  partially_approved: 'Partly approved (demo)',
  declined: 'Declined (demo)',
  withdrawn: 'Withdrawn',
  invoice_uploaded: 'Invoice sent',
  reconciled: 'Reconciled (synthetic)',
  closed: 'Closed',
  message: 'Message',
};

export const decisionTone = (status: GopDecisionStatus) =>
  status === 'declined' ? 'danger' : status === 'pending' ? 'pending' : 'demo';

/**
 * A GOP amount from minor units in its own currency: kip for every GOP since ADR-071
 * ("LAK 15,000,000"), USD with cents on older ones.
 */
export const gopAmount = (minor: number, currency: string) =>
  currency === 'LAK'
    ? formatLak(minor)
    : new Intl.NumberFormat('en', { style: 'currency', currency }).format(minor / 100);
/** An amount as the form field shows it: whole kip, or two decimals for other currencies. */
export const amountText = (minor: number, currency: string) =>
  currency === 'LAK' ? String(Math.round(minor / 100)) : (minor / 100).toFixed(2);
/** The field label suffix and example for a currency. */
export const amountHint = (currency: string) =>
  currency === 'LAK' ? 'For example 15000000 or 15,000,000.' : 'For example 1200 or 1200.50.';

export const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Vientiane',
  });

/** The notice on every GOP screen. */
export function GopNotice() {
  return (
    <div className="gop-notice" role="note">
      <ShieldAlert size={22} aria-hidden="true" />
      <div>
        <strong>{t('Synthetic: not a real guarantee or payment')}</strong>
        <span>
          {t(
            'A guarantee here is a demonstration record. No money moves and no hospital bill is promised.',
          )}
        </span>
      </div>
    </div>
  );
}

const minute = 60_000;
function span(ms: number) {
  const total = Math.max(0, Math.floor(ms / minute));
  const hours = Math.floor(total / 60),
    mins = total % 60;
  return hours ? `${hours} h ${String(mins).padStart(2, '0')} min` : `${mins} min`;
}

/** Ticking clock on the server's time (offset = server - local). */
export function useServerClock(offset: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now + offset;
}

/** The decision timer both sides see: time left, overdue, paused or stopped. */
export function SlaTimer({ gop, now }: { gop: Pick<GopRequest, 'sla'>; now: number }) {
  const sla: GopSla = gop.sla;
  const due = sla.dueAt ? Date.parse(sla.dueAt) : null;
  let state = sla.state;
  if (state === 'running' && due !== null && due < now) state = 'overdue';
  const text =
    state === 'overdue' && due !== null
      ? t('Overdue by {time}').replace('{time}', span(now - due))
      : state === 'running' && due !== null
        ? t('{time} left to decide').replace('{time}', span(due - now))
        : state === 'waiting_hospital'
          ? t('Paused: waiting for the hospital')
          : state === 'decided'
            ? t('Decided')
            : state === 'not_submitted'
              ? t('Not submitted')
              : t('Stopped');
  const source =
    sla.hours !== null
      ? sla.ruleSource === 'approved'
        ? t('{hours} h target · rule version {version}')
            .replace('{hours}', String(sla.hours))
            .replace('{version}', String(sla.ruleVersion))
        : t('{hours} h target · synthetic default rule').replace('{hours}', String(sla.hours))
      : null;
  return (
    <span className={`gop-sla ${state}`}>
      <Clock size={14} aria-hidden="true" />
      <span>
        <strong>{text}</strong>
        {source && <small>{source}</small>}
      </span>
    </span>
  );
}
