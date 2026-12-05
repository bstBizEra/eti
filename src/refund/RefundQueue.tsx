// Insurer refund queue (ADR-040): submitted refund requests on this insurer's policies, with
// a decision per request. Lazy chunk inside the insurer workspace while `refund.cancel` is on.
// The insurer sees counts and the estimate only, never names or document numbers.
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { RefundItem, RefundList } from '../../shared/refunds';
import { ErrorBox } from '../components';
import { api, ApiError, money, type Me } from '../lib';
import { t } from '../i18n';
import { EstimateSummary, StatusChips, SyntheticNotice, reasonLabel } from './common';

export function RefundQueue({ me }: { me: Me }) {
  const [data, setData] = useState<RefundList | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<RefundList>('/insurer/refunds', me, 'GET', undefined, abort.signal)
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e as ApiError);
      });
    return () => abort.abort();
  }, [me, revision]);
  const done = useCallback((message: string) => {
    setNotice(message);
    setRevision((n) => n + 1);
    setTimeout(() => status.current?.focus(), 0);
  }, []);
  return (
    <section className="refund-queue" aria-labelledby="refund-queue-title">
      <h2 id="refund-queue-title">{t('Refund requests')}</h2>
      <SyntheticNotice />
      <ErrorBox error={error} clear={() => setError(null)} />
      {notice && (
        <p className="notice refund-done" role="status" tabIndex={-1} ref={status}>
          {notice}
        </p>
      )}
      {!data ? (
        !error && (
          <div className="panel loading" role="status">
            {t('Loading…')}
          </div>
        )
      ) : data.items.length ? (
        <ul className="refund-items">
          {data.items.map((item) => (
            <li key={item.id} className="panel refund-item">
              <div className="refund-item-head">
                <h3>
                  {item.reference} · {item.caseReference}
                </h3>
                <span className="muted">
                  {reasonLabel(item.reason)} ·{' '}
                  {item.scope === 'trip'
                    ? t('Whole trip ({n} people)').replace('{n}', String(item.travellerCount))
                    : t('{selected} of {total} people')
                        .replace('{selected}', String(item.selectedCount))
                        .replace('{total}', String(item.travellerCount))}
                </span>
              </div>
              <StatusChips item={item} />
              <p className="muted">
                {item.openedVia === 'permit_rejection'
                  ? t('Opened automatically after a tour permit rejection')
                  : item.openedVia === 'agency'
                    ? t('Requested by the agency')
                    : t('Requested by the traveller')}
                {item.proofAttached
                  ? ` · ${t('proof file attached')}`
                  : item.proofKind
                    ? ` · ${t('proof declared, no file')}`
                    : ''}
                {item.endorsementSetVersion !== null &&
                  ` · ${t('roster change version {n} in the work queue').replace('{n}', String(item.endorsementSetVersion))}`}
              </p>
              <EstimateSummary item={item} />
              {item.request === 'submitted' && item.decision === 'pending' && (
                <Decide me={me} item={item} onDone={done} onError={setError} />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="panel">{t('No refund requests for this insurer.')}</div>
      )}
    </section>
  );
}

function Decide({
  me,
  item,
  onDone,
  onError,
}: {
  me: Me;
  item: RefundItem;
  onDone: (message: string) => void;
  onError: (e: ApiError) => void;
}) {
  const id = useId();
  const [outcome, setOutcome] = useState<'approve' | 'partial' | 'decline'>('approve');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`/insurer/refunds/${item.id}/decision`, me, 'POST', {
        outcome,
        ...(outcome === 'partial' ? { amountMinor: Math.round(Number(amount) * 100) } : {}),
        ...(outcome !== 'approve' || reason.trim() ? { reason: reason.trim() } : {}),
      });
      onDone(t('Decision recorded (demonstration). No money moves.'));
    } catch (e) {
      onError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }
  const options: [typeof outcome, string][] = [
    [
      'approve',
      t('Approve the estimate ({amount})').replace(
        '{amount}',
        money(item.estimateMinor, item.currency),
      ),
    ],
    ['partial', t('Approve part of it')],
    ['decline', t('Decline')],
  ];
  return (
    <form className="refund-decide" onSubmit={(e) => void submit(e)}>
      <fieldset>
        <legend>{t('Decision (demonstration)')}</legend>
        {options.map(([value, text]) => (
          <label key={value} className="refund-option">
            <input
              type="radio"
              name={`${id}-outcome`}
              checked={outcome === value}
              disabled={value === 'partial' && item.estimateMinor < 2}
              onChange={() => setOutcome(value)}
            />
            {text}
          </label>
        ))}
      </fieldset>
      {outcome === 'partial' && (
        <div className="field">
          <label htmlFor={`${id}-amount`}>
            {t('Approved amount ({currency})').replace('{currency}', item.currency)}
          </label>
          <input
            id={`${id}-amount`}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
      )}
      {outcome !== 'approve' && (
        <div className="field">
          <label htmlFor={`${id}-reason`}>{t('Reason (shown to the requester)')}</label>
          <textarea
            id={`${id}-reason`}
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      )}
      <button type="submit" className="button primary" disabled={busy}>
        {t('Record decision')}
      </button>
    </form>
  );
}
