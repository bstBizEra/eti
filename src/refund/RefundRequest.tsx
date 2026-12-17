// "Cancel or refund" for a traveller's own policy (/app, route #refund/<caseId>) and an
// agency's own group case (/agency/<caseId>). ADR-040; lazy chunk, shown only while
// `refund.cancel` is on. Estimate before confirm, then three separate status tracks.
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Calculator, RotateCcw } from 'lucide-react';
import {
  proofKinds,
  refundReasons,
  type ProofKind,
  type RefundCaseView,
  type RefundItem,
  type RefundReasonCode,
} from '../../shared/refunds';
import { ErrorBox } from '../components';
import { api, ApiError, date, money, type Me } from '../lib';
import { t } from '../i18n';
import {
  EstimateSummary,
  RuleLine,
  StatusChips,
  SyntheticNotice,
  proofLabel,
  reasonLabel,
} from './common';

async function uploadProof(me: Me, caseId: string, file: File) {
  const response = await fetch(
    `/api/v1/uploads?purpose=supporting_document&caseId=${encodeURIComponent(caseId)}`,
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-CSRF-Token': me.csrf,
        'X-Tenant-ID': me.tenantId,
      },
      body: file,
    },
  );
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new ApiError(response.status, data?.error?.message ?? t('The file was not uploaded.'));
  return String(data.id);
}

export function RefundRequest({
  me,
  caseId,
  variant,
}: {
  me: Me;
  caseId: string;
  variant: 'traveller' | 'agency';
}) {
  const [data, setData] = useState<RefundCaseView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<RefundCaseView>(`/refunds/cases/${caseId}`, me, 'GET', undefined, abort.signal)
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e as ApiError);
      });
    return () => abort.abort();
  }, [me, caseId, revision]);
  const run = useCallback(async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setNotice(done);
      setRevision((n) => n + 1);
      setTimeout(() => status.current?.focus(), 0);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }, []);
  const Heading = variant === 'traveller' ? 'h1' : 'h2';
  const names = new Map(data?.policy?.travellers.map((p) => [p.membershipId, p.name]) ?? []);
  return (
    <section className={`refund-request refund-${variant}`} aria-labelledby="refund-title">
      {variant === 'traveller' && (
        <a className="back-link" href={`#case/${caseId}`}>
          <ArrowLeft size={17} aria-hidden="true" /> {t('Back to trip')}
        </a>
      )}
      <Heading id="refund-title" className="refund-title">
        <RotateCcw size={22} aria-hidden="true" /> {t('Cancel or refund')}
      </Heading>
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
      ) : (
        <>
          {data.policy && (
            <div className="panel refund-policy">
              <p>
                <strong>{data.caseReference}</strong> · {date(data.policy.startDate)} –{' '}
                {date(data.policy.endDate)}
              </p>
              <p className="muted">
                {t('Premium paid (demonstration)')}:{' '}
                {money(data.policy.premiumMinor, data.policy.currency)} ·{' '}
                <RuleLine source={data.rule.source} version={data.rule.version} />
              </p>
            </div>
          )}
          {data.items.length > 0 && (
            <ul className="refund-items" aria-label={t('Refund requests')}>
              {data.items.map((item) => (
                <RequestCard
                  key={item.id}
                  me={me}
                  item={item}
                  names={names}
                  busy={busy}
                  run={run}
                />
              ))}
            </ul>
          )}
          {data.blocked === null ? (
            <RequestForm
              key={revision}
              me={me}
              data={data}
              busy={busy}
              onEstimate={(body) =>
                run(
                  () => api<RefundItem>(`/refunds/cases/${caseId}`, me, 'POST', body),
                  t('Estimate ready. Check it, then confirm or discard it.'),
                )
              }
              onError={setError}
            />
          ) : (
            data.blocked !== 'OPEN_REQUEST' && (
              <div className="panel" role="status">
                {data.blocked === 'NOT_PAID'
                  ? t(
                      'A refund can be requested once this trip has a successful demonstration payment.',
                    )
                  : data.blocked === 'REFUNDED'
                    ? t('This trip was already refunded. No further refund can be requested.')
                    : t('Only a submitter in this agency can request a refund for this group.')}
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}

function RequestCard({
  me,
  item,
  names,
  busy,
  run,
}: {
  me: Me;
  item: RefundItem;
  names: Map<string, string>;
  busy: boolean;
  run: (work: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  const people = (item.selectedPeople ?? []).map((id) => names.get(id) ?? t('Unknown person'));
  return (
    <li className="panel refund-item">
      <div className="refund-item-head">
        <h3>{item.reference}</h3>
        <span className="muted">
          {item.openedVia === 'permit_rejection'
            ? t('Opened automatically after the permit was rejected')
            : reasonLabel(item.reason)}
        </span>
      </div>
      <StatusChips item={item} />
      <p className="refund-scope">
        {item.scope === 'trip'
          ? t('Whole trip')
          : t('Selected people: {names}').replace('{names}', people.join(', '))}
        {item.proofKind && ` · ${t('Proof')}: ${proofLabel(item.proofKind)}`}
        {item.proofAttached && ` · ${t('file attached')}`}
      </p>
      {item.endorsementSetVersion !== null && (
        <p className="muted">
          {t('Roster change sent to the insurer as version {n}.').replace(
            '{n}',
            String(item.endorsementSetVersion),
          )}
        </p>
      )}
      <EstimateSummary item={item} />
      {item.request === 'draft' && item.estimateMinor === 0 && (
        <p className="notice" role="note">
          {t(
            'This estimate is LAK 0: the rules give no refund for this date and reason. You can still send it if you want the insurer to look again.',
          )}
        </p>
      )}
      <div className="refund-actions">
        {item.request === 'draft' && (
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={() =>
              void run(
                () => api(`/refunds/${item.id}/submit`, me, 'POST'),
                t('Request sent to the insurer (demonstration).'),
              )
            }
          >
            {t('Confirm request')}
          </button>
        )}
        {(item.request === 'draft' || item.request === 'submitted') &&
          item.decision === 'pending' && (
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() =>
                void run(
                  () => api(`/refunds/${item.id}/withdraw`, me, 'POST'),
                  item.request === 'draft' ? t('Estimate discarded.') : t('Request withdrawn.'),
                )
              }
            >
              {item.request === 'draft' ? t('Discard estimate') : t('Withdraw request')}
            </button>
          )}
      </div>
    </li>
  );
}

function RequestForm({
  me,
  data,
  busy,
  onEstimate,
  onError,
}: {
  me: Me;
  data: RefundCaseView;
  busy: boolean;
  onEstimate: (body: unknown) => Promise<void>;
  onError: (e: ApiError) => void;
}) {
  const ids = useId();
  const [scope, setScope] = useState<'trip' | 'people'>('trip');
  const [people, setPeople] = useState<string[]>([]);
  const [reason, setReason] = useState<RefundReasonCode>('traveller_cancel');
  const [proofKind, setProofKind] = useState<ProofKind | ''>('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const travellers = data.policy?.travellers ?? [];
  // Only a group drops people; an individual trip is cancelled as a whole (decision D-A).
  const canPick = data.caseKind === 'group' && travellers.length > 1;
  async function submit(event: FormEvent) {
    event.preventDefault();
    let proofUploadId: string | null = null;
    if (file) {
      setUploading(true);
      try {
        proofUploadId = await uploadProof(me, data.caseId, file);
      } catch (e) {
        onError(e as ApiError);
        return;
      } finally {
        setUploading(false);
      }
    }
    await onEstimate({
      scope,
      people: scope === 'people' ? people : [],
      reason,
      proofKind: proofKind || null,
      proofUploadId,
      idempotencyKey: crypto.randomUUID(),
    });
  }
  const invalid = scope === 'people' && (!people.length || people.length >= travellers.length);
  return (
    <form className="panel refund-form" onSubmit={(e) => void submit(e)}>
      <h3>{t('New request')}</h3>
      <fieldset>
        <legend>{t('What do you want to cancel?')}</legend>
        <label className="refund-option">
          <input
            type="radio"
            name={`${ids}-scope`}
            checked={scope === 'trip'}
            onChange={() => setScope('trip')}
          />
          {t('The whole trip')}
        </label>
        {canPick && (
          <label className="refund-option">
            <input
              type="radio"
              name={`${ids}-scope`}
              checked={scope === 'people'}
              onChange={() => setScope('people')}
            />
            {t('Some of the insured people')}
          </label>
        )}
      </fieldset>
      {scope === 'people' && (
        <fieldset className="refund-people">
          <legend>{t('Who is not travelling?')}</legend>
          {travellers.map((p) => (
            <label key={p.membershipId} className="refund-option">
              <input
                type="checkbox"
                checked={people.includes(p.membershipId)}
                onChange={(e) =>
                  setPeople((list) =>
                    e.target.checked
                      ? [...list, p.membershipId]
                      : list.filter((id) => id !== p.membershipId),
                  )
                }
              />
              {p.name}
            </label>
          ))}
          {people.length >= travellers.length && (
            <p className="refund-hint">
              {t('Everyone is selected: choose the whole trip instead.')}
            </p>
          )}
        </fieldset>
      )}
      <div className="field">
        <label htmlFor={`${ids}-reason`}>{t('Reason')}</label>
        <select
          id={`${ids}-reason`}
          value={reason}
          onChange={(e) => setReason(e.target.value as RefundReasonCode)}
        >
          {refundReasons.map((r) => (
            <option key={r} value={r}>
              {reasonLabel(r)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${ids}-proof`}>{t('Proof (optional)')}</label>
        <select
          id={`${ids}-proof`}
          value={proofKind}
          onChange={(e) => setProofKind(e.target.value as ProofKind | '')}
        >
          <option value="">{t('No proof yet')}</option>
          {proofKinds.map((k) => (
            <option key={k} value={k}>
              {proofLabel(k)}
            </option>
          ))}
        </select>
      </div>
      {data.uploadsEnabled ? (
        <div className="field">
          <label htmlFor={`${ids}-file`}>{t('Attach the document (PDF, JPEG or PNG)')}</label>
          <input
            id={`${ids}-file`}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </div>
      ) : (
        <p className="refund-hint">
          {t('File upload is not available yet: we record only the kind of proof you have.')}
        </p>
      )}
      <button type="submit" className="button primary full" disabled={busy || uploading || invalid}>
        <Calculator size={18} aria-hidden="true" />{' '}
        {uploading ? t('Uploading…') : t('See the estimate')}
      </button>
      <p className="refund-hint">
        {t('Nothing is sent to the insurer until you confirm the estimate.')}
      </p>
    </form>
  );
}
