import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CalendarClock,
  CheckCircle2,
  CloudUpload,
  Flag,
  Globe2,
  ListChecks,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldQuestion,
  UsersRound,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  BorderAction,
  BorderArrival,
  BorderArrivals,
  BorderOtherDay,
  BorderIssueReason,
  BorderSyncResult,
} from '../../shared/border';
import { api, ApiError, date, type Me } from '../lib';
import { Brand } from '../components';
import { t } from '../i18n';
import {
  matchScan,
  mergeServerArrival,
  readBorderSnapshot,
  sanitizeList,
  saveBorderSnapshot,
  type BorderSnapshot,
  type QueuedAction,
  type SyncNotice,
} from './borderStore';
import { isNetworkFailure } from '../traveller/walletSnapshot';
import './border.css';

// Border officer phone app (ADR-037). Synthetic data only: nothing recorded here is an
// official entry or exit record, and a status shown here is not proof of coverage or permit.

const reasons: { id: BorderIssueReason; label: string }[] = [
  { id: 'qr_unreadable', label: 'QR cannot be read' },
  { id: 'not_on_list', label: 'Traveller not on the list' },
  { id: 'headcount_mismatch', label: 'Group headcount does not match' },
  { id: 'document_mismatch', label: 'Travel document does not match' },
  { id: 'status_concern', label: 'Insurance or permit status concern' },
  { id: 'other', label: 'Other' },
];

const statusText: Record<string, string> = {
  NOT_STARTED: 'Not started',
  PAYMENT_PENDING: 'Payment pending',
  PAYMENT_FAILED: 'Payment failed (demo)',
  ISSUANCE_PENDING: 'Insurance issuance pending',
  ISSUANCE_BLOCKED_PERMIT: 'Insurance issuance blocked by TeleTour decision',
  DEMO_CONFIRMED: 'Insurer confirmed (demo)',
  DEMO_DECLINED: 'Insurer declined (demo)',
  BIND_UNKNOWN: 'Insurer outcome unknown',
  CANNOT_CONFIRM: 'Cannot confirm',
  NOT_APPLICABLE: 'Not applicable',
  NOT_SUBMITTED: 'Not submitted',
  TOURISM_REVIEW: 'Tourism review',
  SECURITY_REVIEW: 'Security review',
  DEMO_APPROVED: 'Demo approved',
  RETURNED: 'Correction requested',
  REJECTED: 'Rejected',
};
const tone = (s: string) =>
  s === 'CANNOT_CONFIRM' || s.includes('FAILED') || s.includes('DECLINED') || s === 'REJECTED'
    ? 'danger'
    : s.startsWith('DEMO_')
      ? 'demo'
      : s === 'NOT_APPLICABLE'
        ? 'neutral'
        : 'pending';
function Status({ value }: { value: string }) {
  return (
    <span className={`badge ${tone(value)}`}>
      <span />
      {t(statusText[value] ?? 'Cannot confirm')}
    </span>
  );
}

const conflictText: Record<string, string> = {
  ALREADY_CONFIRMED: 'Already recorded by another officer or checkpoint. Not recorded again.',
  CASE_CHANGED: 'The trip changed after your list was downloaded. Not recorded. Check again.',
  CASE_REVOKED: 'The trip was withdrawn after your list was downloaded. Not recorded.',
  NOT_ON_LIST: 'Not on your checkpoint list. Not recorded.',
  WRONG_DIRECTION: 'This traveller is expected in the other direction. Not recorded.',
  KEY_REUSED: 'This phone sent a conflicting action. Not recorded.',
  NOTE_IDENTITY:
    'The note looked like identity details. Not recorded; write it again without them.',
};

const time = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
};
const directionVerb = (d: BorderArrival['direction']) =>
  d === 'entry' ? t('Confirm entry') : t('Confirm exit');

type ScanResult = {
  input: string;
  readable: boolean;
  matches: BorderArrival[];
  otherDays: BorderOtherDay[];
  ms: number;
};
type Panel =
  | { type: 'flag'; arrival: BorderArrival }
  | { type: 'group'; groupId: string; direction: BorderArrival['direction'] }
  | null;

const emptySnapshot = (me: Pick<Me, 'userId' | 'tenantId'>): BorderSnapshot => ({
  v: 1,
  userId: me.userId,
  tenantId: me.tenantId,
  savedAt: new Date().toISOString(),
  list: null,
  queue: [],
  notices: [],
});

export function BorderApp({
  me,
  initial,
  lao,
  onToggleLanguage,
  onSignOut,
}: {
  /** Null when the phone started offline: the saved list only, no API calls. */
  me: Me | null;
  initial: BorderSnapshot | null;
  lao: boolean;
  onToggleLanguage: () => void;
  onSignOut: () => void;
}) {
  const [snapshot, setSnapshotState] = useState<BorderSnapshot | null>(() =>
    me ? (readBorderSnapshot(me.userId) ?? emptySnapshot(me)) : initial,
  );
  const snapshotRef = useRef(snapshot);
  const setSnapshot = useCallback((next: (s: BorderSnapshot) => BorderSnapshot) => {
    const current = snapshotRef.current;
    if (!current) return;
    const value = { ...next(current), savedAt: new Date().toISOString() };
    snapshotRef.current = value;
    saveBorderSnapshot(value);
    setSnapshotState(value);
  }, []);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [view, setView] = useState<'scan' | 'list' | 'queue'>('scan');
  const [scanInput, setScanInput] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState<'download' | 'sync' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const list = snapshot?.list ?? null;
  const queue = snapshot?.queue ?? [];
  const notices = snapshot?.notices ?? [];

  useEffect(() => {
    const on = () => setOnline(true),
      off = () => setOnline(false);
    addEventListener('online', on);
    addEventListener('offline', off);
    return () => {
      removeEventListener('online', on);
      removeEventListener('offline', off);
    };
  }, []);

  const download = useCallback(async () => {
    if (!me) return;
    setBusy('download');
    setMessage(null);
    try {
      const data = await api<BorderArrivals>('/border/arrivals', me);
      setSnapshot((s) => ({ ...s, list: sanitizeList(data) }));
    } catch (e) {
      setMessage(
        isNetworkFailure(e)
          ? t('You are offline. The saved list is still used for checks.')
          : e instanceof ApiError
            ? e.message
            : t('The list could not be downloaded.'),
      );
    } finally {
      setBusy(null);
    }
  }, [me, setSnapshot]);

  const sync = useCallback(async () => {
    const current = snapshotRef.current;
    if (!me || !current?.queue.length) return;
    setBusy('sync');
    const sent = current.queue.slice(0, 100);
    try {
      const { results } = await api<{ results: BorderSyncResult[] }>('/border/sync', me, 'POST', {
        actions: sent.map(({ maskedName: _m, ...action }) => action),
      });
      const done = new Set(results.map((r) => r.idempotencyKey));
      setSnapshot((s) => {
        let next = s.list;
        const fresh: SyncNotice[] = [];
        for (const r of results) {
          if (next) next = mergeServerArrival(next, r.arrival);
          if (r.outcome === 'CONFLICT' || r.outcome === 'REJECTED') {
            const action = sent.find((a) => a.idempotencyKey === r.idempotencyKey);
            fresh.push({
              idempotencyKey: r.idempotencyKey,
              kind: action?.kind ?? 'entry',
              maskedName: action?.maskedName ?? '',
              outcome: r.outcome,
              code: r.code,
              at: new Date().toISOString(),
            });
          }
        }
        return {
          ...s,
          list: next,
          queue: s.queue.filter((a) => !done.has(a.idempotencyKey)),
          notices: [...s.notices, ...fresh].slice(-50),
        };
      });
      setMessage(null);
    } catch (e) {
      if (isNetworkFailure(e))
        setMessage(t('Offline. Actions stay on this phone until you are online.'));
      else if (e instanceof ApiError && e.status === 401)
        setMessage(t('Your session has ended. Sign in again to sync.'));
      else setMessage(e instanceof ApiError ? e.message : t('Sync failed. Try again.'));
    } finally {
      setBusy(null);
    }
  }, [me, setSnapshot]);

  // Morning download when the app opens online; sync whenever the phone comes back online.
  useEffect(() => {
    if (me && navigator.onLine) void download().then(() => sync());
  }, [me, download, sync]);
  useEffect(() => {
    if (online && queue.length) void sync();
    // Only reconnects and new queue entries trigger a sync.
  }, [online, queue.length, sync]);

  // A flag form or group opens at the top of the screen with its heading focused.
  useEffect(() => {
    if (!panel) return;
    scrollTo({ top: 0 });
    document.getElementById(panel.type === 'flag' ? 'flag-title' : 'group-title')?.focus();
  }, [panel]);
  const enqueue = (actions: QueuedAction[]) => {
    setSnapshot((s) => ({ ...s, queue: [...s.queue, ...actions] }));
  };
  const actionFor = (
    a: BorderArrival,
    kind: BorderAction['kind'],
    extra: Partial<BorderAction> = {},
  ): QueuedAction => ({
    idempotencyKey: crypto.randomUUID(),
    arrivalId: a.id,
    kind,
    arrivalVersion: a.version,
    recordedAt: new Date().toISOString(),
    maskedName: a.maskedName,
    ...extra,
  });

  const check = async (value: string) => {
    const started = performance.now();
    const found = await matchScan(snapshotRef.current?.list ?? null, value);
    setResult({ input: value, ...found, ms: Math.round(performance.now() - started) });
    setPanel(null);
  };
  const onCheck = (e: FormEvent) => {
    e.preventDefault();
    void check(scanInput);
  };

  // Current item from the list (it may have been replaced by a server answer).
  const live = (a: BorderArrival) => list?.items.find((i) => i.id === a.id) ?? a;
  const pendingFor = (a: BorderArrival) => queue.filter((q) => q.arrivalId === a.id);
  const confirmable = (a: BorderArrival) =>
    !a.revoked &&
    !a.confirmations.some((c) => c.kind === a.direction) &&
    !pendingFor(a).some((q) => q.kind === a.direction);

  const signedOutOffline = !me;
  const checkpointName = list?.checkpoints.map((c) => c.label).join(', ');
  const today = list?.window.from;

  return (
    <div className="border-app" lang={lao ? 'lo' : 'en'} data-portal="border">
      <a className="skip-link" href="#main-content">
        {t('Skip to content')}
      </a>
      <header className="border-top">
        <Brand />
        <div className="border-top-actions">
          <button
            type="button"
            className="language-button"
            aria-label={`Switch language: ${lao ? 'English' : 'ພາສາລາວ'}`}
            aria-pressed={lao}
            title="Lao wording is a draft pending review by a Lao speaker"
            onClick={onToggleLanguage}
          >
            <Globe2 size={16} aria-hidden="true" />
            <span lang={lao ? 'en' : 'lo'}>{lao ? 'EN' : 'ລາວ'}</span>
          </button>
          <button
            type="button"
            className="border-icon-button"
            onClick={() => {
              if (
                !queue.length ||
                confirm(
                  t(
                    '{count} actions have not synced and will be deleted from this phone. Sign out?',
                  ).replace('{count}', String(queue.length)),
                )
              )
                onSignOut();
            }}
          >
            <LogOut size={18} aria-hidden="true" />
            <span>{t('Sign out')}</span>
          </button>
        </div>
      </header>
      <p className="border-demo">
        <ShieldQuestion size={18} aria-hidden="true" />
        <span>
          {t(
            'Demonstration with synthetic data. Records here are not official entry or exit records, and statuses are not proof of coverage or a permit.',
          )}
        </span>
      </p>
      <main className="border-main" id="main-content" tabIndex={-1}>
        <span className="eyebrow">{t('Border checkpoint')}</span>
        <h1>{checkpointName || t('Border checkpoint')}</h1>
        <div className="border-sync" role="status" aria-live="polite">
          {online ? null : (
            <span className="border-offline">
              <WifiOff size={16} aria-hidden="true" /> {t('Offline')}
            </span>
          )}
          <span>
            {list
              ? t('List saved {time} · {count} expected')
                  .replace('{time}', time(list.generatedAt))
                  .replace('{count}', String(list.items.length))
              : t('No list on this phone yet')}
          </span>
          <span>
            {queue.length
              ? t('{count} waiting to sync').replace('{count}', String(queue.length))
              : t('All actions synced')}
          </span>
        </div>
        {message && (
          <p className="border-message" role="alert">
            {message}
          </p>
        )}
        {signedOutOffline && (
          <p className="border-message" role="status">
            {t('Started offline. Checks use the saved list; sign in when online to sync.')}
          </p>
        )}
        <div className="border-toolbar">
          <button
            type="button"
            className="button secondary"
            onClick={() => void download()}
            disabled={!me || !online || busy !== null}
          >
            <RefreshCw size={18} aria-hidden="true" />
            {busy === 'download' ? t('Downloading…') : t('Download list')}
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => void sync()}
            disabled={!me || !online || busy !== null || !queue.length}
          >
            <CloudUpload size={18} aria-hidden="true" />
            {busy === 'sync' ? t('Syncing…') : t('Sync now')}
          </button>
        </div>
        <nav className="border-tabs" aria-label={t('Border sections')}>
          {(
            [
              ['scan', t('Check QR'), <QrCode key="i" size={18} aria-hidden="true" />],
              [
                'list',
                t('Expected ({count})').replace('{count}', String(list?.items.length ?? 0)),
                <ListChecks key="i" size={18} aria-hidden="true" />,
              ],
              [
                'queue',
                t('Sync ({count})').replace('{count}', String(queue.length + notices.length)),
                <CloudUpload key="i" size={18} aria-hidden="true" />,
              ],
            ] as const
          ).map(([id, name, icon]) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => {
                setView(id);
                setPanel(null);
              }}
            >
              {icon}
              {name}
            </button>
          ))}
        </nav>

        {panel?.type === 'flag' && (
          <FlagForm
            arrival={live(panel.arrival)}
            onCancel={() => setPanel(null)}
            onSave={(reason, note) => {
              enqueue([
                actionFor(live(panel.arrival), 'flag', { reason, ...(note ? { note } : {}) }),
              ]);
              setPanel(null);
            }}
          />
        )}
        {panel?.type === 'group' && list && (
          <GroupMode
            today={today}
            members={list.items.filter(
              (i) => i.groupId === panel.groupId && i.direction === panel.direction,
            )}
            confirmable={confirmable}
            pendingFor={pendingFor}
            onCancel={() => setPanel(null)}
            onConfirm={(confirm, absent) => {
              enqueue([
                ...confirm.map((m) => actionFor(m, m.direction)),
                ...absent.map((m) => actionFor(m, 'flag', { reason: 'headcount_mismatch' })),
              ]);
              setPanel(null);
            }}
          />
        )}

        {!panel && view === 'scan' && (
          <section aria-labelledby="scan-title" className="border-section">
            <h2 id="scan-title">{t('Check a traveller QR')}</h2>
            <p className="border-hint">
              {t(
                'Checks use the list saved on this phone, so they work offline. A code that is not on the list cannot be confirmed.',
              )}
            </p>
            <CameraScan
              onRead={(value) => {
                setScanInput(value);
                void check(value);
              }}
            />
            <form className="border-manual" onSubmit={onCheck}>
              <label className="field">
                <span>{t('QR reference')}</span>
                <input
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="text"
                  aria-describedby="ref-hint"
                />
              </label>
              <p id="ref-hint" className="border-hint">
                {t('Type the 8-character reference printed under the QR, or paste the QR link.')}
              </p>
              <button className="button primary full" type="submit" disabled={!scanInput.trim()}>
                {t('Check')}
              </button>
            </form>
            {result && (
              <ScanOutcome
                result={result}
                live={live}
                today={today}
                confirmable={confirmable}
                pendingFor={pendingFor}
                onConfirm={(a) => enqueue([actionFor(a, a.direction)])}
                onFlag={(a) => setPanel({ type: 'flag', arrival: a })}
                onGroup={(a) =>
                  a.groupId &&
                  setPanel({ type: 'group', groupId: a.groupId, direction: a.direction })
                }
              />
            )}
          </section>
        )}

        {!panel && view === 'list' && (
          <section aria-labelledby="list-title" className="border-section">
            <h2 id="list-title">{t('Expected today and tomorrow')}</h2>
            {!list?.items.length ? (
              <p className="border-hint">{t('No crossings are expected at your checkpoint.')}</p>
            ) : (
              <ul className="border-list" aria-label={t('Expected crossings')}>
                {list.items.map((a) => (
                  <li key={a.id}>
                    <ArrivalSummary arrival={a} today={today} pending={pendingFor(a)} />
                    <div className="border-row-actions">
                      {confirmable(a) && (
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() => enqueue([actionFor(a, a.direction)])}
                        >
                          {directionVerb(a.direction)}
                        </button>
                      )}
                      {a.groupId && (
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() =>
                            setPanel({ type: 'group', groupId: a.groupId!, direction: a.direction })
                          }
                        >
                          <UsersRound size={18} aria-hidden="true" /> {t('Group mode')}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {!panel && view === 'queue' && (
          <section aria-labelledby="queue-title" className="border-section">
            <h2 id="queue-title">{t('Waiting to sync')}</h2>
            {queue.length ? (
              <ul className="border-list" aria-label={t('Waiting to sync')}>
                {queue.map((q) => (
                  <li key={q.idempotencyKey}>
                    <strong>{q.maskedName}</strong> ·{' '}
                    {q.kind === 'flag'
                      ? t('Issue flagged')
                      : q.kind === 'entry'
                        ? t('Entry confirmed on this phone')
                        : t('Exit confirmed on this phone')}{' '}
                    · {time(q.recordedAt)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="border-hint">{t('Nothing is waiting.')}</p>
            )}
            <h2>{t('Server answers to check')}</h2>
            {notices.length ? (
              <>
                <ul className="border-list" aria-label={t('Server answers')}>
                  {notices.map((n) => (
                    <li key={n.idempotencyKey} className="border-notice">
                      <AlertTriangle size={18} aria-hidden="true" />
                      <span>
                        <strong>{n.maskedName}</strong> · {t('Cannot confirm')}.{' '}
                        {t(conflictText[n.code ?? ''] ?? 'Not recorded.')}
                      </span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setSnapshot((s) => ({ ...s, notices: [] }))}
                >
                  {t('Mark as read')}
                </button>
              </>
            ) : (
              <p className="border-hint">{t('No conflicts.')}</p>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

function ArrivalSummary({
  arrival: a,
  today,
  pending,
}: {
  arrival: BorderArrival;
  today?: string;
  pending: QueuedAction[];
}) {
  const recorded = a.confirmations.find((c) => c.kind === a.direction);
  const queued = pending.find((q) => q.kind === a.direction);
  const flags = pending.filter((q) => q.kind === 'flag').length;
  return (
    <div className="border-arrival">
      <p className="border-name">
        <strong>{a.maskedName}</strong>
        <span className="border-ref">{a.qrRef}</span>
      </p>
      <p className="border-meta">
        {a.direction === 'entry' ? t('Entry') : t('Exit')} ·{' '}
        {a.expectedDate === today ? t('Today') : date(a.expectedDate)}
        {a.groupLabel &&
          ` · ${t('Group {label} ({count})')
            .replace('{label}', a.groupLabel)
            .replace('{count}', String(a.groupSize ?? ''))}`}
      </p>
      <dl className="border-statuses">
        <div>
          <dt>{t('Insurance')}</dt>
          <dd>
            <Status value={a.revoked ? 'CANNOT_CONFIRM' : a.coverageStatus} />
          </dd>
        </div>
        <div>
          <dt>{t('TeleTour permit')}</dt>
          <dd>
            <Status value={a.revoked ? 'CANNOT_CONFIRM' : a.permitStatus} />
          </dd>
        </div>
      </dl>
      {a.revoked && (
        <p className="border-state danger">
          {t('Trip withdrawn after publication · Cannot confirm')}
        </p>
      )}
      {recorded && (
        <p className="border-state">
          <CheckCircle2 size={16} aria-hidden="true" />{' '}
          {(recorded.here
            ? a.direction === 'entry'
              ? t('Entry recorded here {time}')
              : t('Exit recorded here {time}')
            : a.direction === 'entry'
              ? t('Entry already recorded at another checkpoint {time}')
              : t('Exit already recorded at another checkpoint {time}')
          ).replace('{time}', time(recorded.recordedAt))}
        </p>
      )}
      {queued && (
        <p className="border-state pending">
          <CloudUpload size={16} aria-hidden="true" />{' '}
          {t('Recorded on this phone · waiting to sync')}
        </p>
      )}
      {flags > 0 && (
        <p className="border-state pending">
          <Flag size={16} aria-hidden="true" /> {t('Issue flagged · waiting to sync')}
        </p>
      )}
    </div>
  );
}

function ScanOutcome({
  result,
  live,
  today,
  confirmable,
  pendingFor,
  onConfirm,
  onFlag,
  onGroup,
}: {
  result: ScanResult;
  live: (a: BorderArrival) => BorderArrival;
  today?: string;
  confirmable: (a: BorderArrival) => boolean;
  pendingFor: (a: BorderArrival) => QueuedAction[];
  onConfirm: (a: BorderArrival) => void;
  onFlag: (a: BorderArrival) => void;
  onGroup: (a: BorderArrival) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), [result]);
  // A known code for another day is not the same answer as an unknown code (finding 8),
  // but it is still not confirmable today.
  if (!result.matches.length && result.otherDays.length)
    return (
      <div className="border-result elsewhere" ref={ref} tabIndex={-1} role="alert">
        <h3>
          <CalendarClock size={22} aria-hidden="true" /> {t('Not expected today')}
        </h3>
        <ul className="border-other-days">
          {result.otherDays.map((o) => (
            <li key={`${o.expectedDate}-${o.direction}-${o.checkpointCode}`}>
              {(o.direction === 'entry'
                ? o.expectedDate < (today ?? '')
                  ? t('Was expected to enter on {date}')
                  : t('Expected to enter on {date}')
                : o.expectedDate < (today ?? '')
                  ? t('Was expected to leave on {date}')
                  : t('Expected to leave on {date}')
              ).replace('{date}', date(o.expectedDate))}{' '}
              · <span className="border-ref">{o.qrRef}</span>
            </li>
          ))}
        </ul>
        <p>
          {t(
            'This is a known code for your checkpoint, but not for today or tomorrow. Do not record a crossing from this screen; follow the standard checkpoint procedure.',
          )}
        </p>
        <p className="border-hint">
          {t('Checked on this phone in {ms} ms').replace('{ms}', String(result.ms))}
        </p>
      </div>
    );
  if (!result.matches.length)
    return (
      <div className="border-result cannot" ref={ref} tabIndex={-1} role="alert">
        <h3>
          <ShieldQuestion size={22} aria-hidden="true" /> {t('Cannot confirm')}
        </h3>
        <p>
          {result.readable
            ? t(
                'This code is not on the list saved for your checkpoint. Do not record a crossing from this screen; follow the standard checkpoint procedure.',
              )
            : t('This is not a readable QR reference. Check the 8 characters and try again.')}
        </p>
        <p className="border-hint">
          {t('Checked on this phone in {ms} ms').replace('{ms}', String(result.ms))}
        </p>
      </div>
    );
  return (
    <div className="border-result" ref={ref} tabIndex={-1} role="status">
      {result.matches.map((m) => {
        const a = live(m);
        return (
          <article key={a.id} className={a.revoked ? 'border-match revoked' : 'border-match'}>
            <h3>
              {a.revoked ? (
                <>
                  <ShieldQuestion size={22} aria-hidden="true" /> {t('Cannot confirm')}
                </>
              ) : (
                <>
                  <CheckCircle2 size={22} aria-hidden="true" /> {t("On this checkpoint's list")}
                </>
              )}
            </h3>
            <ArrivalSummary arrival={a} today={today} pending={pendingFor(a)} />
            <div className="border-actions">
              {confirmable(a) && (
                <button type="button" className="button primary full" onClick={() => onConfirm(a)}>
                  {directionVerb(a.direction)}
                </button>
              )}
              {a.groupId && (
                <button type="button" className="button secondary full" onClick={() => onGroup(a)}>
                  <UsersRound size={18} aria-hidden="true" />{' '}
                  {t('Open group {label}').replace('{label}', a.groupLabel ?? '')}
                </button>
              )}
              <button type="button" className="button secondary full" onClick={() => onFlag(a)}>
                <Flag size={18} aria-hidden="true" /> {t('Flag an issue')}
              </button>
            </div>
          </article>
        );
      })}
      <p className="border-hint">
        {t('Checked on this phone in {ms} ms').replace('{ms}', String(result.ms))}
      </p>
    </div>
  );
}

function FlagForm({
  arrival,
  onCancel,
  onSave,
}: {
  arrival: BorderArrival;
  onCancel: () => void;
  onSave: (reason: BorderIssueReason, note: string) => void;
}) {
  const [reason, setReason] = useState<BorderIssueReason | ''>('');
  const [note, setNote] = useState('');
  return (
    <section className="border-section" aria-labelledby="flag-title">
      <h2 id="flag-title" tabIndex={-1}>
        {t('Flag an issue')} · {arrival.maskedName}
      </h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (reason) onSave(reason, note.trim());
        }}
      >
        <fieldset className="border-reasons">
          <legend>{t('Reason')}</legend>
          {reasons.map((r) => (
            <label key={r.id} className="border-radio">
              <input
                type="radio"
                name="reason"
                value={r.id}
                checked={reason === r.id}
                onChange={() => setReason(r.id)}
              />
              <span>{t(r.label)}</span>
            </label>
          ))}
        </fieldset>
        <label className="field">
          <span>{t('Note (optional)')}</span>
          <textarea
            value={note}
            maxLength={280}
            rows={3}
            onChange={(e) => setNote(e.target.value)}
            aria-describedby="note-hint"
          />
        </label>
        <p id="note-hint" className="border-hint">
          {t('Do not write names, document numbers or other identity details.')}
        </p>
        <div className="border-actions">
          <button className="button primary full" type="submit" disabled={!reason}>
            {t('Save issue')}
          </button>
          <button className="button secondary full" type="button" onClick={onCancel}>
            <X size={18} aria-hidden="true" /> {t('Cancel')}
          </button>
        </div>
      </form>
    </section>
  );
}

function GroupMode({
  today,
  members,
  confirmable,
  pendingFor,
  onCancel,
  onConfirm,
}: {
  today?: string;
  members: BorderArrival[];
  confirmable: (a: BorderArrival) => boolean;
  pendingFor: (a: BorderArrival) => QueuedAction[];
  onCancel: () => void;
  onConfirm: (confirm: BorderArrival[], absent: BorderArrival[]) => void;
}) {
  const open = members.filter(confirmable);
  const [present, setPresent] = useState(() => new Set(open.map((m) => m.id)));
  const [flagAbsent, setFlagAbsent] = useState(true);
  const first = members[0];
  if (!first) return null;
  const confirm = open.filter((m) => present.has(m.id)),
    absent = open.filter((m) => !present.has(m.id));
  return (
    <section className="border-section" aria-labelledby="group-title">
      <h2 id="group-title" tabIndex={-1}>
        {t('Group {label} ({count})')
          .replace('{label}', first.groupLabel ?? '')
          .replace('{count}', String(first.groupSize ?? members.length))}
      </h2>
      <p className="border-hint">
        {t(
          'Untick anyone who is not present. Each person keeps their own insurance and permit status.',
        )}
      </p>
      {first.groupSize !== null && first.groupSize !== members.length && (
        <p className="border-message" role="status">
          {t('Only {count} members are on your list.').replace('{count}', String(members.length))}
        </p>
      )}
      <ul className="border-list" aria-label={t('Group members')}>
        {members.map((m) => (
          <li key={m.id} className="border-member">
            {confirmable(m) ? (
              <label className="border-check">
                <input
                  type="checkbox"
                  checked={present.has(m.id)}
                  onChange={(e) =>
                    setPresent((s) => {
                      const next = new Set(s);
                      if (e.target.checked) next.add(m.id);
                      else next.delete(m.id);
                      return next;
                    })
                  }
                />
                <span>
                  {t('Present: {name}').replace('{name}', m.maskedName)} · {m.qrRef}
                </span>
              </label>
            ) : null}
            <ArrivalSummary arrival={m} today={today} pending={pendingFor(m)} />
          </li>
        ))}
      </ul>
      {absent.length > 0 && (
        <label className="border-check">
          <input
            type="checkbox"
            checked={flagAbsent}
            onChange={(e) => setFlagAbsent(e.target.checked)}
          />
          <span>
            {t('Flag the {count} not present as a headcount issue').replace(
              '{count}',
              String(absent.length),
            )}
          </span>
        </label>
      )}
      <div className="border-actions">
        <button
          type="button"
          className="button primary full"
          disabled={!confirm.length && !(flagAbsent && absent.length)}
          onClick={() => onConfirm(confirm, flagAbsent ? absent : [])}
        >
          {(first.direction === 'entry'
            ? t('Confirm entry for {count}')
            : t('Confirm exit for {count}')
          ).replace('{count}', String(confirm.length))}
        </button>
        <button type="button" className="button secondary full" onClick={onCancel}>
          <X size={18} aria-hidden="true" /> {t('Close group')}
        </button>
      </div>
    </section>
  );
}

type Detector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> };
declare global {
  interface Window {
    BarcodeDetector?: new (options: { formats: string[] }) => Detector;
  }
}

/** Camera QR reading where the browser offers BarcodeDetector; manual entry otherwise. */
function CameraScan({ onRead }: { onRead: (value: string) => void }) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const supported = typeof window !== 'undefined' && !!window.BarcodeDetector;
  useEffect(() => {
    if (!active || !window.BarcodeDetector) return;
    let stream: MediaStream | null = null,
      timer = 0,
      stopped = false;
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' } })
      .then(async (s) => {
        stream = s;
        if (stopped || !video.current) return;
        video.current.srcObject = s;
        await video.current.play();
        const tick = async () => {
          if (stopped || !video.current) return;
          const codes = await detector.detect(video.current).catch(() => []);
          if (codes[0]?.rawValue) {
            setActive(false);
            onRead(codes[0].rawValue);
          } else timer = window.setTimeout(() => void tick(), 250);
        };
        void tick();
      })
      .catch(() => {
        setError(t('The camera is not available. Type the reference instead.'));
        setActive(false);
      });
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [active, onRead]);
  if (!supported) return null;
  return (
    <div className="border-camera">
      {active ? (
        <>
          <video ref={video} muted playsInline aria-label={t('Camera preview')} />
          <button type="button" className="button secondary full" onClick={() => setActive(false)}>
            <X size={18} aria-hidden="true" /> {t('Stop camera')}
          </button>
        </>
      ) : (
        <button type="button" className="button primary full" onClick={() => setActive(true)}>
          <Camera size={20} aria-hidden="true" /> {t('Scan with camera')}
        </button>
      )}
      {error && <p className="border-message">{error}</p>}
    </div>
  );
}
