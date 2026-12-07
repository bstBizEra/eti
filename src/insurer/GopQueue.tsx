// Insurer side of the guarantee of payment (ADR-042, flag `gop`). A lazy chunk: the queue of
// submitted requests with decision timers, a decision with limit and reason, an information
// request and synthetic invoice reconciliation. Every outcome is a DEMONSTRATION: it is not a
// real guarantee, it moves no money and it binds no cover.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, date, type Me } from '../lib';
import { ErrorBox, Field } from '../components';
import { t } from '../i18n';
import { gopLimits, type GopDecisionStatus, type GopList, type GopRequest } from '../../shared/gop';
import { noteProblem } from '../../shared/hospital';
import {
  GopNotice,
  SlaTimer,
  categoryLabels,
  decisionLabels,
  decisionTone,
  documentLabels,
  eventLabels,
  invoiceLabels,
  requestLabels,
  stamp,
  tierLabels,
  urgencyLabels,
  amountText,
  gopAmount,
  useServerClock,
} from '../gop/gopUi';
import { parseAmount } from '../../shared/money';
import { FxHint } from '../ui/Money';

type Outcome = Exclude<GopDecisionStatus, 'pending'>;
const outcomes: Outcome[] = ['approved', 'partially_approved', 'declined'];
const asError = (cause: unknown) =>
  cause instanceof ApiError ? cause : new ApiError(0, t('Request failed.'));
const toMinor = (text: string, currency: string) => parseAmount(text, currency);
const awaiting = (g: GopRequest) =>
  g.decisionStatus === 'pending' && ['submitted', 'resubmitted'].includes(g.requestStatus);

function DecisionForm({
  me,
  gop,
  onDone,
}: {
  me: Me;
  gop: GopRequest;
  onDone: (g: GopRequest) => void;
}) {
  const [outcome, setOutcome] = useState<Outcome>('approved');
  const [limit, setLimit] = useState(amountText(gop.estimatedCostMinor, gop.currency));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const minor = toMinor(limit, gop.currency);
  const problem = reason.trim() ? noteProblem(reason.trim()) : null;
  const needsReason = outcome !== 'approved';
  const valid =
    !problem &&
    (!needsReason || reason.trim().length >= 5) &&
    (outcome === 'declined' ||
      (minor !== null &&
        (outcome === 'approved'
          ? minor >= gop.estimatedCostMinor
          : minor > 0 && minor < gop.estimatedCostMinor)));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(
        await api<GopRequest>(`/insurer/gop/${gop.id}/decision`, me, 'POST', {
          outcome,
          ...(outcome !== 'declined' ? { approvedLimitMinor: minor } : {}),
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        }),
      );
    } catch (cause) {
      setError(asError(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="gop-form" onSubmit={(e) => void submit(e)} noValidate>
      <h3>{t('Decide (demonstration)')}</h3>
      <ErrorBox error={error} clear={() => setError(null)} />
      <fieldset>
        <legend>{t('Outcome')}</legend>
        {outcomes.map((o) => (
          <label key={o} className="choice">
            <input
              type="radio"
              name={`outcome-${gop.id}`}
              value={o}
              checked={outcome === o}
              onChange={() => setOutcome(o)}
            />{' '}
            {t(decisionLabels[o])}
          </label>
        ))}
      </fieldset>
      {outcome !== 'declined' && (
        <Field
          label={`${t('Approved limit')} (${gop.currency})`}
          hint={
            outcome === 'approved'
              ? t('At least the estimate of {amount}.').replace(
                  '{amount}',
                  gopAmount(gop.estimatedCostMinor, gop.currency),
                )
              : t('Below the estimate of {amount}.').replace(
                  '{amount}',
                  gopAmount(gop.estimatedCostMinor, gop.currency),
                )
          }
        >
          <input
            inputMode={gop.currency === 'LAK' ? 'numeric' : 'decimal'}
            autoComplete="off"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
          />
        </Field>
      )}
      <Field
        label={needsReason ? t('Reason') : t('Reason (optional)')}
        hint={t('Policy terms only. No names, identity or medical details.')}
      >
        <textarea
          rows={2}
          maxLength={gopLimits.reasonMax}
          value={reason}
          aria-invalid={problem ? true : undefined}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      {problem && (
        <p className="gop-field-error" role="alert">
          {t('Remove identity and medical details from the reason.')}
        </p>
      )}
      <button className="button primary" disabled={busy || !valid}>
        {busy ? t('Saving…') : t('Record decision')}
      </button>
    </form>
  );
}

function InfoForm({
  me,
  gop,
  onDone,
}: {
  me: Me;
  gop: GopRequest;
  onDone: (g: GopRequest) => void;
}) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const problem = message.trim() && noteProblem(message.trim()) === 'NOTE_IDENTITY';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(
        await api<GopRequest>(`/insurer/gop/${gop.id}/info-request`, me, 'POST', {
          message: message.trim(),
        }),
      );
    } catch (cause) {
      setError(asError(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="gop-form" onSubmit={(e) => void submit(e)} noValidate>
      <h3>{t('Ask the hospital for information')}</h3>
      <ErrorBox error={error} clear={() => setError(null)} />
      <Field
        label={t('Question')}
        hint={t('The decision timer pauses until the hospital replies.')}
      >
        <textarea
          rows={2}
          maxLength={gopLimits.messageMax}
          value={message}
          aria-invalid={problem ? true : undefined}
          onChange={(e) => setMessage(e.target.value)}
        />
      </Field>
      {problem && (
        <p className="gop-field-error" role="alert">
          {t('Remove names, document numbers, dates of birth and contact details from the text.')}
        </p>
      )}
      <button
        className="button secondary"
        disabled={busy || message.trim().length < 2 || !!problem}
      >
        {busy ? t('Saving…') : t('Request information')}
      </button>
    </form>
  );
}

function Detail({
  me,
  gop,
  now,
  onChange,
}: {
  me: Me;
  gop: GopRequest;
  now: number;
  onChange: (g: GopRequest) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => heading.current?.focus(), [gop.id]);
  const reconcile = async () => {
    setError(null);
    try {
      onChange(await api<GopRequest>(`/insurer/gop/${gop.id}/reconcile`, me, 'POST', {}));
    } catch (cause) {
      setError(asError(cause));
    }
  };
  return (
    <section className="gop-card panel" aria-labelledby="gop-detail-title">
      <h2 id="gop-detail-title" ref={heading} tabIndex={-1}>
        {gop.reference} · {gop.facility.nameEn}
      </h2>
      <SlaTimer gop={gop} now={now} />
      <div className="gop-tracks">
        <span className="badge neutral">
          <span />
          {t(requestLabels[gop.requestStatus])}
        </span>
        <span className={`badge ${decisionTone(gop.decisionStatus)}`}>
          <span />
          {t(decisionLabels[gop.decisionStatus])}
        </span>
        <span className="badge neutral">
          <span />
          {t(invoiceLabels[gop.invoiceStatus])}
        </span>
      </div>
      <dl className="gop-facts">
        <div>
          <dt>{t('Admission')}</dt>
          <dd>
            {date(gop.admissionDate)} · {t(urgencyLabels[gop.urgency])}
          </dd>
        </div>
        <div>
          <dt>{t('Category')}</dt>
          <dd>{t(categoryLabels[gop.category])}</dd>
        </div>
        <div>
          <dt>{t('Estimated cost')}</dt>
          <dd>
            {gopAmount(gop.estimatedCostMinor, gop.currency)}
            <FxHint minor={gop.estimatedCostMinor} currency={gop.currency} only={['USD']} />
          </dd>
        </div>
        {gop.reviewTier && (
          <div>
            <dt>{t('Review tier')}</dt>
            <dd>{t(tierLabels[gop.reviewTier])}</dd>
          </div>
        )}
        {gop.approvedLimitMinor !== null && (
          <div>
            <dt>{t('Approved limit (demo)')}</dt>
            <dd>{gopAmount(gop.approvedLimitMinor, gop.currency)}</dd>
          </div>
        )}
        {gop.decisionReason && (
          <div>
            <dt>{t('Reason')}</dt>
            <dd>{gop.decisionReason}</dd>
          </div>
        )}
        {gop.invoiceAmountMinor !== null && (
          <div>
            <dt>{t('Invoice total')}</dt>
            <dd>
              {gopAmount(gop.invoiceAmountMinor, gop.currency)} · {t('discharged')}{' '}
              {date(gop.dischargeDate!)}
            </dd>
          </div>
        )}
        {gop.reconciledAmountMinor !== null && (
          <div>
            <dt>{t('Reconciled amount (synthetic, not paid)')}</dt>
            <dd>{gopAmount(gop.reconciledAmountMinor, gop.currency)}</dd>
          </div>
        )}
      </dl>
      <p className="traveller-note">
        {t('Documents')}:{' '}
        {gop.documents.length
          ? gop.documents
              .map(
                (d) =>
                  `${t(documentLabels[d.kind])}${d.referenceLabel ? ` (${d.referenceLabel})` : ''}${d.mediaType ? ' · ' + t('file held by the hospital') : ''}`,
              )
              .join(', ')
          : t('none')}
      </p>
      <details>
        <summary>{t('History')}</summary>
        <ol className="gop-events">
          {gop.events.map((e) => (
            <li key={e.id}>
              {stamp(e.createdAt)} · {t(eventLabels[e.kind])}
              {e.message && <span className="gop-message">“{e.message}”</span>}
            </li>
          ))}
        </ol>
      </details>
      <ErrorBox error={error} clear={() => setError(null)} />
      {awaiting(gop) && (
        <>
          <DecisionForm key={'d' + gop.id} me={me} gop={gop} onDone={onChange} />
          <InfoForm key={'i' + gop.id} me={me} gop={gop} onDone={onChange} />
        </>
      )}
      {gop.invoiceStatus === 'invoice_uploaded' && (
        <button className="button primary" onClick={() => void reconcile()}>
          {t('Reconcile invoice (synthetic)')}
        </button>
      )}
    </section>
  );
}

/** The insurer's guarantee queue: open requests first, earliest deadline first. */
export function InsurerGopQueue({ me }: { me: Me }) {
  const [data, setData] = useState<GopList | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<ApiError | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const now = useServerClock(offset);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const list = await api<GopList>('/insurer/gop', me, 'GET', undefined, signal);
        setOffset(Date.parse(list.serverTime) - Date.now());
        setData(list);
      } catch (cause) {
        if (!signal?.aborted) setError(asError(cause));
      }
    },
    [me],
  );
  useEffect(() => {
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [load]);
  const items = data?.items ?? [];
  const current = items.find((g) => g.id === selected) ?? null;
  const overdue = items.filter(
    (g) => awaiting(g) && g.sla.dueAt && Date.parse(g.sla.dueAt) < now,
  ).length;
  return (
    <section className="gop-section" aria-labelledby="gop-queue-title">
      <h2 id="gop-queue-title">{t('Guarantee of payment queue')}</h2>
      <GopNotice />
      <p className="traveller-note">
        {t('{open} awaiting a decision · {overdue} overdue')
          .replace('{open}', String(items.filter(awaiting).length))
          .replace('{overdue}', String(overdue))}
      </p>
      <ErrorBox error={error} clear={() => setError(null)} />
      {!data ? (
        <p className="panel" role="status">
          {t('Loading…')}
        </p>
      ) : !items.length ? (
        <p className="panel">{t('No guarantee requests for this insurer.')}</p>
      ) : (
        <div className="gop-split">
          <ul className="gop-list" aria-label={t('Guarantee requests')}>
            {items.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  className="gop-queue-item"
                  aria-current={g.id === selected ? 'true' : undefined}
                  onClick={() => setSelected(g.id)}
                >
                  <strong>
                    {g.reference} · {gopAmount(g.estimatedCostMinor, g.currency)}
                  </strong>
                  <span>
                    {g.facility.nameEn} · {t(urgencyLabels[g.urgency])}
                  </span>
                  <span className="gop-tracks">
                    <span className={`badge ${decisionTone(g.decisionStatus)}`}>
                      <span />
                      {t(decisionLabels[g.decisionStatus])}
                    </span>
                  </span>
                  <SlaTimer gop={g} now={now} />
                </button>
              </li>
            ))}
          </ul>
          {current ? (
            <Detail
              me={me}
              gop={current}
              now={now}
              onChange={(g) =>
                setData((d) => d && { ...d, items: d.items.map((x) => (x.id === g.id ? g : x)) })
              }
            />
          ) : (
            <p className="panel">{t('Choose a request to see its details.')}</p>
          )}
        </div>
      )}
    </section>
  );
}
