// Labels shared by the support screens (ADR-045). Plain functions over t(), no React.
import { t } from '../i18n';
import type {
  TicketCategory,
  TicketKind,
  TicketLinkKind,
  TicketStatus,
} from '../../shared/support';

export const categoryLabel = (c: TicketCategory) =>
  t(
    {
      payment: 'Payment',
      refund: 'Refund',
      claim: 'Claim',
      guarantee_of_payment: 'Guarantee of payment',
      policy: 'Policy',
      technical: 'Technical problem',
      complaint: 'Complaint',
      other: 'Other',
    }[c],
  );
export const statusLabel = (s: TicketStatus) =>
  t(
    {
      new: 'New',
      open: 'Open',
      waiting_on_requester: 'Waiting for your reply',
      resolved: 'Resolved',
      closed: 'Closed',
    }[s],
  );
/** The desk's wording for the same status: the requester is someone else there. */
export const deskStatusLabel = (s: TicketStatus) =>
  s === 'waiting_on_requester' ? t('Waiting on requester') : statusLabel(s);
export const statusTone = (s: TicketStatus) =>
  ({
    new: 'danger',
    open: 'info',
    waiting_on_requester: 'pending',
    resolved: 'success',
    closed: 'neutral',
  })[s];
export const kindLabel = (k: TicketKind) =>
  t(
    {
      support: 'Question',
      complaint: 'Complaint',
      decision_dispute: 'Dispute about an insurer decision',
      refund_review: 'Refund review request',
    }[k],
  );
export const linkKindLabel = (k: TicketLinkKind) =>
  t({ case: 'Trip', refund: 'Refund', claim: 'Claim', gop: 'Guarantee of payment' }[k]);

export const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Vientiane',
  });

/** "45 min", "3 h 5 min", "2 d 4 h" for a duration in milliseconds (absolute value). */
export function duration(ms: number) {
  const minutes = Math.floor(Math.abs(ms) / 60_000);
  if (minutes < 60) return t('{n} min').replace('{n}', String(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return t('{h} h {m} min')
      .replace('{h}', String(hours))
      .replace('{m}', String(minutes % 60));
  return t('{d} d {h} h')
    .replace('{d}', String(Math.floor(hours / 24)))
    .replace('{h}', String(hours % 24));
}
