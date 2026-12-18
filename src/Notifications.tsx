// In-app notification inbox (ADR-022). Loaded only when the bell is opened, so it stays
// out of the entry bundle. Notifications are informational: they never approve a trip,
// take a payment or confirm insurance cover, and the panel says so.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { NotificationItem, NotificationPage } from '../shared/contracts';
import { BottomSheet } from './ui/kit';
import { api, type Me } from './lib';
import { getLang, t } from './i18n';

export const notificationTitles: Record<NotificationItem['titleKey'], string> = {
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
  'notifications.ops.job.failed.rollup': 'The nightly government count failed · check the job logs',
  'notifications.ops.job.failed.delivery':
    'The message delivery worker failed · check the job logs',
  'notifications.ops.delivery.exhausted': 'Some messages could not be delivered after all retries',
};
/** English source text for a title key; unknown keys get a neutral fallback, never raw data. */
export const notificationTitle = (key: string) =>
  t(
    Object.hasOwn(notificationTitles, key)
      ? notificationTitles[key as NotificationItem['titleKey']]
      : 'Update',
  );

const when = (iso: string) =>
  new Date(iso).toLocaleString(getLang() === 'lo' ? 'lo-LA' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Vientiane',
  });

export function NotificationsPanel({
  me,
  onClose,
  onUnread,
  caseLinks = true,
}: {
  me: Pick<Me, 'csrf' | 'tenantId'>;
  onClose: () => void;
  onUnread: (count: number) => void;
  /** Shells without an application screen (hospital, border) list the rows without links. */
  caseLinks?: boolean;
}) {
  const [items, setItems] = useState<NotificationItem[]>([]),
    [nextCursor, setNextCursor] = useState<string | null>(null),
    [unread, setUnread] = useState(0),
    [state, setState] = useState<'loading' | 'ready' | 'error'>('loading'),
    [busy, setBusy] = useState(false),
    [actionFailed, setActionFailed] = useState(false);
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const report = useCallback(
    (count: number) => {
      setUnread(count);
      onUnread(count);
    },
    [onUnread],
  );
  const load = useCallback(
    async (cursor: string | null, signal?: AbortSignal) => {
      const query = new URLSearchParams({ limit: '20' });
      if (cursor) query.set('cursor', cursor);
      try {
        const page = await api<NotificationPage>(
          `/notifications?${query}`,
          me,
          'GET',
          undefined,
          signal,
        );
        setItems((prior) => (cursor ? [...prior, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
        report(page.unread);
        setState('ready');
      } catch {
        if (!signal?.aborted && !cursor) setState('error');
        if (!signal?.aborted && cursor) setActionFailed(true);
      }
    },
    [me, report],
  );
  useEffect(() => {
    const abort = new AbortController();
    void load(null, abort.signal);
    return () => abort.abort();
  }, [load]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setActionFailed(false);
    try {
      await fn();
    } catch {
      setActionFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const markOne = (id: string) =>
    run(async () => {
      const result = await api<{ readAt: string; unread: number }>(
        `/notifications/${id}/read`,
        me,
        'POST',
      );
      setItems((prior) => prior.map((n) => (n.id === id ? { ...n, readAt: result.readAt } : n)));
      report(result.unread);
      // The button disappears with the unread state; keep focus inside the list.
      listRef.current?.querySelector<HTMLElement>(`[data-item="${id}"]`)?.focus();
    });
  const markAll = () =>
    run(async () => {
      const result = await api<{ unread: number }>('/notifications/read-all', me, 'POST');
      const now = new Date().toISOString();
      setItems((prior) => prior.map((n) => (n.readAt ? n : { ...n, readAt: now })));
      report(result.unread);
    });
  return (
    <BottomSheet open title={t('Notifications')} onClose={onClose}>
      <p className="notification-note">
        {t(
          'Updates are for your information only. They do not approve a trip, take a payment or confirm insurance cover.',
        )}
      </p>
      {state === 'loading' && (
        <p className="notification-state" role="status">
          {t('Loading…')}
        </p>
      )}
      {state === 'error' && (
        <div className="notification-state" role="alert">
          <p>{t('Notifications could not be loaded.')}</p>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setState('loading');
              void load(null);
            }}
          >
            {t('Try again')}
          </button>
        </div>
      )}
      {state === 'ready' && !items.length && (
        <p className="notification-state" role="status">
          {t('No notifications yet.')}
        </p>
      )}
      {state === 'ready' && items.length > 0 && (
        <>
          <div className="notification-toolbar">
            <span role="status">
              {unread ? t('{count} unread').replace('{count}', String(unread)) : t('All caught up')}
            </span>
            <button
              type="button"
              className="button secondary"
              disabled={busy || unread === 0}
              onClick={() => void markAll()}
            >
              {t('Mark all as read')}
            </button>
          </div>
          {actionFailed && (
            <p className="notification-error" role="alert">
              {t('That did not work. Try again.')}
            </p>
          )}
          <ul className="notification-list" id={listId} ref={listRef}>
            {items.map((n) => {
              const titleId = `${listId}-${n.id}`;
              return (
                <li key={n.id} className={n.readAt ? undefined : 'unread'}>
                  <div className="notification-head" data-item={n.id} tabIndex={-1}>
                    <strong id={titleId}>{notificationTitle(n.titleKey)}</strong>
                    {!n.readAt && (
                      <span className="badge info">
                        <span />
                        {t('Unread')}
                      </span>
                    )}
                  </div>
                  <span className="notification-meta">
                    {n.params.reference && <>{n.params.reference} · </>}
                    <time dateTime={n.createdAt}>{when(n.createdAt)}</time>
                  </span>
                  <div className="notification-actions">
                    {caseLinks && n.caseId && (
                      <a
                        className="text-link"
                        href={'#case/' + n.caseId}
                        aria-describedby={titleId}
                        onClick={(event) => {
                          event.preventDefault();
                          onClose();
                          location.hash = 'case/' + n.caseId;
                        }}
                      >
                        {t('Open application')}
                      </a>
                    )}
                    {!n.readAt && (
                      <button
                        type="button"
                        className="text-link"
                        aria-describedby={titleId}
                        disabled={busy}
                        onClick={() => void markOne(n.id)}
                      >
                        {t('Mark as read')}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {nextCursor && (
            <button
              type="button"
              className="button secondary full"
              disabled={busy}
              onClick={() => void run(() => load(nextCursor))}
            >
              {t('Show older notifications')}
            </button>
          )}
        </>
      )}
    </BottomSheet>
  );
}
