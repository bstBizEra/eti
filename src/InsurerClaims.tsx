import { useCallback, useEffect, useRef, useState } from 'react';
import { Lock, Stethoscope } from 'lucide-react';
import type { ClaimDetail, ClaimOutcome, ClaimQueue, InsurerClaimQueue } from '../shared/claims';
import { ErrorBox, Field, useLanguage } from './components';
import { useReferenceLists } from './referenceLists';
import type { ReferenceListItem } from '../shared/referenceLists';
import { api, ApiError, date, money, type Me } from './lib';
import { t } from './i18n';
import { ClaimTracks, SyntheticClaimNotice } from './traveller/Claims';
import { Timeline } from './ui/progress';
import { AmountEcho } from './ui/Money';
import { parseAmount } from '../shared/money';
import './claims.css';

// Insurer claim queue (ADR-041), a lazy chunk inside the insurer workspace. Claims handlers
// never receive medical detail from the API; medical reviewers do. Decisions and payouts are
// demonstrations: no claim terms are signed and no payout rail exists.

const queues: { id: ClaimQueue; label: string }[] = [
  { id: 'open', label: 'Awaiting review' },
  { id: 'needs_info', label: 'Waiting on traveller' },
  { id: 'appeals', label: 'Appeals' },
  { id: 'decided', label: 'Decided' },
  { id: 'all', label: 'All' },
];

export function InsurerClaims({ me }: { me: Me }) {
  const [queue, setQueue] = useState<ClaimQueue>('open');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [data, setData] = useState<InsurerClaimQueue | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const load = useCallback(
    (signal?: AbortSignal) => {
      const q = new URLSearchParams({ queue });
      if (search.trim()) q.set('q', search.trim());
      if (type) q.set('type', type);
      return api<InsurerClaimQueue>(`/insurer/claims?${q}`, me, 'GET', undefined, signal)
        .then((r) => {
          setData(r);
          setFailed(null);
        })
        .catch((e: Error) => !signal?.aborted && setFailed(e.message));
    },
    [me, queue, search, type],
  );
  useEffect(() => {
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [load]);
  const types = Array.from(
    new Map((data?.items ?? []).map((c) => [c.claimType, c.claimTypeLabel])).entries(),
  );
  return (
    <div className="insurer-claims">
      <SyntheticClaimNotice />
      <p className="claim-meta" role="status">
        {data?.viewer.medicalReviewer
          ? t('You are a medical reviewer: you see medical details and decide medical claims.')
          : t('Claims handler view: medical details are visible to medical reviewers only.')}
      </p>
      <div className="insurer-filters">
        <Field label={t('Queue')}>
          <select value={queue} onChange={(e) => setQueue(e.target.value as ClaimQueue)}>
            {queues.map((q) => (
              <option key={q.id} value={q.id}>
                {t(q.label)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('Claim type')}>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">{t('All types')}</option>
            {types.map(([code, label]) => (
              <option key={code} value={code}>
                {t(label)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('Claim or case reference')}>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="CLM-"
          />
        </Field>
      </div>
      <div className="insurer-split">
        <section className="insurer-list" aria-label={t('Claims')}>
          {failed ? (
            <div className="panel" role="status">
              {t('Claims could not be loaded')}. {failed}
            </div>
          ) : !data ? (
            <div className="panel loading" role="status">
              {t('Loading…')}
            </div>
          ) : data.items.length === 0 ? (
            <div className="panel" role="status">
              <h2>{t('Nothing to show')}</h2>
              <p>{t('No claims match these filters.')}</p>
            </div>
          ) : (
            <ul>
              {data.items.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className={`insurer-row${c.id === selected ? ' selected' : ''}`}
                    aria-current={c.id === selected ? 'true' : undefined}
                    onClick={() => {
                      setSelected(c.id);
                      requestAnimationFrame(() => detailHeading.current?.focus());
                    }}
                  >
                    <span className="insurer-row-head">
                      <strong>{c.reference}</strong>
                      {c.medical && (
                        <span className="claim-chip">
                          <Stethoscope size={14} aria-hidden="true" /> {t('Medical')}
                        </span>
                      )}
                      {c.source === 'hospital_billed' && (
                        <span className="claim-chip">{t('Billed by hospital')}</span>
                      )}
                      {c.appealOpen && c.decisionStatus === 'pending' && (
                        <span className="claim-chip warning">{t('Appeal')}</span>
                      )}
                    </span>
                    <span className="insurer-row-meta">
                      {t(c.claimTypeLabel)} · {c.caseReference} · {c.insuredLabel} ·{' '}
                      {money(c.amountClaimed ?? 0, c.currency)}
                    </span>
                    <ClaimTracks claim={c} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="insurer-detail" aria-label={t('Claim detail')}>
          {selected ? (
            <InsurerClaimDetail
              key={selected}
              me={me}
              id={selected}
              heading={detailHeading}
              onChanged={() => void load()}
            />
          ) : (
            <div className="panel insurer-empty">
              <h2 tabIndex={-1} ref={detailHeading}>
                {t('Choose a claim')}
              </h2>
              <p>{t('Select a claim from the queue to review it.')}</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function InsurerClaimDetail({
  me,
  id,
  heading,
  onChanged,
}: {
  me: Me;
  id: string;
  heading: React.RefObject<HTMLHeadingElement | null>;
  onChanged: () => void;
}) {
  const [claim, setClaim] = useState<ClaimDetail | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [outcome, setOutcome] = useState<ClaimOutcome | ''>('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  // L8 (ADR-102): reasons from Settings for a decline or an approval in part.
  const lists = useReferenceLists();
  const lang = useLanguage();
  const presets =
    outcome === 'declined'
      ? lists.declineReasons
      : outcome === 'partially_approved'
        ? lists.partialReasons
        : [];
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<ClaimDetail>(`/insurer/claims/${id}`, me, 'GET', undefined, abort.signal)
      .then(setClaim)
      .catch((e) => !abort.signal.aborted && setError(e as ApiError));
    return () => abort.abort();
  }, [id, me]);
  const act = async (path: string, body: unknown, note: string) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      setClaim(await api<ClaimDetail>(`/insurer/claims/${id}/${path}`, me, 'POST', body));
      setDone(note);
      setMessage('');
      setReason('');
      setOutcome('');
      setAmount('');
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, (e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  if (!claim)
    return error ? (
      <ErrorBox error={error} clear={() => setError(null)} />
    ) : (
      <div className="panel loading" role="status">
        {t('Loading…')}
      </div>
    );
  const awaiting =
    ['submitted', 'resubmitted'].includes(claim.requestStatus) &&
    claim.decisionStatus === 'pending';
  const first = claim.decisions.find((d) => d.round === 1);
  // A partial approval: whole kip, at least 1 and below the claim (H6; the server checks too).
  const approvedMinor = parseAmount(amount, claim.currency),
    approvedOk =
      approvedMinor !== null &&
      approvedMinor >= 100 &&
      (claim.amountClaimed === null || approvedMinor < claim.amountClaimed);
  const appealByMe = claim.appealOpen && first?.mine === true;
  const approved = ['approved', 'partially_approved'].includes(claim.decisionStatus);
  return (
    <div className="panel claim-review">
      <h2 tabIndex={-1} ref={heading}>
        {claim.reference}
      </h2>
      <p className="claim-meta">
        {t(claim.claimTypeLabel)} · {claim.caseReference} · {t('Insured')} {claim.insuredLabel}
      </p>
      <p className="claim-meta">
        {t('Source')}:{' '}
        {claim.source === 'hospital_billed'
          ? `${t('Billed by hospital')}${claim.gopReference ? ` · ${claim.gopReference}` : ''}`
          : t('Filed by traveller')}
      </p>
      <ClaimTracks claim={claim} />
      {done && (
        <p className="claim-status" role="status">
          {done}
        </p>
      )}
      <ErrorBox error={error} clear={() => setError(null)} />
      <dl className="claim-facts">
        <dt>{t('Incident')}</dt>
        <dd>
          {date(claim.incidentDate)} · {claim.incidentPlace}
        </dd>
        <dt>{t('Amount claimed')}</dt>
        <dd>{money(claim.amountClaimed ?? 0, claim.currency)}</dd>
        <dt>{t('Payout account (synthetic)')}</dt>
        <dd>
          {claim.payoutBank} ···· {claim.payoutLast4}
        </dd>
        {claim.approvedAmount !== null && (
          <>
            <dt>{t('Approved amount')}</dt>
            <dd>{money(claim.approvedAmount, claim.currency)}</dd>
          </>
        )}
      </dl>
      {claim.medical && (
        <section className="claim-medical" aria-labelledby="claim-medical">
          <h3 id="claim-medical">
            <Stethoscope size={16} aria-hidden="true" /> {t('Medical details')}
          </h3>
          {claim.medicalHidden ? (
            <p>
              <Lock size={14} aria-hidden="true" />{' '}
              {t('Visible to medical reviewers only. A medical reviewer decides this claim.')}
            </p>
          ) : (
            <p>{claim.medicalSummary ?? t('The traveller gave no medical details.')}</p>
          )}
        </section>
      )}
      <h3>{t('Documents')}</h3>
      <ul className="claim-docs">
        {claim.requiredDocuments.map((doc) => {
          const held = claim.documents.find((d) => d.document === doc);
          return (
            <li key={doc} className={held ? 'held' : ''}>
              <span>
                {t(doc)}
                <span className="claim-meta">
                  {' '}
                  ·{' '}
                  {held
                    ? `${held.mediaType} · ${Math.round(held.byteSize / 1024)} KB · ${held.uploadId ? t('file held (not viewable here yet)') : t('details only')}`
                    : t('missing')}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      {claim.messages.length > 0 && (
        <>
          <h3>{t('Messages')}</h3>
          <ul className="claim-messages">
            {claim.messages.map((m) => (
              <li key={m.id} className={`from-${m.side}`}>
                <strong>{m.side === 'insurer' ? t('Insurer') : t('Traveller')}:</strong> {m.body}
              </li>
            ))}
          </ul>
        </>
      )}
      {claim.appeal && (
        <section className="claim-appeal">
          <h3>{t('Traveller appeal')}</h3>
          <p>{claim.appeal.reason}</p>
          {appealByMe && (
            <p className="claim-warning" role="note">
              {t('You made the first decision. A different reviewer must decide the appeal.')}
            </p>
          )}
        </section>
      )}
      {claim.decisions.map((d) => (
        <p key={d.id} className="claim-meta">
          {d.round === 2 ? t('Appeal decision') : t('First decision')}:{' '}
          {t(d.outcome.replace('_', ' '))} · {d.reason}{' '}
          {d.deciderKind === 'medical_reviewer'
            ? `(${t('medical reviewer')})`
            : `(${t('claims handler')})`}
        </p>
      ))}
      {awaiting && !appealByMe && !claim.medicalHidden && (
        <form
          className="claim-decide"
          onSubmit={(e) => {
            e.preventDefault();
            if (!outcome) return;
            void act(
              'decision',
              {
                outcome,
                reason: reason.trim(),
                ...(outcome === 'partially_approved' && approvedMinor !== null
                  ? { approvedAmount: approvedMinor }
                  : {}),
              },
              t('Decision recorded (demonstration).'),
            );
          }}
        >
          <fieldset>
            <legend>{claim.appealOpen ? t('Decide the appeal') : t('Decide')}</legend>
            {(['approved', 'partially_approved', 'declined'] as const).map((o) => (
              <label key={o} className="claim-radio">
                <input
                  type="radio"
                  name="outcome"
                  value={o}
                  checked={outcome === o}
                  onChange={() => setOutcome(o)}
                />{' '}
                {o === 'approved'
                  ? t('Approve')
                  : o === 'partially_approved'
                    ? t('Approve in part')
                    : t('Decline')}
              </label>
            ))}
          </fieldset>
          {outcome === 'partially_approved' && (
            <>
              <Field
                label={`${t('Approved amount')} (${claim.currency})`}
                hint={
                  claim.amountClaimed !== null
                    ? `${t('Less than the amount claimed')}: ${money(claim.amountClaimed, claim.currency)}`
                    : undefined
                }
              >
                <input
                  inputMode={claim.currency === 'LAK' ? 'numeric' : 'decimal'}
                  autoComplete="off"
                  aria-invalid={(!!amount && !approvedOk) || undefined}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.trim())}
                />
              </Field>
              <AmountEcho text={amount} currency={claim.currency} />
              {approvedMinor !== null && !approvedOk && (
                <p className="claim-warning" role="alert">
                  {t('An approval in part must be less than the amount claimed.')}
                </p>
              )}
            </>
          )}
          {presets.length > 0 && (
            <Field
              label={t('Common reason')}
              hint={t('Fills the reason in English and Lao. You can change the words.')}
            >
              <select
                value=""
                onChange={(e) => {
                  const item = presets.find((p) => p.id === e.target.value);
                  if (item) setReason(presetText(item));
                }}
              >
                <option value="">{t('Choose a common reason')}</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {lang === 'lo' && p.name.lo ? p.name.lo : p.name.en}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field
            label={t('Reason for the traveller')}
            hint={t('Plain words; no medical or ID details.')}
          >
            <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <button
            type="submit"
            className="button primary"
            disabled={
              busy ||
              !outcome ||
              reason.trim().length < 5 ||
              (outcome === 'partially_approved' && !approvedOk)
            }
          >
            {t('Record decision')}
          </button>
        </form>
      )}
      {awaiting && !claim.appealOpen && claim.source !== 'hospital_billed' && (
        <div className="claim-ask">
          <Field label={t('Ask the traveller for information')}>
            <textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
          </Field>
          <button
            type="button"
            className="button secondary"
            disabled={busy || message.trim().length < 5}
            onClick={() =>
              void act('needs-info', { message: message.trim() }, t('Information requested.'))
            }
          >
            {t('Request information')}
          </button>
        </div>
      )}
      {approved && claim.moneyStatus !== 'paid_synthetic' && (
        <div className="claim-payout">
          <h3>{t('Payout (synthetic)')}</h3>
          <p className="claim-meta">{t('No payout rail exists; these steps move no money.')}</p>
          {claim.moneyStatus === 'payout_queued_synthetic' ? (
            <div className="claim-actions">
              <button
                type="button"
                className="button primary"
                disabled={busy}
                onClick={() =>
                  void act('payout', { action: 'paid' }, t('Marked paid (synthetic).'))
                }
              >
                {t('Mark paid (synthetic)')}
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  void act('payout', { action: 'failed' }, t('Marked failed (synthetic).'))
                }
              >
                {t('Mark failed (synthetic)')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() =>
                void act('payout', { action: 'queue' }, t('Payout queued (synthetic).'))
              }
            >
              {t('Queue payout (synthetic)')}
            </button>
          )}
        </div>
      )}
      <h3>{t('Timeline')}</h3>
      <Timeline
        entries={claim.events.map((e, i) => ({
          key: String(i),
          title: `${e.track} · ${e.status.replace(/_/g, ' ')}`,
          time: e.createdAt,
          tone: e.track === 'decision' ? 'info' : e.track === 'money' ? 'success' : 'neutral',
        }))}
      />
    </div>
  );
}

/** A preset reason as the traveller reads it: English, then Lao when there is one. */
const presetText = (item: ReferenceListItem) =>
  item.name.lo ? `${item.name.en}\n${item.name.lo}` : item.name.en;
