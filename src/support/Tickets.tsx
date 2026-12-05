// Support tickets for travellers (/app, `#support`) and agency members (/agency, `#support`)
// (ADR-045). Its own lazy chunk and stylesheet, loaded only while `support.desk` is on.
// Phone-first: one column, wraps at 320px. A ticket never changes a refund, claim or GOP.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Inbox, MessageSquarePlus, Paperclip, TriangleAlert } from 'lucide-react';
import { api, ApiError, type Me } from '../lib';
import { t } from '../i18n';
import {
  ticketCategories,
  ticketLimits,
  type LinkOption,
  type TicketCategory,
  type TicketDetail,
  type TicketSummary,
} from '../../shared/support';
import { categoryLabel, kindLabel, linkKindLabel, statusLabel, statusTone, when } from './labels';
import './support.css';

type Variant = 'traveller' | 'agency';

/** Shown on every support screen: what this is and is not. */
export function SupportNotice() {
  return (
    <div className="support-notice" role="note">
      <TriangleAlert size={20} aria-hidden="true" />
      <p>
        <strong>{t('Synthetic, no real payment or cover.')}</strong>{' '}
        {t(
          'There is no staffed support desk yet; tickets are answered by the pilot team while testing. Not for emergencies.',
        )}
      </p>
    </div>
  );
}

function Tag({ tone, children }: { tone: string; children: string }) {
  return (
    <span className={`badge ${tone}`}>
      <span />
      {children}
    </span>
  );
}

function errorOf(e: unknown) {
  return e instanceof ApiError ? e : new ApiError(0, t('Request failed.'));
}
function Problem({ error }: { error: ApiError | null }) {
  if (!error) return null;
  return (
    <div className="error-banner" role="alert">
      <strong>{error.message}</strong>
    </div>
  );
}

export function SupportTickets({
  me,
  route,
  variant,
}: {
  me: Me;
  route: string;
  variant: Variant;
}) {
  const id = route.startsWith('support/') ? route.slice(8) : '';
  return (
    <div className={`support support-${variant}`}>
      {id ? (
        <TicketView key={id} me={me} id={id} variant={variant} />
      ) : (
        <TicketHome me={me} variant={variant} />
      )}
    </div>
  );
}

function TicketHome({ me, variant }: { me: Me; variant: Variant }) {
  const [items, setItems] = useState<TicketSummary[] | null>(null),
    [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    api<{ items: TicketSummary[] }>('/support/tickets', me)
      .then((r) => setItems(r.items))
      .catch((e) => setError(errorOf(e)));
  }, [me.userId, me.tenantId]);
  return (
    <>
      {variant === 'traveller' && (
        <a className="back-link" href="#help">
          {t('Back to help')}
        </a>
      )}
      <h1>{t('Support tickets')}</h1>
      <SupportNotice />
      <Problem error={error} />
      <NewTicket me={me} variant={variant} />
      <section className="support-list" aria-labelledby="support-list-title">
        <h2 id="support-list-title">
          {variant === 'agency' ? t('Agency tickets') : t('Your tickets')}
        </h2>
        {items === null && !error ? (
          <p role="status">{t('Loading…')}</p>
        ) : items && items.length ? (
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <a href={`#support/${item.id}`}>
                  <strong>{item.reference}</strong>
                  <span>
                    {categoryLabel(item.category)}
                    {item.link ? ` · ${item.link.reference}` : ''}
                  </span>
                </a>
                <Tag tone={statusTone(item.status)}>{statusLabel(item.status)}</Tag>
              </li>
            ))}
          </ul>
        ) : (
          <div className="support-empty">
            <Inbox size={28} aria-hidden="true" />
            <p>{t('No tickets yet. Tickets you open appear here.')}</p>
          </div>
        )}
      </section>
    </>
  );
}

function NewTicket({ me, variant }: { me: Me; variant: Variant }) {
  const ids = { category: useId(), link: useId(), message: useId(), hint: useId() };
  const [links, setLinks] = useState<LinkOption[]>([]),
    [category, setCategory] = useState<TicketCategory | ''>(''),
    [link, setLink] = useState(''),
    [review, setReview] = useState(false),
    [message, setMessage] = useState(''),
    [sending, setSending] = useState(false),
    [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    api<{ items: LinkOption[] }>('/support/linkable', me)
      .then((r) => setLinks(r.items))
      .catch(() => setLinks([]));
  }, [me.userId, me.tenantId]);
  const chosen = links.find((l) => `${l.kind}:${l.id}` === link) ?? null;
  const canReview = chosen?.kind === 'refund' && chosen.decided;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    setError(null);
    try {
      const created =
        canReview && review
          ? await api<TicketDetail>('/support/refund-review', me, 'POST', {
              refundId: chosen!.id,
              message: message.trim(),
            })
          : await api<TicketDetail>('/support/tickets', me, 'POST', {
              category,
              message: message.trim(),
              ...(chosen ? { link: { kind: chosen.kind, id: chosen.id } } : {}),
            });
      window.location.hash = `#support/${created.id}`;
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setSending(false);
    }
  };
  return (
    <section className="panel support-new" aria-labelledby="support-new-title">
      <h2 id="support-new-title">
        <MessageSquarePlus size={20} aria-hidden="true" /> {t('Open a ticket')}
      </h2>
      <Problem error={error} />
      <form className="support-form" onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor={ids.category}>{t('Topic')}</label>
          <select
            id={ids.category}
            required={!(canReview && review)}
            value={category}
            onChange={(e) => setCategory(e.target.value as TicketCategory)}
          >
            <option value="" disabled>
              {t('Choose a topic')}
            </option>
            {ticketCategories.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={ids.link}>{t('About (optional)')}</label>
          <select
            id={ids.link}
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              setReview(false);
            }}
          >
            <option value="">{t('Nothing specific')}</option>
            {links.map((l) => (
              <option key={`${l.kind}:${l.id}`} value={`${l.kind}:${l.id}`}>
                {linkKindLabel(l.kind)} · {l.reference}
                {l.decided ? ` · ${t('insurer decided')}` : ''}
              </option>
            ))}
          </select>
          <small>
            {variant === 'agency'
              ? t('Only your agency’s trips and refund requests can be linked.')
              : t('Only your own trips, refunds, claims and guarantees of payment can be linked.')}
          </small>
        </div>
        {chosen?.decided && (
          <p className="support-hint">
            {t(
              'A complaint about this decision is also sent to the insurer that made it, as a received complaint. It does not change the decision.',
            )}
          </p>
        )}
        {chosen?.formalPath === 'claim_appeal_available' && (
          <p className="support-hint">
            {t(
              'To challenge a claim decision formally, appeal it in Claims. This ticket does not reopen the claim.',
            )}{' '}
            <a href="#claims">{t('Open Claims')}</a>
          </p>
        )}
        {chosen?.formalPath === 'claim_appeal_open' && (
          <p className="support-hint">
            {t('Your appeal on this claim is with the insurer. This ticket does not change it.')}
          </p>
        )}
        {canReview && (
          <label className="support-check">
            <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} />
            <span>{t('Ask the insurer to review this refund decision')}</span>
          </label>
        )}
        <div className="field">
          <label htmlFor={ids.message}>{t('Message')}</label>
          <textarea
            id={ids.message}
            required
            rows={5}
            minLength={ticketLimits.messageMin}
            maxLength={ticketLimits.messageMax}
            aria-describedby={ids.hint}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <small id={ids.hint}>
            {t('Do not include passport numbers, card numbers or medical details.')}
          </small>
        </div>
        <button className="button primary full" disabled={sending}>
          {sending ? t('Sending…') : t('Open ticket')}
        </button>
      </form>
    </section>
  );
}

async function uploadFile(me: Me, file: File) {
  const response = await fetch('/api/v1/uploads?purpose=supporting_document', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': file.type, 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId },
    body: file,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new ApiError(response.status, data?.error?.message ?? t('The file was not accepted.'));
  }
  return (await response.json()) as { id: string };
}

function TicketView({ me, id, variant }: { me: Me; id: string; variant: Variant }) {
  const [data, setData] = useState<TicketDetail | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [message, setMessage] = useState(''),
    [file, setFile] = useState<File | null>(null),
    [working, setWorking] = useState(false);
  const ids = { message: useId(), file: useId() };
  useEffect(() => {
    api<TicketDetail>(`/support/tickets/${id}`, me)
      .then(setData)
      .catch((e) => setError(errorOf(e)));
  }, [id, me.userId, me.tenantId]);
  async function act(run: () => Promise<TicketDetail>, reset?: () => void) {
    setWorking(true);
    setError(null);
    try {
      setData(await run());
      reset?.();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setWorking(false);
    }
  }
  const reply = (event: FormEvent) => {
    event.preventDefault();
    void act(
      async () => {
        const upload = file ? await uploadFile(me, file) : null;
        return api<TicketDetail>(`/support/tickets/${id}/messages`, me, 'POST', {
          message: message.trim(),
          ...(upload ? { uploadId: upload.id } : {}),
        });
      },
      () => {
        setMessage('');
        setFile(null);
      },
    );
  };
  const writable = data && ['new', 'open', 'waiting_on_requester'].includes(data.status);
  return (
    <>
      <a className="back-link" href="#support">
        {t('Back to tickets')}
      </a>
      <Problem error={error} />
      {!data && !error && <p role="status">{t('Loading…')}</p>}
      {data && (
        <>
          <h1>{data.reference}</h1>
          <SupportNotice />
          <section className="panel" aria-labelledby="support-facts">
            <h2 id="support-facts" className="visually-hidden">
              {t('Ticket')}
            </h2>
            <dl className="support-facts">
              <div>
                <dt>{t('Status')}</dt>
                <dd>
                  <Tag tone={statusTone(data.status)}>{statusLabel(data.status)}</Tag>
                </dd>
              </div>
              <div>
                <dt>{t('Topic')}</dt>
                <dd>
                  {categoryLabel(data.category)} · {kindLabel(data.kind)}
                </dd>
              </div>
              {data.link && (
                <div>
                  <dt>{linkKindLabel(data.link.kind)}</dt>
                  <dd>
                    {data.link.reference}
                    {data.link.caseReference && data.link.caseReference !== data.link.reference
                      ? ` · ${data.link.caseReference}`
                      : ''}
                  </dd>
                </div>
              )}
              <div>
                <dt>{t('Opened')}</dt>
                <dd>
                  <time dateTime={data.createdAt}>{when(data.createdAt)}</time>
                </dd>
              </div>
            </dl>
            {data.routedTo === 'insurer' && (
              <p className="support-hint">
                {t(
                  'The insurer that made this decision has been told a complaint was received. eTravel support keeps this ticket; the decision itself does not change here.',
                )}
              </p>
            )}
            {data.formalPath === 'claim_appeal_available' && (
              <p className="support-hint">
                {t(
                  'To challenge a claim decision formally, appeal it in Claims. This ticket does not reopen the claim.',
                )}{' '}
                {variant === 'traveller' && <a href="#claims">{t('Open Claims')}</a>}
              </p>
            )}
          </section>
          <section className="support-thread" aria-labelledby="support-thread-title">
            <h2 id="support-thread-title">{t('Messages')}</h2>
            <ol>
              {data.messages.map((m) => (
                <li key={m.id} className={m.side === 'desk' ? 'from-desk' : 'from-requester'}>
                  <p className="support-meta">
                    <strong>
                      {m.side === 'desk' ? t('eTravel support') : (m.author ?? t('You'))}
                    </strong>{' '}
                    · <time dateTime={m.createdAt}>{when(m.createdAt)}</time>
                  </p>
                  <p className="support-body">{m.message}</p>
                  {m.attachment && (
                    <p className="support-meta">
                      <Paperclip size={14} aria-hidden="true" /> {t('Attachment')} ·{' '}
                      {Math.max(1, Math.round(m.attachment.byteSize / 1024))} KB
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </section>
          {writable && (
            <form className="panel support-form" onSubmit={reply}>
              <div className="field">
                <label htmlFor={ids.message}>{t('Your reply')}</label>
                <textarea
                  id={ids.message}
                  rows={4}
                  required
                  minLength={ticketLimits.messageMin}
                  maxLength={ticketLimits.messageMax}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </div>
              {data.attachmentsEnabled ? (
                <div className="field">
                  <label htmlFor={ids.file}>{t('Attach a file (optional)')}</label>
                  <input
                    id={ids.file}
                    type="file"
                    accept="image/jpeg,image/png,application/pdf"
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                </div>
              ) : (
                <p className="fineprint">{t('Text only. Attachments are not available yet.')}</p>
              )}
              <button className="button primary full" disabled={working}>
                {t('Send reply')}
              </button>
            </form>
          )}
          {data.status === 'resolved' && (
            <div className="panel support-actions">
              <p>
                {data.reopenableUntil
                  ? t('Not solved? You can reopen this ticket until {date}.').replace(
                      '{date}',
                      when(data.reopenableUntil),
                    )
                  : null}
              </p>
              <button
                className="button secondary"
                disabled={working}
                onClick={() =>
                  void act(() => api<TicketDetail>(`/support/tickets/${id}/reopen`, me, 'POST', {}))
                }
              >
                {t('Reopen ticket')}
              </button>
              <button
                className="button primary"
                disabled={working}
                onClick={() =>
                  void act(() => api<TicketDetail>(`/support/tickets/${id}/close`, me, 'POST', {}))
                }
              >
                {t('Close ticket')}
              </button>
            </div>
          )}
          {data.status === 'closed' && <p>{t('This ticket is closed.')}</p>}
        </>
      )}
    </>
  );
}
