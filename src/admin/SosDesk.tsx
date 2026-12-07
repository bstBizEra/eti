// SOS desk console (ADR-043) inside the admin console, for eTravel operations admin and staff
// when `sos.desk` is on. Its own lazy chunk and stylesheet. Desktop-first, usable on a
// tablet: the detail view stacks into one column below 1100px. Every case is a synthetic
// drill; there is no staffed 24/7 desk and the traveller's live alert is off.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Siren, TriangleAlert } from 'lucide-react';
import { api, ApiError, type Me } from '../lib';
import { ErrorBox, PageHeading } from '../components';
import { t } from '../i18n';
import { mapProvider } from '../traveller/map';
import {
  canMove,
  sosAreaIds,
  sosAreas,
  sosCategories,
  sosPriorities,
  sosStatuses,
  type ResponderKind,
  type SosArea,
  type SosCaseDetail,
  type SosCategory,
  type SosLogEntry,
  type SosPriority,
  type SosQueue,
  type SosStatus,
} from '../../shared/sos';
import './sosdesk.css';

const statusLabel = (s: SosStatus) =>
  t(
    {
      open: 'Open',
      acknowledged: 'Acknowledged',
      responder_assigned: 'Responder assigned',
      escalated: 'Escalated',
      resolved: 'Resolved',
    }[s],
  );
const statusTone = (s: SosStatus) =>
  ({
    open: 'danger',
    acknowledged: 'pending',
    responder_assigned: 'info',
    escalated: 'danger',
    resolved: 'success',
  })[s];
const priorityLabel = (p: SosPriority) =>
  t({ critical: 'Critical', high: 'High', normal: 'Normal' }[p]);
const priorityTone = (p: SosPriority) =>
  ({ critical: 'danger', high: 'pending', normal: 'neutral' })[p];
const categoryLabel = (c: SosCategory) =>
  t(
    {
      medical: 'Medical',
      accident: 'Accident',
      security: 'Safety or security',
      lost: 'Lost or stranded',
      other: 'Other',
    }[c],
  );
const responderKindLabel = (k: ResponderKind) =>
  t(
    {
      hospital: 'Hospital',
      police: 'Police',
      tourist_police: 'Tourist police',
      insurer_assistance: 'Insurer assistance',
    }[k],
  );
const areaLabel = (a: SosArea | null) => (a ? t(sosAreas[a].label) : t('Not known'));
const logLabel = (k: SosLogEntry['kind']) =>
  t(
    {
      opened: 'Drill opened',
      acknowledged: 'Acknowledged',
      note: 'Note',
      responder_assigned: 'Responder assigned',
      escalated: 'Escalated',
      resolved: 'Resolved',
    }[k],
  );

/** "12 min", "3 h 5 min", "2 d 4 h" since `from`. */
export function elapsed(from: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(from)) / 60_000));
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
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Vientiane',
  });

/** Re-renders every 30 seconds so the timers move. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function useDeskApi<T>(me: Me, path: string) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setError(null);
    api<T>(path, me, 'GET', undefined, abort.signal)
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      });
    return () => abort.abort();
  }, [path, me.userId, me.tenantId]);
  return { data, setData, error, setError };
}

function Tag({ tone, children }: { tone: string; children: string }) {
  return (
    <span className={`badge ${tone}`}>
      <span />
      {children}
    </span>
  );
}

/** Shown on every desk screen: what this desk is and is not. */
function DrillBanner() {
  return (
    <div className="sos-desk-banner" role="note">
      <TriangleAlert size={20} aria-hidden="true" />
      <p>
        <strong>{t('Drill/synthetic. No staffed 24/7 desk yet; live alerts are off.')}</strong>{' '}
        {t('Travellers are told to call emergency services first. Nobody is sent from here.')}
      </p>
    </div>
  );
}

export function SosDesk({ me, route }: { me: Me; route: string }) {
  return (
    <div className="sos-desk">
      <DrillBanner />
      {route.startsWith('sos/') ? <DeskCase me={me} id={route.slice(4)} /> : <Queue me={me} />}
    </div>
  );
}

function Queue({ me }: { me: Me }) {
  const [status, setStatus] = useState('active'),
    [priority, setPriority] = useState('');
  const query = `?status=${status}${priority ? `&priority=${priority}` : ''}`;
  const { data, error, setError } = useDeskApi<SosQueue>(me, '/sos/desk/cases' + query);
  const now = useNow();
  return (
    <>
      <PageHeading
        eyebrow={t('SOS DESK')}
        title={t('SOS queue')}
        subtitle={t('Drill cases for desk training, most urgent first. Times count from opening.')}
      />
      <ErrorBox error={error} clear={() => setError(null)} />
      <section className="panel admin-table-panel" aria-labelledby="sos-queue-heading">
        <div className="sos-desk-head">
          <h2 id="sos-queue-heading">{t('Cases')}</h2>
          <div className="sos-desk-filters">
            <label className="field">
              <span>{t('Status')}</span>
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="active">{t('Not resolved')}</option>
                <option value="all">{t('All statuses')}</option>
                {sosStatuses.map((s) => (
                  <option key={s} value={s}>
                    {statusLabel(s)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t('Priority')}</span>
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="">{t('All priorities')}</option>
                {sosPriorities.map((p) => (
                  <option key={p} value={p}>
                    {priorityLabel(p)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        {!data && !error && <p role="status">{t('Loading…')}</p>}
        {data && data.items.length === 0 && <p>{t('No SOS cases match these filters.')}</p>}
        {data && data.items.length > 0 && (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('SOS cases table')}
          >
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">{t('Case')}</th>
                  <th scope="col">{t('Priority')}</th>
                  <th scope="col">{t('Status')}</th>
                  <th scope="col">{t('Type')}</th>
                  <th scope="col">{t('Area')}</th>
                  <th scope="col">{t('Open for')}</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <a href={`#sos/${item.id}`}>{item.reference}</a>{' '}
                      {item.drill && <Tag tone="demo">{t('Drill')}</Tag>}
                    </td>
                    <td>
                      <Tag tone={priorityTone(item.priority)}>{priorityLabel(item.priority)}</Tag>
                    </td>
                    <td>
                      <Tag tone={statusTone(item.status)}>{statusLabel(item.status)}</Tag>
                    </td>
                    <td>{categoryLabel(item.category)}</td>
                    <td>{areaLabel(item.area)}</td>
                    <td>
                      {item.status === 'resolved' ? (
                        t('Closed')
                      ) : (
                        <time dateTime={item.openedAt} title={when(item.openedAt)}>
                          {elapsed(item.openedAt, now)}
                        </time>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <StartDrill me={me} />
    </>
  );
}

function StartDrill({ me }: { me: Me }) {
  const [category, setCategory] = useState<SosCategory>('medical'),
    [priority, setPriority] = useState<SosPriority>('high'),
    [area, setArea] = useState<SosArea>('vientiane'),
    [caseReference, setCaseReference] = useState(''),
    [working, setWorking] = useState(false),
    [error, setError] = useState<ApiError | null>(null);
  const hintId = useId();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setWorking(true);
    setError(null);
    try {
      const opened = await api<SosCaseDetail>('/sos/desk/drills', me, 'POST', {
        category,
        priority,
        area,
        ...(caseReference.trim() ? { caseReference: caseReference.trim() } : {}),
      });
      window.location.hash = `#sos/${opened.id}`;
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setWorking(false);
    }
  };
  return (
    <section className="panel" aria-labelledby="sos-drill-heading">
      <h2 id="sos-drill-heading">{t('Start a drill')}</h2>
      <p className="fineprint">
        {t(
          'A drill is a synthetic case for desk training. Its location is a coarse sample point for the area, not a real position.',
        )}
      </p>
      <ErrorBox error={error} clear={() => setError(null)} />
      <form className="admin-form" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>{t('Type')}</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as SosCategory)}>
            {sosCategories.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t('Priority')}</span>
          <select value={priority} onChange={(e) => setPriority(e.target.value as SosPriority)}>
            {sosPriorities.map((p) => (
              <option key={p} value={p}>
                {priorityLabel(p)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t('Area')}</span>
          <select value={area} onChange={(e) => setArea(e.target.value as SosArea)}>
            {sosAreaIds.map((a) => (
              <option key={a} value={a}>
                {areaLabel(a)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t('eTravel case reference (optional)')}</span>
          <input
            value={caseReference}
            maxLength={40}
            autoComplete="off"
            aria-describedby={hintId}
            onChange={(e) => setCaseReference(e.target.value)}
          />
        </label>
        <button className="button primary" disabled={working}>
          <Siren size={18} aria-hidden="true" /> {t('Start drill')}
        </button>
      </form>
      <p id={hintId} className="fineprint">
        {t(
          'With a case reference, that traveller sees the drill status in their SOS screen, labelled as a drill.',
        )}
      </p>
    </section>
  );
}

function DeskCase({ me, id }: { me: Me; id: string }) {
  const { data, setData, error, setError } = useDeskApi<SosCaseDetail>(me, `/sos/desk/cases/${id}`);
  const now = useNow();
  const [working, setWorking] = useState(false),
    [note, setNote] = useState(''),
    [reason, setReason] = useState(''),
    [resolution, setResolution] = useState(''),
    [responderId, setResponderId] = useState(''),
    [notice, setNotice] = useState('');
  const noteHint = useId();
  async function act(path: string, body: unknown, done: string, reset?: () => void) {
    setWorking(true);
    setNotice('');
    try {
      setData(await api<SosCaseDetail>(`/sos/desk/cases/${id}/${path}`, me, 'POST', body));
      reset?.();
      setNotice(done);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setWorking(false);
    }
  }
  const submit = (fn: () => void) => (event: FormEvent) => {
    event.preventDefault();
    fn();
  };
  return (
    <>
      <p>
        <a href="#sos">← {t('Back to SOS queue')}</a>
      </p>
      <ErrorBox error={error} clear={() => setError(null)} />
      {!data && !error && <p role="status">{t('Loading…')}</p>}
      {data && (
        <>
          <PageHeading
            eyebrow={data.drill ? t('SOS DESK · DRILL') : t('SOS DESK')}
            title={data.reference}
            subtitle={t(
              'Drill case. Synthetic data; nobody is sent and nothing reaches a responder.',
            )}
          />
          <p className="admin-notice" role="status">
            {notice}
          </p>
          <div className="sos-desk-grid">
            <div className="sos-desk-column">
              <section className="panel" aria-labelledby="sos-facts-heading">
                <h2 id="sos-facts-heading">{t('Case')}</h2>
                <dl className="admin-facts">
                  <div>
                    <dt>{t('Status')}</dt>
                    <dd>
                      <Tag tone={statusTone(data.status)}>{statusLabel(data.status)}</Tag>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Priority')}</dt>
                    <dd>
                      <Tag tone={priorityTone(data.priority)}>{priorityLabel(data.priority)}</Tag>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Type')}</dt>
                    <dd>{categoryLabel(data.category)}</dd>
                  </div>
                  <div>
                    <dt>{data.status === 'resolved' ? t('Resolved after') : t('Open for')}</dt>
                    <dd>
                      <time dateTime={data.openedAt} title={when(data.openedAt)}>
                        {elapsed(
                          data.openedAt,
                          data.resolvedAt ? Date.parse(data.resolvedAt) : now,
                        )}
                      </time>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Linked eTravel case')}</dt>
                    <dd>{data.caseReference ?? t('None')}</dd>
                  </div>
                  <div>
                    <dt>{t('Responder')}</dt>
                    <dd>
                      {data.responder
                        ? `${data.responder.name} · ${responderKindLabel(data.responder.kind)}`
                        : t('None yet')}
                    </dd>
                  </div>
                </dl>
              </section>
              <section className="panel" aria-labelledby="sos-location-heading">
                <h2 id="sos-location-heading">{t('Last-known location')}</h2>
                {mapProvider.render({
                  label: t('Last-known location map'),
                  markers: data.location
                    ? [
                        {
                          id: data.id,
                          label: data.reference,
                          latitude: data.location.latitude,
                          longitude: data.location.longitude,
                          emergency24h: false,
                        },
                      ]
                    : [],
                  position: null,
                  note: t('Map view is not available yet. The coarse position is shown below.'),
                })}
                <p>
                  {data.location ? (
                    <>
                      {areaLabel(data.area)} ·{' '}
                      <span className="sos-desk-coords">
                        {data.location.latitude.toFixed(2)}, {data.location.longitude.toFixed(2)}
                      </span>
                    </>
                  ) : (
                    t('No location was shared.')
                  )}
                </p>
                <p className="fineprint">
                  {t('Coarse (about 1 km) and synthetic for drills. Kept out of the audit trail.')}
                </p>
              </section>
              <section className="panel" aria-labelledby="sos-actions-heading">
                <h2 id="sos-actions-heading">{t('Desk actions')}</h2>
                {data.status === 'resolved' && <p>{t('This case is resolved and closed.')}</p>}
                {canMove(data.status, 'acknowledged') && (
                  <button
                    className="button primary"
                    disabled={working}
                    onClick={() => void act('acknowledge', {}, t('Case acknowledged.'))}
                  >
                    {t('Acknowledge')}
                  </button>
                )}
                {data.status === 'open' && (
                  <p className="fineprint">
                    {t('Acknowledge the case before assigning or escalating.')}
                  </p>
                )}
                {canMove(data.status, 'responder_assigned') && (
                  <form
                    className="sos-desk-form"
                    onSubmit={submit(
                      () =>
                        void act(
                          'assignments',
                          { responderId },
                          t('Responder assigned (drill: nobody is contacted).'),
                          () => setResponderId(''),
                        ),
                    )}
                  >
                    <label className="field">
                      <span>{t('Responder (sample directory)')}</span>
                      <select
                        value={responderId}
                        required
                        onChange={(e) => setResponderId(e.target.value)}
                      >
                        <option value="">{t('Choose a responder')}</option>
                        {[...data.responders]
                          .sort(
                            (a, b) => Number(b.area === data.area) - Number(a.area === data.area),
                          )
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name} · {responderKindLabel(r.kind)} · {areaLabel(r.area)}
                            </option>
                          ))}
                      </select>
                    </label>
                    <button className="button secondary" disabled={working || !responderId}>
                      {data.responder ? t('Reassign responder') : t('Assign responder')}
                    </button>
                  </form>
                )}
                {canMove(data.status, 'escalated') && (
                  <form
                    className="sos-desk-form"
                    onSubmit={submit(
                      () =>
                        void act('escalate', { reason }, t('Case escalated.'), () => setReason('')),
                    )}
                  >
                    <label className="field">
                      <span>{t('Escalation reason')}</span>
                      <textarea
                        value={reason}
                        rows={2}
                        minLength={10}
                        maxLength={1000}
                        required
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </label>
                    <button
                      className="button secondary"
                      disabled={working || reason.trim().length < 10}
                    >
                      {t('Escalate')}
                    </button>
                  </form>
                )}
                {canMove(data.status, 'resolved') && (
                  <form
                    className="sos-desk-form"
                    onSubmit={submit(
                      () =>
                        void act(
                          'resolve',
                          resolution.trim() ? { note: resolution.trim() } : {},
                          t('Case resolved.'),
                          () => setResolution(''),
                        ),
                    )}
                  >
                    <label className="field">
                      <span>{t('Resolution note (optional)')}</span>
                      <textarea
                        value={resolution}
                        rows={2}
                        maxLength={1000}
                        onChange={(e) => setResolution(e.target.value)}
                      />
                    </label>
                    <button className="button secondary" disabled={working}>
                      {t('Resolve')}
                    </button>
                  </form>
                )}
              </section>
            </div>
            <section className="panel sos-desk-column" aria-labelledby="sos-log-heading">
              <h2 id="sos-log-heading">{t('Case log')}</h2>
              {data.status !== 'resolved' && (
                <form
                  className="sos-desk-form"
                  onSubmit={submit(
                    () =>
                      void act('notes', { note: note.trim() }, t('Note added.'), () => setNote('')),
                  )}
                >
                  <label className="field">
                    <span>{t('Add a log note')}</span>
                    <textarea
                      value={note}
                      rows={3}
                      maxLength={1000}
                      required
                      aria-describedby={noteHint}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  <p id={noteHint} className="fineprint">
                    {t(
                      'Sealed at rest and never copied to the audit trail. Do not type document numbers, dates of birth or contact details.',
                    )}
                  </p>
                  <button className="button secondary" disabled={working || !note.trim()}>
                    {t('Add note')}
                  </button>
                </form>
              )}
              <ol className="sos-desk-log">
                {data.log.map((entry) => (
                  <li key={entry.id}>
                    <p>
                      <strong>{logLabel(entry.kind)}</strong>
                      {entry.responder && <> · {entry.responder}</>} ·{' '}
                      <span className="muted">
                        {entry.actor} ·{' '}
                        <time dateTime={entry.createdAt}>{when(entry.createdAt)}</time>
                      </span>
                    </p>
                    {entry.note && <p className="sos-desk-note">{entry.note}</p>}
                  </li>
                ))}
              </ol>
            </section>
          </div>
        </>
      )}
    </>
  );
}
