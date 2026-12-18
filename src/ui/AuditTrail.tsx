/** @jsxRuntime automatic */
// Audit trail viewer (DESIGN.md, "AuditTrail"). Newest first, filtered by action group,
// with keyset "Load older" paging from GET /cases/:id/audit. Lives outside kit.tsx so it
// loads with the lazy case-detail chunk instead of the entry bundle.
import { useEffect, useId, useRef, useState } from 'react';
import { api, dateTime, type Me } from '../lib';
import { t } from '../i18n';
import { auditLabel, auditGroupLabel } from '../audit';
import {
  auditGroupIds,
  refundActorNames,
  type AuditGroup,
  type AuditPage,
  type SystemTrigger,
} from '../../shared/audit';

/** Role names shown instead of a person's name (ADR-104): translated, never a name. */
const roleActors = new Set<string>(Object.values(refundActorNames));

// One date-and-time format, in Lao on a Lao page (L1, 12 Dec test).
const when = (iso: string) => dateTime(iso);

/** eTravel acting itself (delegated issue, UX test N3), named with its trigger. */
const systemActor = (trigger: SystemTrigger) =>
  t(
    trigger === 'payment'
      ? 'eTravel · delegated issue after payment'
      : 'eTravel · delegated issue after TeleTour approval',
  );

export function AuditTrail({
  caseId,
  me,
  initial,
  title = t('Audit trail'),
  endpoint = `/cases/${caseId}/audit`,
  filters = true,
}: {
  caseId: string;
  me: Pick<Me, 'csrf' | 'tenantId'>;
  /** Unfiltered first page already delivered with the case, so the first view needs no request. */
  initial?: AuditPage;
  title?: string;
  /** Page source; the admin console reads its own trail and a case's (ADR-033). */
  endpoint?: string;
  /** False hides the action-group filter, for a feed whose actions are not case groups. */
  filters?: boolean;
}) {
  const [group, setGroup] = useState<AuditGroup | ''>(''),
    [items, setItems] = useState(initial?.items ?? []),
    [nextCursor, setNextCursor] = useState(initial?.nextCursor ?? null),
    [state, setState] = useState<'ready' | 'loading' | 'error'>(initial ? 'ready' : 'loading'),
    [older, setOlder] = useState<'idle' | 'loading' | 'error'>('idle');
  const request = useRef<AbortController | null>(null),
    focusIndex = useRef<number | null>(null),
    list = useRef<HTMLOListElement>(null);
  const headingId = useId(),
    filterId = useId();

  async function load(cursor: string | null, filter: AuditGroup | '') {
    request.current?.abort();
    const abort = new AbortController();
    request.current = abort;
    const query = new URLSearchParams();
    if (cursor) query.set('cursor', cursor);
    if (filter) query.set('group', filter);
    const page = await api<AuditPage>(
      `${endpoint}${query.toString() ? `?${query}` : ''}`,
      me,
      'GET',
      undefined,
      abort.signal,
    );
    if (request.current === abort) request.current = null;
    return abort.signal.aborted ? null : page;
  }

  async function showFirstPage(filter: AuditGroup | '') {
    if (!filter && initial) {
      request.current?.abort();
      request.current = null;
      setItems(initial.items);
      setNextCursor(initial.nextCursor);
      setState('ready');
      setOlder('idle');
      return;
    }
    setState('loading');
    setOlder('idle');
    try {
      const page = await load(null, filter);
      if (!page) return;
      setItems(page.items);
      setNextCursor(page.nextCursor);
      setState('ready');
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setState('error');
    }
  }

  async function loadOlder() {
    if (!nextCursor || older === 'loading') return;
    setOlder('loading');
    try {
      const page = await load(nextCursor, group);
      if (!page) return;
      // Keyboard users land on the first newly loaded event instead of losing focus.
      focusIndex.current = page.items.length ? items.length : null;
      setItems((current) => [...current, ...page.items]);
      setNextCursor(page.nextCursor);
      setOlder('idle');
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setOlder('error');
    }
  }

  useEffect(() => {
    setGroup('');
    void showFirstPage('');
    return () => {
      request.current?.abort();
      request.current = null;
    };
    // Reload when the case or its delivered first page changes, not on every render.
  }, [caseId, endpoint, initial?.items, initial?.nextCursor, me.tenantId]);

  useEffect(() => {
    if (focusIndex.current === null) return;
    const target = list.current?.children[focusIndex.current] as HTMLElement | undefined;
    focusIndex.current = null;
    target?.focus();
  }, [items]);

  return (
    <section className="audit-trail" aria-labelledby={headingId}>
      <div className="audit-trail-head">
        <h3 id={headingId}>{title}</h3>
        {filters && (
          <>
            <label htmlFor={filterId}>{t('Show')}</label>
            <select
              id={filterId}
              value={group}
              onChange={(event) => {
                const value = event.target.value as AuditGroup | '';
                setGroup(value);
                void showFirstPage(value);
              }}
            >
              {(['', ...auditGroupIds] as const).map((id) => (
                <option key={id} value={id}>
                  {auditGroupLabel(id)}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      <p className="audit-trail-status" role="status">
        {state === 'loading'
          ? t('Loading activity…')
          : state === 'ready' && items.length === 0
            ? t('No activity recorded for this filter yet.')
            : ''}
      </p>
      {state === 'error' && (
        <div className="audit-trail-error" role="alert">
          <p>{t('Could not load activity. Try again.')}</p>
          <button
            type="button"
            className="button secondary"
            onClick={() => void showFirstPage(group)}
          >
            {t('Try again')}
          </button>
        </div>
      )}
      {state !== 'error' && items.length > 0 && (
        <ol ref={list} className="audit-trail-list" aria-busy={state === 'loading'}>
          {items.map((event) => (
            <li key={event.id} tabIndex={-1}>
              <strong>{auditLabel(event.action)}</strong>
              <span className="audit-trail-meta">
                {event.subject && <>{event.subject} · </>}
                {event.systemTrigger
                  ? systemActor(event.systemTrigger)
                  : roleActors.has(event.actor)
                    ? t(event.actor)
                    : event.actor}{' '}
                · <time dateTime={event.createdAt}>{when(event.createdAt)}</time>
              </span>
            </li>
          ))}
        </ol>
      )}
      {state === 'ready' && nextCursor && (
        <button
          type="button"
          className="button secondary"
          disabled={older === 'loading'}
          onClick={() => void loadOlder()}
        >
          {older === 'loading' ? t('Loading older activity…') : t('Load older activity')}
        </button>
      )}
      {older === 'error' && <p role="alert">{t('Could not load older activity. Try again.')}</p>}
    </section>
  );
}
