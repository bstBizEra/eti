// Header bell and inbox for every shell: staff, traveller, hospital and border (ADR-095,
// 13 December retest finding NT2). The staff shell imports it statically, so it ships in the
// entry bundle and the phone shells get it without an extra request before first paint. Same API and panel as the staff bell (ADR-022), shown only
// while `ui.notifications` is on for the actor (ADR-021). The panel loads on first open, so it
// stays out of each shell's entry bundle. Informational only, like every notification.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import type { NotificationPage } from '../shared/contracts';
import { api, type Me } from './lib';
import { t } from './i18n';
import { isEnabled } from './flags';

const NotificationsPanel = lazy(() =>
  import('./Notifications').then((m) => ({ default: m.NotificationsPanel })),
);

/** How often an open shell refreshes the unread count (the list loads only when opened). */
export const inboxPollMs = 60_000;

export function InboxBell({
  me,
  className = 'icon-button',
  caseLinks = true,
  refreshKey = 0,
}: {
  me: Pick<Me, 'csrf' | 'tenantId' | 'userId' | 'flags' | 'unreadNotifications'>;
  className?: string;
  caseLinks?: boolean;
  /** Bump after an action that may have created a notification: refreshes the count, not the list. */
  refreshKey?: number;
}) {
  const on = isEnabled(me as Me, 'ui.notifications');
  const [unread, setUnread] = useState(me.unreadNotifications ?? 0),
    [open, setOpen] = useState(false);
  const bellRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setUnread(me.unreadNotifications ?? 0);
    setOpen(false);
  }, [me.userId, me.tenantId, me.unreadNotifications]);
  useEffect(() => {
    if (!on) return;
    const abort = new AbortController();
    const refresh = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      api<NotificationPage>('/notifications?limit=1', me, 'GET', undefined, abort.signal)
        .then((page) => setUnread(page.unread))
        .catch(() => {});
    };
    const timer = setInterval(refresh, inboxPollMs);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      abort.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [on, me]);
  useEffect(() => {
    if (!on || refreshKey === 0) return;
    const abort = new AbortController();
    api<NotificationPage>('/notifications?limit=1', me, 'GET', undefined, abort.signal)
      .then((page) => setUnread(page.unread))
      .catch(() => {});
    return () => abort.abort();
  }, [on, me, refreshKey]);
  if (!on) return null;
  const label = unread
    ? t('Notifications, {count} unread').replace('{count}', unread > 99 ? '99+' : String(unread))
    : t('Notifications');
  return (
    <>
      <button
        ref={bellRef}
        type="button"
        className={`${className} bell-button`}
        aria-haspopup="dialog"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        <Bell size={18} aria-hidden="true" />
        {unread > 0 && (
          <span className="bell-count" aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <Suspense fallback={null}>
          <NotificationsPanel
            me={me}
            onUnread={setUnread}
            caseLinks={caseLinks}
            onClose={() => {
              setOpen(false);
              requestAnimationFrame(() => bellRef.current?.focus());
            }}
          />
        </Suspense>
      )}
    </>
  );
}
