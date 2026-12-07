// Hospital side of the guarantee of payment (ADR-042, flag `gop` with `portal.hospital`).
// A lazy chunk: the request form after a found cover check, the list with decision timers,
// the reply to an information request, withdrawal, closing, and the post-discharge invoice.
// SYNTHETIC: an approval is never a real guarantee, and nothing here moves money.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { CircleCheck } from 'lucide-react';
import { api, ApiError, date, type Me } from '../lib';
import { ErrorBox, Field } from '../components';
import { isEnabled } from '../flags';
import { t } from '../i18n';
import { StateMessage } from '../traveller/StateMessage';
import {
  gopCategories,
  admissionWindow,
  gopDocumentKinds,
  gopLimits,
  gopUrgencies,
  type GopCategory,
  type GopDocumentKind,
  type GopList,
  type GopRequest,
  type GopUrgency,
} from '../../shared/gop';
import { noteProblem } from '../../shared/hospital';
import type { UploadItem } from '../../shared/contracts';
import type { GopClaimView } from '../../shared/claims';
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
  urgencyLabels,
  amountHint,
  amountText,
  gopAmount,
  useServerClock,
} from '../gop/gopUi';
import { parseAmount } from '../../shared/money';
import { FxHint } from '../ui/Money';

const laoToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Vientiane',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const laoDaysAgo = (days: number) => {
  const d = new Date(laoToday() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};
/** "15,000,000" kip (or "1200.50" on an older USD guarantee) → minor units, or null. */
const toMinor = (text: string, currency = 'LAK') => {
  const value = parseAmount(text, currency);
  if (value === null) return null;
  return currency !== 'LAK' || (value >= gopLimits.minMinor && value <= gopLimits.maxMinor)
    ? value
    : null;
};
const asError = (cause: unknown) =>
  cause instanceof ApiError ? cause : new ApiError(0, t('Request failed.'));

/** Uploads a file as a supporting document (ADR-023) when uploads are on; returns its id. */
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
  return ((await response.json()) as UploadItem).id;
}

type DocDraft = { kind: GopDocumentKind; label: string; file: File | null };
const emptyDoc = (kind: GopDocumentKind): DocDraft => ({ kind, label: '', file: null });

/** One document: kind, the hospital's own reference and, where uploads are on, a file. */
function DocumentFields({
  me,
  value,
  onChange,
  fixedKind,
}: {
  me: Me;
  value: DocDraft;
  onChange: (doc: DocDraft) => void;
  fixedKind?: boolean;
}) {
  const problem = value.label.trim() ? noteProblem(value.label.trim()) : null;
  return (
    <fieldset>
      <legend>{t('Document')}</legend>
      {!fixedKind && (
        <Field label={t('Document type')}>
          <select
            value={value.kind}
            onChange={(e) => onChange({ ...value, kind: e.target.value as GopDocumentKind })}
          >
            {gopDocumentKinds
              .filter((k) => k !== 'invoice')
              .map((k) => (
                <option key={k} value={k}>
                  {t(documentLabels[k])}
                </option>
              ))}
          </select>
        </Field>
      )}
      <Field
        label={t('Hospital document reference')}
        hint={t('Your own file number, such as ADM-0042. No names or medical details.')}
      >
        <input
          maxLength={gopLimits.labelMax}
          autoComplete="off"
          value={value.label}
          aria-invalid={problem ? true : undefined}
          onChange={(e) => onChange({ ...value, label: e.target.value })}
        />
      </Field>
      {problem && (
        <p className="gop-field-error" role="alert">
          {t(
            'Remove names, numbers that identify a person and medical details from the reference.',
          )}
        </p>
      )}
      {isEnabled(me, 'platform.uploads') && (
        <Field label={t('File (PDF, JPEG or PNG, optional)')}>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            onChange={(e) => onChange({ ...value, file: e.target.files?.[0] ?? null })}
          />
        </Field>
      )}
    </fieldset>
  );
}
const docProblem = (doc: DocDraft) => (doc.label.trim() ? noteProblem(doc.label.trim()) : null);

/** Turns a drafted document into the API shape (uploading its file first), or null if empty. */
async function documentPayload(me: Me, doc: DocDraft) {
  if (!doc.label.trim() && !doc.file) return null;
  const uploadId = doc.file ? await uploadFile(me, doc.file) : undefined;
  return {
    kind: doc.kind,
    ...(uploadId ? { uploadId } : {}),
    ...(doc.label.trim() ? { referenceLabel: doc.label.trim() } : {}),
  };
}

/** New request for the traveller a found check identified. */
export function GopRequestForm({
  me,
  checkId,
  trip,
  onCreated,
}: {
  me: Me;
  checkId: string;
  /** The checked trip's dates: an admission must fall inside them (UX test finding 3). */
  trip: { startDate: string; endDate: string } | null;
  onCreated: (gop: GopRequest) => void;
}) {
  const { minAdmission, maxAdmission } = admissionWindow(
    trip,
    laoToday(),
    laoDaysAgo(gopLimits.admissionPastDays),
  );
  const [admissionDate, setAdmissionDate] = useState(maxAdmission);
  const outsideTrip = admissionDate < minAdmission || admissionDate > maxAdmission;
  const [urgency, setUrgency] = useState<GopUrgency>('emergency');
  const [category, setCategory] = useState<GopCategory>('acute_illness');
  const [amount, setAmount] = useState('');
  const [doc, setDoc] = useState<DocDraft>(emptyDoc('admission_note'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<GopRequest | null>(null);
  const key = useRef(crypto.randomUUID());
  const minor = toMinor(amount);
  const blocked = !minor || !!docProblem(doc) || outsideTrip;
  const send = async (submit: boolean) => {
    if (blocked) return;
    setBusy(true);
    setError(null);
    try {
      const document = await documentPayload(me, doc);
      const gop = await api<GopRequest>('/hospital/gop', me, 'POST', {
        checkId,
        admissionDate,
        urgency,
        category,
        estimatedCostMinor: minor,
        documents: document ? [document] : [],
        submit,
        idempotencyKey: key.current,
      });
      setDone(gop);
      onCreated(gop);
    } catch (cause) {
      setError(asError(cause));
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <StateMessage
        tone="success"
        icon={<CircleCheck size={28} />}
        title={
          done.requestStatus === 'draft'
            ? t('Guarantee request saved as a draft')
            : t('Guarantee request sent to the insurer')
        }
        body={
          <p>
            {done.reference} · {t('Synthetic: not a real guarantee or payment')}
          </p>
        }
      />
    );
  return (
    <form
      className="gop-form panel"
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void send(true);
      }}
    >
      <h2>{t('Request a guarantee of payment')}</h2>
      <GopNotice />
      <ErrorBox error={error} clear={() => setError(null)} />
      <Field label={t('Admission date')}>
        <input
          type="date"
          required
          value={admissionDate}
          min={minAdmission}
          max={maxAdmission}
          aria-invalid={outsideTrip || undefined}
          onChange={(e) => setAdmissionDate(e.target.value)}
        />
      </Field>
      {outsideTrip && (
        <p className="gop-field-error" role="alert">
          {t('Choose an admission date inside the trip dates and the last 30 days.')}
        </p>
      )}
      <Field label={t('Admission type')}>
        <select value={urgency} onChange={(e) => setUrgency(e.target.value as GopUrgency)}>
          {gopUrgencies.map((u) => (
            <option key={u} value={u}>
              {t(urgencyLabels[u])}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label={t('Category')}
        hint={t('A broad category only. Do not type a diagnosis anywhere.')}
      >
        <select value={category} onChange={(e) => setCategory(e.target.value as GopCategory)}>
          {gopCategories.map((c) => (
            <option key={c} value={c}>
              {t(categoryLabels[c])}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('Estimated cost (LAK)')} hint={t(amountHint('LAK'))}>
        <input
          inputMode="numeric"
          required
          autoComplete="off"
          value={amount}
          aria-invalid={amount && !minor ? true : undefined}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      {minor ? <FxHint minor={minor} currency="LAK" /> : null}
      <DocumentFields me={me} value={doc} onChange={setDoc} />
      <div className="gop-actions">
        <button className="button primary" disabled={busy || blocked}>
          {busy ? t('Saving…') : t('Send to insurer')}
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={busy || blocked}
          onClick={() => void send(false)}
        >
          {t('Save draft')}
        </button>
      </div>
    </form>
  );
}

function ReplyForm({
  me,
  gop,
  onDone,
}: {
  me: Me;
  gop: GopRequest;
  onDone: (g: GopRequest) => void;
}) {
  const [message, setMessage] = useState('');
  const [doc, setDoc] = useState<DocDraft>(emptyDoc('cost_estimate'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const problem = message.trim() && noteProblem(message.trim()) === 'NOTE_IDENTITY';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const document = await documentPayload(me, doc);
      onDone(
        await api<GopRequest>(`/hospital/gop/${gop.id}/reply`, me, 'POST', {
          message: message.trim(),
          documents: document ? [document] : [],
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
      <h3>{t('Reply to the insurer')}</h3>
      <ErrorBox error={error} clear={() => setError(null)} />
      <Field label={t('Reply')} hint={t('No names, document numbers or contact details.')}>
        <textarea
          rows={3}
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
      <DocumentFields me={me} value={doc} onChange={setDoc} />
      <button
        className="button primary"
        disabled={busy || message.trim().length < 2 || !!problem || !!docProblem(doc)}
      >
        {busy ? t('Saving…') : t('Send reply')}
      </button>
    </form>
  );
}

function InvoiceForm({
  me,
  gop,
  onDone,
}: {
  me: Me;
  gop: GopRequest;
  onDone: (g: GopRequest) => void;
}) {
  const [dischargeDate, setDischargeDate] = useState(laoToday);
  const [amount, setAmount] = useState('');
  const [doc, setDoc] = useState<DocDraft>(emptyDoc('invoice'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const minor = toMinor(amount, gop.currency);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const document = await documentPayload(me, doc);
      onDone(
        await api<GopRequest>(`/hospital/gop/${gop.id}/invoice`, me, 'POST', {
          dischargeDate,
          invoiceAmountMinor: minor,
          document,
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
      <h3>{t('Send the invoice after discharge')}</h3>
      <ErrorBox error={error} clear={() => setError(null)} />
      <Field label={t('Discharge date')}>
        <input
          type="date"
          required
          value={dischargeDate}
          min={gop.admissionDate}
          max={laoToday()}
          onChange={(e) => setDischargeDate(e.target.value)}
        />
      </Field>
      <Field label={`${t('Invoice total')} (${gop.currency})`} hint={t(amountHint(gop.currency))}>
        <input
          inputMode={gop.currency === 'LAK' ? 'numeric' : 'decimal'}
          required
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      <DocumentFields me={me} value={doc} onChange={setDoc} fixedKind />
      <button
        className="button primary"
        disabled={busy || !minor || (!doc.label.trim() && !doc.file) || !!docProblem(doc)}
      >
        {busy ? t('Saving…') : t('Send invoice')}
      </button>
    </form>
  );
}

const claimStatusLabels: Record<string, string> = {
  submitted: 'Sent to insurer',
  closed: 'Closed',
  pending: 'Awaiting decision',
  approved: 'Approved (demo)',
  partially_approved: 'Partly approved (demo)',
  declined: 'Declined (demo)',
  not_started: 'Not started',
  payout_queued_synthetic: 'Payout queued (synthetic)',
  paid_synthetic: 'Paid (synthetic)',
  failed_synthetic: 'Payout failed (synthetic)',
};

/**
 * Bill an approved guarantee as a claim (migration 040), after the invoice upload. The
 * hospital sees only the claim's status and decision; the insurer handles it as a medical
 * claim. Synthetic: nothing is paid to the hospital.
 */
function GopClaimPanel({ me, gop }: { me: Me; gop: GopRequest }) {
  const [view, setView] = useState<GopClaimView | null>(null);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const titleId = useId();
  useEffect(() => {
    const abort = new AbortController();
    api<GopClaimView>(`/hospital/gop/${gop.id}/claim`, me, 'GET', undefined, abort.signal)
      .then((v) => {
        setView(v);
        if (v.suggestedAmountMinor) setAmount(amountText(v.suggestedAmountMinor, v.currency));
      })
      .catch((cause) => !abort.signal.aborted && setError(asError(cause)));
    return () => abort.abort();
  }, [gop.id, gop.invoiceStatus, me]);
  const minor = toMinor(amount, view?.currency ?? 'LAK');
  const over = !!minor && !!view?.maxAmountMinor && minor > view.maxAmountMinor;
  const bill = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setView(
        await api<GopClaimView>(`/hospital/gop/${gop.id}/claim`, me, 'POST', {
          amountMinor: minor,
        }),
      );
    } catch (cause) {
      setError(asError(cause));
    } finally {
      setBusy(false);
    }
  };
  if (!view && !error) return null;
  const claim = view?.claim;
  return (
    <section className="gop-form" aria-labelledby={titleId}>
      <h3 id={titleId}>{t('Claim billed on this guarantee')}</h3>
      <p className="traveller-note">{t('Synthetic, no real payment or cover.')}</p>
      <ErrorBox error={error} clear={() => setError(null)} />
      {claim ? (
        <dl className="gop-facts">
          <div>
            <dt>{t('Claim')}</dt>
            <dd>
              {claim.reference} · {gopAmount(claim.amountClaimed, claim.currency)}
            </dd>
          </div>
          <div>
            <dt>{t('Insurer decision')}</dt>
            <dd>
              {t(claimStatusLabels[claim.decisionStatus])}
              {claim.approvedAmount !== null &&
                ` · ${gopAmount(claim.approvedAmount, claim.currency)}`}
            </dd>
          </div>
          <div>
            <dt>{t('Money (synthetic)')}</dt>
            <dd>{t(claimStatusLabels[claim.moneyStatus])}</dd>
          </div>
        </dl>
      ) : view?.canBill ? (
        <form onSubmit={(e) => void bill(e)} noValidate>
          <p className="traveller-note">
            {t(
              'The insurer reviews it as a medical claim for the insured traveller on this guarantee. Synthetic: nothing is paid to the hospital.',
            )}
          </p>
          <Field
            label={`${t('Amount to bill')} (${view.currency})`}
            hint={`${t('At most the approved limit')}: ${gopAmount(view.maxAmountMinor!, view.currency)}`}
          >
            <input
              inputMode={view.currency === 'LAK' ? 'numeric' : 'decimal'}
              required
              autoComplete="off"
              value={amount}
              aria-invalid={over || undefined}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <button className="button primary" disabled={busy || !minor || over}>
            {busy ? t('Saving…') : t('Bill this guarantee as a claim')}
          </button>
        </form>
      ) : null}
    </section>
  );
}

/** One request: facts, the three tracks, the timer, documents, history and actions. */
export function GopCard({
  gop,
  now,
  lao,
  children,
}: {
  gop: GopRequest;
  now: number;
  lao: boolean;
  children?: ReactNode;
}) {
  return (
    <article className="gop-card panel" aria-labelledby={`gop-${gop.id}`}>
      <header>
        <h3 id={`gop-${gop.id}`}>
          {gop.reference} · {lao ? gop.facility.nameLo : gop.facility.nameEn}
        </h3>
        <SlaTimer gop={gop} now={now} />
      </header>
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
        {gop.approvedLimitMinor !== null && (
          <div>
            <dt>{t('Approved limit (demo)')}</dt>
            <dd>{gopAmount(gop.approvedLimitMinor, gop.currency)}</dd>
          </div>
        )}
        {gop.decisionReason && (
          <div>
            <dt>{t('Insurer reason')}</dt>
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
      {gop.documents.length > 0 && (
        <p className="traveller-note">
          {t('Documents')}:{' '}
          {gop.documents
            .map(
              (d) =>
                `${t(documentLabels[d.kind])}${d.referenceLabel ? ` (${d.referenceLabel})` : ''}`,
            )
            .join(', ')}
        </p>
      )}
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
      {children}
    </article>
  );
}

/** The hospital's requests with timers and the actions each state allows. */
export function GopHospitalList({
  me,
  lao,
  added,
}: {
  me: Me;
  lao: boolean;
  added: GopRequest | null;
}) {
  const [data, setData] = useState<GopList | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<ApiError | null>(null);
  const [open, setOpen] = useState<{ id: string; form: 'reply' | 'invoice' } | null>(null);
  const titleId = useId();
  const now = useServerClock(offset);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const list = await api<GopList>('/hospital/gop', me, 'GET', undefined, signal);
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
  }, [load, added]);
  const replace = (gop: GopRequest) => {
    setOpen(null);
    setData((d) => d && { ...d, items: d.items.map((g) => (g.id === gop.id ? gop : g)) });
  };
  const act = async (gop: GopRequest, path: 'submit' | 'withdraw' | 'close') => {
    setError(null);
    try {
      replace(await api<GopRequest>(`/hospital/gop/${gop.id}/${path}`, me, 'POST', {}));
    } catch (cause) {
      setError(asError(cause));
    }
  };
  return (
    <section className="gop-section" aria-labelledby={titleId}>
      <h2 id={titleId}>{t('Guarantee of payment requests')}</h2>
      <GopNotice />
      <ErrorBox error={error} clear={() => setError(null)} />
      {!data ? (
        <p className="panel" role="status">
          {t('Loading…')}
        </p>
      ) : !data.items.length ? (
        <p className="panel">{t('No guarantee requests yet. Check a traveller to start one.')}</p>
      ) : (
        <ul className="gop-list">
          {data.items.map((gop) => {
            const live = !['closed', 'withdrawn'].includes(gop.requestStatus);
            return (
              <li key={gop.id}>
                <GopCard gop={gop} now={now} lao={lao}>
                  {live && (
                    <div className="gop-actions">
                      {gop.requestStatus === 'draft' && (
                        <button className="button primary" onClick={() => void act(gop, 'submit')}>
                          {t('Send to insurer')}
                        </button>
                      )}
                      {gop.requestStatus === 'info_requested' && (
                        <button
                          className="button primary"
                          aria-expanded={open?.id === gop.id && open.form === 'reply'}
                          onClick={() => setOpen({ id: gop.id, form: 'reply' })}
                        >
                          {t('Reply to the insurer')}
                        </button>
                      )}
                      {['approved', 'partially_approved'].includes(gop.decisionStatus) &&
                        gop.invoiceStatus === 'none' && (
                          <button
                            className="button primary"
                            aria-expanded={open?.id === gop.id && open.form === 'invoice'}
                            onClick={() => setOpen({ id: gop.id, form: 'invoice' })}
                          >
                            {t('Upload invoice after discharge')}
                          </button>
                        )}
                      {gop.decisionStatus === 'pending' && (
                        <button
                          className="button secondary"
                          onClick={() => void act(gop, 'withdraw')}
                        >
                          {t('Withdraw request')}
                        </button>
                      )}
                      {gop.decisionStatus !== 'pending' &&
                        gop.invoiceStatus !== 'invoice_uploaded' && (
                          <button
                            className="button secondary"
                            onClick={() => void act(gop, 'close')}
                          >
                            {t('Close request')}
                          </button>
                        )}
                    </div>
                  )}
                  {open?.id === gop.id && open.form === 'reply' && (
                    <ReplyForm me={me} gop={gop} onDone={replace} />
                  )}
                  {open?.id === gop.id && open.form === 'invoice' && (
                    <InvoiceForm me={me} gop={gop} onDone={replace} />
                  )}
                  {isEnabled(me, 'claims') &&
                    ['approved', 'partially_approved'].includes(gop.decisionStatus) &&
                    gop.invoiceStatus !== 'none' && <GopClaimPanel me={me} gop={gop} />}
                </GopCard>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
