// In-app notifications in the traveller app (ADR-022, ADR-096): the same inbox the web shows,
// from GET /api/v1/notifications. Notifications are informational only: they never approve a
// trip, take a payment or confirm cover. Pure helpers here; the screen is app/inbox.tsx.
import { request } from './api';

export type InboxItem = {
  id: string;
  titleKey: string;
  reference: string | null;
  createdAt: string;
  read: boolean;
};
export type InboxPage = { items: InboxItem[]; nextCursor: string | null; unread: number };

/**
 * English source text per title key, as the web inbox (src/Notifications.tsx) shows it; the
 * English text is also the Lao dictionary key. tests/notifications.test.ts checks that every
 * web title is here with the same text. Kinds the server adds later get a neutral fallback.
 */
export const NOTIFICATION_TITLES: Record<string, string> = {
  'notifications.application.submitted': 'Application submitted',
  'notifications.quote.offered': 'Demonstration quote ready',
  'notifications.insurer.prereview.queued': 'Sent for demonstration insurer pre-review',
  'notifications.hospital.notice.recorded': 'Hospital visit notice recorded (demonstration)',
  'notifications.teletour.returned': 'TeleTour version returned for correction (demo)',
  'notifications.teletour.rejected': 'TeleTour version rejected (demo)',
  'notifications.teletour.approved': 'TeleTour demonstration contract recorded · not a permit',
  'notifications.insurer.prereview.assigned': 'New demonstration pre-review task',
  'notifications.claim.submitted': 'New claim to review (demonstration)',
  'notifications.claim.info.requested': 'The insurer needs more information on your claim',
  'notifications.claim.decided': 'Your claim has a decision (demonstration)',
  'notifications.claim.paid': 'Claim payout recorded (demonstration, no money moved)',
  'notifications.gop.submitted': 'New guarantee of payment request (demonstration)',
  'notifications.gop.info.requested': 'The insurer asked for more information on a guarantee',
  'notifications.gop.decided': 'Guarantee of payment decided (demonstration)',
  'notifications.refund.submitted': 'New refund request to decide (demonstration)',
  'notifications.refund.decided': 'Your refund request has a decision (demonstration)',
  'notifications.refund.paid': 'Refund recorded (demonstration, no money moved)',
  'notifications.payment.succeeded': 'Payment received (demonstration, no money moved)',
  'notifications.payment.failed': 'Payment declined · no money moved. You can try again',
  'notifications.support.replied': 'Support replied to your ticket',
  'notifications.support.status': 'Your support ticket status changed',
  'notifications.sos.acknowledged': 'Your SOS was received by the help desk',
  'notifications.sos.resolved': 'Your SOS case was closed',
  'notifications.policy.issued': 'Demonstration ePolicy issued · not real cover',
  'notifications.bind.accepted': 'The insurer accepted this trip (demonstration)',
  'notifications.bind.declined': 'The insurer declined this trip (demonstration)',
  'notifications.approval.setting.pending': 'A settings change is waiting for your approval',
  'notifications.approval.admin.pending': 'An admin role request is waiting for your approval',
  'notifications.setting.contacts.published': 'Another admin published new public contacts',
};

/** English source text for a title key; an unknown key never shows raw server data. */
export const notificationTitle = (key: string) =>
  Object.hasOwn(NOTIFICATION_TITLES, key) ? NOTIFICATION_TITLES[key] : 'Update';

const referencePattern = /^[A-Z]{2,3}-[A-Z0-9-]{1,40}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Keeps only well-formed rows; anything unexpected is dropped, not shown. */
export function toInboxPage(body: unknown): InboxPage {
  const raw = (body ?? {}) as { items?: unknown; nextCursor?: unknown; unread?: unknown };
  const items: InboxItem[] = [];
  for (const row of Array.isArray(raw.items) ? raw.items : []) {
    if (!row || typeof row !== 'object') continue;
    const r = row as {
      id?: unknown;
      titleKey?: unknown;
      params?: { reference?: unknown } | null;
      createdAt?: unknown;
      readAt?: unknown;
    };
    if (typeof r.id !== 'string' || !uuid.test(r.id)) continue;
    if (typeof r.titleKey !== 'string' || typeof r.createdAt !== 'string') continue;
    if (!Number.isFinite(Date.parse(r.createdAt))) continue;
    const reference = r.params?.reference;
    items.push({
      id: r.id,
      titleKey: r.titleKey,
      reference:
        typeof reference === 'string' && referencePattern.test(reference) ? reference : null,
      createdAt: r.createdAt,
      read: typeof r.readAt === 'string',
    });
  }
  const unread =
    Number.isInteger(raw.unread) && (raw.unread as number) >= 0 ? (raw.unread as number) : 0;
  return {
    items,
    nextCursor: typeof raw.nextCursor === 'string' ? raw.nextCursor : null,
    unread,
  };
}

export async function listInbox(cursor?: string, init?: { signal?: AbortSignal }) {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return toInboxPage(await request<unknown>(`/notifications${query}`, { signal: init?.signal }));
}
export const markInboxRead = (id: string) =>
  request<unknown>(`/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', body: {} });
export const markInboxAllRead = () =>
  request<unknown>('/notifications/read-all', { method: 'POST', body: {} });
