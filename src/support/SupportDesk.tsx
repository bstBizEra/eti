// Support desk (ADR-045) inside the admin console, for eTravel operations admin and staff when
// `support.desk` is on. Its own lazy chunk. Desktop-first; the detail view stacks into one
// column below 1100px. SLA targets are labelled synthetic constants; no staffed desk exists.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { api, ApiError, type Me } from '../lib';
import { ErrorBox, PageHeading } from '../components';
import { t } from '../i18n';
import {
  canMoveTicket,
  ticketCategories,
  ticketLimits,
  ticketStatuses,
  type DeskQueue,
  type DeskTicketDetail,
  type SlaClock,
  type TicketStatus,
} from '../../shared/support';
import {
  categoryLabel,
  deskStatusLabel,
  duration,
  kindLabel,
  linkKindLabel,
  statusTone,
  when,
} from './labels';
import { SupportNotice } from './Tickets';
import './support.css';

function Tag({ tone, children }: { tone: string; children: string }) {
  return (
    <span className={`badge ${tone}`}>
      <span />
      {children}
    </span>
  );
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** One SLA clock as text: "Due in 3 h 5 min", "Overdue by 20 min", "Met", "Missed". */
function Clock({ clock, now }: { clock: SlaClock; now: number }) {
  if (clock.state === 'met') return <Tag tone="success">{t('Met')}</Tag>;
  if (clock.state === 'breached') return <Tag tone="danger">{t('Missed')}</Tag>;
  const left = Date.parse(clock.dueAt) - now;
  return (
    <time dateTime={clock.dueAt} title={when(clock.dueAt)} className={left < 0 ? 'overdue' : ''}>
      {left < 0
        ? t('Overdue by {time}').replace('{time}', duration(left))
        : t('Due in {time}').replace('{time}', duration(left))}
    </time>
  );
}

export function SupportDesk({ me, route }: { me: Me; route: string }) {
  return (
    <div className="support-desk">
      <SupportNotice />
      {route.startsWith('support/') ? (
        <DeskTicket me={me} id={route.slice(8)} />
      ) : (
        <Queue me={me} />
      )}
    </div>
  );
}

function Queue({ me }: { me: Me }) {
  const [status, setStatus] = useState('active'),
    [category, setCategory] = useState(''),
    [routed, setRouted] = useState(''),
    [mine, setMine] = useState(false),
    [data, setData] = useState<DeskQueue | null>(null),
    [error, setError] = useState<ApiError | null>(null);
  const now = useNow();
  const query = new URLSearchParams({ status });
  if (category) query.set('category', category);
  if (routed) query.set('routed', routed);
  if (mine) query.set('mine', 'true');
  const path = '/support/desk/tickets?' + query.toString();
  useEffect(() => {
    const abort = new AbortController();
    setError(null);
    api<DeskQueue>(path, me, 'GET', undefined, abort.signal)
      .then(setData)
      .catch((e) => !abort.signal.aborted && setError(e as ApiError));
    return () => abort.abort();
  }, [path, me.userId, me.tenantId]);
  return (
    <>
      <PageHeading
        eyebrow={t('SUPPORT DESK')}
        title={t('Support queue')}
        subtitle={t(
          'Tickets from travellers and agencies, the nearest SLA target first. Targets are synthetic placeholders.',
        )}
      />
      <ErrorBox error={error} clear={() => setError(null)} />
      <section className="panel admin-table-panel" aria-labelledby="support-queue-heading">
        <div className="support-desk-head">
          <h2 id="support-queue-heading">{t('Tickets')}</h2>
          <div className="support-desk-filters">
            <label className="field">
              <span>{t('Status')}</span>
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="active">{t('Not resolved')}</option>
                <option value="all">{t('All statuses')}</option>
                {ticketStatuses.map((s) => (
                  <option key={s} value={s}>
                    {deskStatusLabel(s)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t('Topic')}</span>
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">{t('All topics')}</option>
                {ticketCategories.map((c) => (
                  <option key={c} value={c}>
                    {categoryLabel(c)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t('Routed')}</span>
              <select value={routed} onChange={(e) => setRouted(e.target.value)}>
                <option value="">{t('All')}</option>
                <option value="etravel">{t('eTravel only')}</option>
                <option value="insurer">{t('Also sent to insurer')}</option>
              </select>
            </label>
            <label className="support-check">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
              <span>{t('Assigned to me')}</span>
            </label>
          </div>
        </div>
        {!data && !error && <p role="status">{t('Loading…')}</p>}
        {data && data.items.length === 0 && <p>{t('No tickets match these filters.')}</p>}
        {data && data.items.length > 0 && (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('Support tickets table')}
          >
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">{t('Ticket')}</th>
                  <th scope="col">{t('Status')}</th>
                  <th scope="col">{t('Topic')}</th>
                  <th scope="col">{t('From')}</th>
                  <th scope="col">{t('First response')}</th>
                  <th scope="col">{t('Resolution')}</th>
                  <th scope="col">{t('Assignee')}</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <a href={`#support/${item.id}`}>{item.reference}</a>
                      {item.routedTo === 'insurer' && (
                        <>
                          {' '}
                          <Tag tone="demo">{t('Insurer notified')}</Tag>
                        </>
                      )}
                    </td>
                    <td>
                      <Tag tone={statusTone(item.status)}>{deskStatusLabel(item.status)}</Tag>
                    </td>
                    <td>
                      {categoryLabel(item.category)}
                      {item.kind !== 'support' && (
                        <span className="muted"> · {kindLabel(item.kind)}</span>
                      )}
                    </td>
                    <td>{item.requesterSide === 'agency' ? t('Agency') : t('Traveller')}</td>
                    <td>
                      <Clock clock={item.sla.firstResponse} now={now} />
                    </td>
                    <td>
                      <Clock clock={item.sla.resolution} now={now} />
                    </td>
                    <td>{item.assignee ? item.assignee.name : t('Unassigned')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

const moveLabel: Partial<Record<TicketStatus, string>> = {
  waiting_on_requester: 'Mark waiting on requester',
  resolved: 'Resolve',
  closed: 'Close',
};

function DeskTicket({ me, id }: { me: Me; id: string }) {
  const [data, setData] = useState<DeskTicketDetail | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [reply, setReply] = useState(''),
    [wait, setWait] = useState(false),
    [note, setNote] = useState(''),
    [working, setWorking] = useState(false),
    [notice, setNotice] = useState('');
  const now = useNow();
  const ids = { reply: useId(), note: useId(), noteHint: useId() };
  useEffect(() => {
    api<DeskTicketDetail>(`/support/desk/tickets/${id}`, me)
      .then(setData)
      .catch((e) => setError(e as ApiError));
  }, [id, me.userId, me.tenantId]);
  async function act(path: string, body: unknown, done: string, reset?: () => void) {
    setWorking(true);
    setNotice('');
    try {
      setData(await api<DeskTicketDetail>(`/support/desk/tickets/${id}/${path}`, me, 'POST', body));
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
  // The ticket carries its own reopen window (ADR-083), copied from Settings when it opened.
  const reopenable =
    data?.status === 'resolved' &&
    !!data.reopenableUntil &&
    now <= Date.parse(data.reopenableUntil);
  return (
    <>
      <p>
        <a href="#support">← {t('Back to support queue')}</a>
      </p>
      <ErrorBox error={error} clear={() => setError(null)} />
      {!data && !error && <p role="status">{t('Loading…')}</p>}
      {data && (
        <>
          <PageHeading
            eyebrow={t('SUPPORT DESK')}
            title={data.reference}
            subtitle={`${categoryLabel(data.category)} · ${kindLabel(data.kind)}`}
          />
          <p className="admin-notice" role="status">
            {notice}
          </p>
          <div className="support-desk-grid">
            <div className="support-desk-column">
              <section className="panel" aria-labelledby="support-ticket-facts">
                <h2 id="support-ticket-facts">{t('Ticket')}</h2>
                <dl className="admin-facts">
                  <div>
                    <dt>{t('Status')}</dt>
                    <dd>
                      <Tag tone={statusTone(data.status)}>{deskStatusLabel(data.status)}</Tag>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('From')}</dt>
                    <dd>{data.requesterSide === 'agency' ? t('Agency') : t('Traveller')}</dd>
                  </div>
                  <div>
                    <dt>{t('Linked to')}</dt>
                    <dd>
                      {data.link
                        ? `${linkKindLabel(data.link.kind)} · ${data.link.reference}${
                            data.link.caseReference &&
                            data.link.caseReference !== data.link.reference
                              ? ` · ${data.link.caseReference}`
                              : ''
                          }`
                        : t('None')}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('First response')}</dt>
                    <dd>
                      <Clock clock={data.sla.firstResponse} now={now} />
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Resolution')}</dt>
                    <dd>
                      <Clock clock={data.sla.resolution} now={now} />
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Assignee')}</dt>
                    <dd>{data.assignee ? data.assignee.name : t('Unassigned')}</dd>
                  </div>
                </dl>
                <p className="fineprint">
                  {t(
                    'SLA targets: synthetic placeholder version {version}, wall-clock hours.',
                  ).replace('{version}', data.sla.version)}
                </p>
              </section>
              {data.routedTo === 'insurer' && (
                <section className="panel support-routing" aria-labelledby="support-routing">
                  <h2 id="support-routing">{t('Routing note')}</h2>
                  <p>
                    {t(
                      'This dispute concerns an insurer decision. The case insurer received a read-only complaint item (reference, topic and linked item only, no messages). eTravel keeps the ticket; the decision is not reopened here.',
                    )}
                  </p>
                  {data.formalPath === 'claim_appeal_available' && (
                    <p>
                      {t(
                        'The traveller can still appeal this claim decision in Claims; that appeal is the formal path.',
                      )}
                    </p>
                  )}
                  {data.formalPath === 'claim_appeal_open' && (
                    <p>{t('A claim appeal is open with the insurer; it is the formal path.')}</p>
                  )}
                </section>
              )}
              <section className="panel" aria-labelledby="support-desk-actions">
                <h2 id="support-desk-actions">{t('Desk actions')}</h2>
                {data.status === 'closed' && <p>{t('This ticket is closed.')}</p>}
                <div className="support-actions">
                  {data.status !== 'closed' && !data.assignedToMe && (
                    <button
                      className="button primary"
                      disabled={working}
                      onClick={() => void act('assign', {}, t('Assigned to you.'))}
                    >
                      {t('Assign to me')}
                    </button>
                  )}
                  {(['waiting_on_requester', 'resolved', 'closed'] as const)
                    .filter((s) => canMoveTicket(data.status, s))
                    .map((s) => (
                      <button
                        key={s}
                        className="button secondary"
                        disabled={working}
                        onClick={() => void act('status', { status: s }, t('Status changed.'))}
                      >
                        {t(moveLabel[s]!)}
                      </button>
                    ))}
                  {reopenable && (
                    <button
                      className="button secondary"
                      disabled={working}
                      onClick={() => void act('status', { status: 'open' }, t('Ticket reopened.'))}
                    >
                      {t('Reopen')}
                    </button>
                  )}
                </div>
              </section>
            </div>
            <div className="support-desk-column">
              <section className="panel support-thread" aria-labelledby="support-desk-thread">
                <h2 id="support-desk-thread">{t('Messages')}</h2>
                <ol>
                  {data.messages.map((m) => (
                    <li
                      key={m.id}
                      className={
                        m.internal ? 'internal' : m.side === 'desk' ? 'from-desk' : 'from-requester'
                      }
                    >
                      <p className="support-meta">
                        {m.internal && <Lock size={14} aria-hidden="true" />}{' '}
                        <strong>
                          {m.internal
                            ? t('Internal note')
                            : m.side === 'desk'
                              ? t('Desk reply')
                              : t('Requester')}
                        </strong>
                        {m.author && <> · {m.author}</>} ·{' '}
                        <time dateTime={m.createdAt}>{when(m.createdAt)}</time>
                      </p>
                      <p className="support-body">{m.message}</p>
                      {m.attachment && (
                        <p className="support-meta">
                          {t('Attachment (metadata only)')} · {m.attachment.mediaType}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
              {!['resolved', 'closed'].includes(data.status) && (
                <form
                  className="panel support-form"
                  onSubmit={submit(
                    () =>
                      void act(
                        'reply',
                        { message: reply.trim(), waitOnRequester: wait },
                        t('Reply sent.'),
                        () => {
                          setReply('');
                          setWait(false);
                        },
                      ),
                  )}
                >
                  <div className="field">
                    <label htmlFor={ids.reply}>{t('Reply to requester')}</label>
                    <textarea
                      id={ids.reply}
                      rows={4}
                      required
                      minLength={ticketLimits.messageMin}
                      maxLength={ticketLimits.messageMax}
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                    />
                  </div>
                  <label className="support-check">
                    <input
                      type="checkbox"
                      checked={wait}
                      onChange={(e) => setWait(e.target.checked)}
                    />
                    <span>{t('Wait for the requester’s answer')}</span>
                  </label>
                  <button className="button primary" disabled={working}>
                    {t('Send reply')}
                  </button>
                </form>
              )}
              {data.status !== 'closed' && (
                <form
                  className="panel support-form"
                  onSubmit={submit(
                    () =>
                      void act('notes', { note: note.trim() }, t('Note added.'), () => setNote('')),
                  )}
                >
                  <div className="field">
                    <label htmlFor={ids.note}>{t('Internal note')}</label>
                    <textarea
                      id={ids.note}
                      rows={3}
                      required
                      minLength={ticketLimits.messageMin}
                      maxLength={ticketLimits.messageMax}
                      aria-describedby={ids.noteHint}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                    <small id={ids.noteHint}>
                      {t(
                        'Visible to desk staff only, never to the requester or an insurer. Sealed at rest and kept out of the audit trail.',
                      )}
                    </small>
                  </div>
                  <button className="button secondary" disabled={working}>
                    {t('Add internal note')}
                  </button>
                </form>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
