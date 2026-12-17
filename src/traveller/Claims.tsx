import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Building2,
  Camera,
  ChevronRight,
  ClipboardPlus,
  FileCheck2,
  FileWarning,
  Save,
  Send,
  WifiOff,
} from 'lucide-react';
import type { ClaimDetail, ClaimOptions, ClaimSummary, ClaimTypeOption } from '../../shared/claims';
import { missingDocuments } from '../../shared/claims';
import { api, ApiError, date, money, type Me, dateTime } from '../lib';
import { ErrorBox, Field } from '../components';
import { t } from '../i18n';
import {
  blobToDataUrl,
  compressImage,
  dataUrlToBlob,
  loadDrafts,
  loadOptions,
  removeDraft,
  saveDraft,
  saveOptions,
  type ClaimDraft,
  type DraftDocument,
} from './claimDrafts';
import { StateMessage } from './StateMessage';
import { Timeline } from '../ui/progress';
import { AmountEcho } from '../ui/Money';
import { parseAmount } from '../../shared/money';
import '../claims.css';
// The browser's own calendar day, as YYYY-MM-DD; the API refuses incidents after today.
const today = () => new Date().toLocaleDateString('en-CA');

// Traveller claims (ADR-041), a lazy chunk inside the traveller app. Routes: #claims (list),
// #claims/new (guided claim; works offline as a draft on this phone), #claims/<id> (status
// with the three tracks, needs-info reply and appeal). Nothing here pays a claim.

const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
function useOnline() {
  const [state, setState] = useState(online());
  useEffect(() => {
    const update = () => setState(online());
    addEventListener('online', update);
    addEventListener('offline', update);
    return () => {
      removeEventListener('online', update);
      removeEventListener('offline', update);
    };
  }, []);
  return state;
}

export function SyntheticClaimNotice() {
  return (
    <p className="claims-notice" role="note">
      {t('Synthetic, no real payment or cover.')}{' '}
      {t('Claim decisions and payouts here are demonstrations; no claim terms are signed yet.')}
    </p>
  );
}

const requestLabel: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Sent to insurer',
  needs_info: 'Information requested',
  resubmitted: 'Sent again',
  closed: 'Closed',
  withdrawn: 'Withdrawn',
};
const decisionLabel: Record<string, string> = {
  pending: 'Awaiting decision',
  approved: 'Approved (demo)',
  partially_approved: 'Partly approved (demo)',
  declined: 'Declined (demo)',
};
const moneyLabel: Record<string, string> = {
  not_started: 'Not started',
  payout_queued_synthetic: 'Payout queued (synthetic)',
  paid_synthetic: 'Paid (synthetic)',
  failed_synthetic: 'Payout failed (synthetic)',
};
const eventLabel = (track: string, status: string) =>
  track === 'request'
    ? t(requestLabel[status] ?? status)
    : track === 'decision'
      ? t(decisionLabel[status] ?? status)
      : track === 'money'
        ? t(moneyLabel[status] ?? status)
        : track === 'appeal'
          ? t('Appeal filed')
          : t('Document added');
const tone = (status: string) =>
  ['approved', 'paid_synthetic', 'closed'].includes(status)
    ? 'success'
    : ['declined', 'failed_synthetic', 'withdrawn'].includes(status)
      ? 'danger'
      : ['needs_info', 'partially_approved'].includes(status)
        ? 'warning'
        : 'neutral';
const timelineTone = (status: string) => {
  const value = tone(status);
  return value === 'warning' ? 'info' : value;
};

/** The three separate tracks: request, insurer decision and (synthetic) money. */
export function ClaimTracks({ claim }: { claim: ClaimSummary }) {
  const tracks = [
    { name: t('Your request'), status: claim.requestStatus, text: requestLabel },
    { name: t('Insurer decision'), status: claim.decisionStatus, text: decisionLabel },
    { name: t('Money (synthetic)'), status: claim.moneyStatus, text: moneyLabel },
  ];
  return (
    <dl className="claim-tracks">
      {tracks.map((track) => (
        <div key={track.name} className={`claim-track tone-${tone(track.status)}`}>
          <dt>{track.name}</dt>
          <dd>{t(track.text[track.status] ?? track.status)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Marks a claim the hospital billed on its guarantee of payment (migration 040). */
export function BilledByHospital() {
  return (
    <span className="claim-chip">
      <Building2 size={14} aria-hidden="true" /> {t('Billed by hospital')}
    </span>
  );
}

export function TravellerClaims({ me, route }: { me: Me; route: string }) {
  const sub = route.startsWith('claims/') ? route.slice(7) : '';
  if (sub === 'new' || sub.startsWith('draft/'))
    return <NewClaim key={sub} me={me} draftId={sub.startsWith('draft/') ? sub.slice(6) : null} />;
  if (sub) return <ClaimView key={sub} me={me} id={sub} />;
  return <ClaimList me={me} />;
}

function ClaimList({ me }: { me: Me }) {
  const [items, setItems] = useState<ClaimSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const drafts = useMemo(() => loadDrafts(me.userId), [me.userId]);
  useEffect(() => {
    const abort = new AbortController();
    api<{ items: ClaimSummary[] }>('/claims', me, 'GET', undefined, abort.signal)
      .then((r) => setItems(r.items))
      .catch(() => !abort.signal.aborted && setFailed(true));
    return () => abort.abort();
  }, [me]);
  return (
    <div className="claims">
      <div className="traveller-heading">
        <h1>{t('Claims')}</h1>
        <a className="button primary" href="#claims/new">
          <ClipboardPlus size={18} aria-hidden="true" /> {t('Start a claim')}
        </a>
      </div>
      <SyntheticClaimNotice />
      {drafts.length > 0 && (
        <section aria-labelledby="claim-drafts">
          <h2 id="claim-drafts">{t('Saved on this phone')}</h2>
          <ul className="claim-list">
            {drafts.map((d) => (
              <li key={d.localId}>
                <a className="claim-row" href={`#claims/draft/${d.localId}`}>
                  <span>
                    <strong>{d.claimType ? t('Claim draft') : t('Untitled draft')}</strong>
                    <span className="claim-meta">
                      {t('Saved')} {dateTime(d.savedAt)}
                    </span>
                  </span>
                  <ChevronRight size={18} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="claim-sent">
        <h2 id="claim-sent">{t('Your claims')}</h2>
        {failed ? (
          <StateMessage
            icon={<WifiOff size={28} />}
            title={t('Claims could not be loaded')}
            body={<p>{t('Check your connection. Drafts saved on this phone are still here.')}</p>}
            tone="offline"
          />
        ) : !items ? (
          <div className="panel loading" role="status">
            {t('Loading…')}
          </div>
        ) : items.length === 0 ? (
          <p className="claim-empty">{t('No claims sent yet.')}</p>
        ) : (
          <ul className="claim-list">
            {items.map((c) => (
              <li key={c.id}>
                <a className="claim-row" href={`#claims/${c.id}`}>
                  <span>
                    <strong>
                      {c.reference} · {t(c.claimTypeLabel)}
                    </strong>
                    {c.source === 'hospital_billed' && <BilledByHospital />}
                    <span className="claim-meta">
                      {c.caseReference}
                      {c.amountClaimed !== null && ` · ${money(c.amountClaimed, c.currency)}`}
                    </span>
                    <ClaimTracks claim={c} />
                  </span>
                  <ChevronRight size={18} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const blank = (): ClaimDraft => ({
  localId: crypto.randomUUID(),
  savedAt: new Date().toISOString(),
  caseId: '',
  travellerIndex: 0,
  claimType: '',
  incidentDate: '',
  incidentPlace: '',
  amount: '',
  medicalSummary: '',
  payoutBank: '',
  payoutLast4: '',
  documents: [],
});
const fileTypes = ['image/jpeg', 'image/png', 'application/pdf'] as const;
const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

async function uploadFile(me: Me, caseId: string, blob: Blob) {
  const response = await fetch(
    `/api/v1/uploads?purpose=supporting_document&caseId=${encodeURIComponent(caseId)}`,
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': blob.type, 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId },
      body: blob,
    },
  );
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new ApiError(response.status, data?.error?.message ?? 'Upload failed.');
  }
  return (await response.json()) as { id: string };
}

function NewClaim({ me, draftId }: { me: Me; draftId: string | null }) {
  const isOnline = useOnline();
  const [options, setOptions] = useState<ClaimOptions | null>(() =>
    loadOptions<ClaimOptions>(me.userId),
  );
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [draft, setDraft] = useState<ClaimDraft>(
    () => (draftId && loadDrafts(me.userId).find((d) => d.localId === draftId)) || blank(),
  );
  const files = useRef<Record<string, Blob>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    api<ClaimOptions>('/claims/options', me, 'GET', undefined, abort.signal)
      .then((o) => {
        setOptions(o);
        saveOptions(me.userId, o);
      })
      .catch(() => !abort.signal.aborted && setOptionsFailed(true));
    return () => abort.abort();
  }, [me]);

  // L5: with only one trip that has started, it is chosen already (its first insured person
  // is the default below).
  const onlyTrip = (() => {
    const begun = options?.policies.filter((p) => p.startDate <= today()) ?? [];
    return begun.length === 1 ? begun[0].caseId : '';
  })();
  useEffect(() => {
    if (onlyTrip && !draft.caseId)
      setDraft((d) => (d.caseId ? d : { ...d, caseId: onlyTrip, travellerIndex: 0 }));
  }, [onlyTrip, draft.caseId]);

  const policy = options?.policies.find((p) => p.caseId === draft.caseId) ?? null;
  const type: ClaimTypeOption | null =
    options?.claimTypes.types.find((x) => x.code === draft.claimType) ?? null;
  const missing = type
    ? missingDocuments(
        type.requiredDocuments,
        draft.documents.map((d) => d.document),
      )
    : [];
  const set = <K extends keyof ClaimDraft>(key: K, value: ClaimDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const addFile = async (document: string, file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!(fileTypes as readonly string[]).includes(file.type) && !file.type.startsWith('image/')) {
      setError(new ApiError(415, t('Choose a photo or a PDF file.')));
      return;
    }
    const blob = await compressImage(file);
    if (blob.size > 10 * 1024 * 1024) {
      setError(new ApiError(413, t('The file is larger than 10 MB.')));
      return;
    }
    const mediaType = (
      fileTypes.includes(blob.type as (typeof fileTypes)[number]) ? blob.type : 'image/jpeg'
    ) as DraftDocument['mediaType'];
    files.current[document] = blob;
    const dataUrl = blob.size <= 1_500_000 ? await blobToDataUrl(blob) : undefined;
    setDraft((d) => ({
      ...d,
      documents: [
        ...d.documents.filter((x) => x.document !== document),
        { document, mediaType, byteSize: blob.size, ...(dataUrl ? { dataUrl } : {}) },
      ],
    }));
  };

  const save = () => {
    const ok = saveDraft(me.userId, draft);
    setStatus(
      ok
        ? t('Draft saved on this phone. Send it when you are online.')
        : t('This phone has no room to save the draft.'),
    );
    if (ok && !draftId) history.replaceState(null, '', `#claims/draft/${draft.localId}`);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setStatus(null);
    if (!isOnline) {
      save();
      return;
    }
    if (!policy || !type) return;
    // Whole kip with or without separators (H6): the same rule as GOP amounts.
    const amountClaimed = parseAmount(draft.amount, policy.currency);
    if (amountClaimed === null || amountClaimed < 1) {
      setError(
        new ApiError(422, t('Use whole kip, for example 1500000 or 1,500,000.'), [
          { path: 'amountClaimed', message: 'Use whole kip.' },
        ]),
      );
      return;
    }
    setBusy(true);
    let current = draft;
    try {
      let claim: ClaimDetail;
      if (current.serverId) claim = await api<ClaimDetail>(`/claims/${current.serverId}`, me);
      else {
        claim = await api<ClaimDetail>('/claims', me, 'POST', {
          caseId: current.caseId,
          travellerIndex: current.travellerIndex,
          claimType: current.claimType,
          incidentDate: current.incidentDate,
          incidentPlace: current.incidentPlace,
          amountClaimed,
          payoutBank: current.payoutBank,
          payoutLast4: current.payoutLast4,
          ...(type.medical && current.medicalSummary.trim()
            ? { medicalSummary: current.medicalSummary.trim() }
            : {}),
        });
        current = { ...current, serverId: claim.id };
        setDraft(current);
        saveDraft(me.userId, current);
      }
      for (const doc of current.documents) {
        if (claim.documents.some((d) => d.document === doc.document)) continue;
        const blob =
          files.current[doc.document] ?? (doc.dataUrl ? dataUrlToBlob(doc.dataUrl) : null);
        if (options?.uploads && blob) {
          const uploaded = await uploadFile(me, current.caseId, blob);
          claim = await api<ClaimDetail>(`/claims/${claim.id}/documents`, me, 'POST', {
            document: doc.document,
            uploadId: uploaded.id,
          });
        } else
          claim = await api<ClaimDetail>(`/claims/${claim.id}/documents`, me, 'POST', {
            document: doc.document,
            mediaType: doc.mediaType,
            byteSize: doc.byteSize,
          });
      }
      await api<ClaimDetail>(`/claims/${claim.id}/submit`, me, 'POST', {});
      removeDraft(me.userId, current.localId);
      location.hash = `#claims/${claim.id}`;
    } catch (e) {
      if (!(e instanceof ApiError)) save();
      setError(
        e instanceof ApiError
          ? e
          : new ApiError(0, t('No connection. The draft is saved on this phone.')),
      );
    } finally {
      setBusy(false);
    }
  };

  if (!options)
    return optionsFailed ? (
      <StateMessage
        level={1}
        icon={<WifiOff size={28} />}
        title={t('Claims need a connection the first time')}
        body={<p>{t('Open this page once online; then you can prepare a claim offline.')}</p>}
        tone="offline"
      />
    ) : (
      <div className="panel loading" role="status">
        {t('Loading…')}
      </div>
    );
  // Test finding 10: a claim is for something that already happened, so only started trips.
  const started = options.policies.filter((p) => p.startDate <= today());
  if (!started.length)
    return (
      <div className="claims">
        <h1>{t('Start a claim')}</h1>
        <SyntheticClaimNotice />
        <StateMessage
          icon={<FileWarning size={28} />}
          title={
            options.policies.length ? t('No trip has started yet') : t('No paid trip to claim on')
          }
          body={
            <p>
              {options.policies.length
                ? t('You can start a claim once your trip begins.')
                : t('A claim needs a trip with a successful (demonstration) payment.')}
            </p>
          }
          action={{ label: t('Trips'), href: '#trips' }}
        />
      </div>
    );
  return (
    <form className="claims claim-form" onSubmit={submit} noValidate={false}>
      <a className="back-link" href="#claims">
        {t('Back to claims')}
      </a>
      <h1>{t('Start a claim')}</h1>
      <SyntheticClaimNotice />
      {!isOnline && (
        <p className="claims-offline" role="status">
          <WifiOff size={18} aria-hidden="true" />{' '}
          {t('You are offline. Save the draft on this phone and send it when you are online.')}
        </p>
      )}
      <ErrorBox error={error} clear={() => setError(null)} />
      <fieldset>
        <legend>{t('1. Trip and traveller')}</legend>
        <Field label={t('Trip')}>
          <select
            required
            value={draft.caseId}
            onChange={(e) => setDraft((d) => ({ ...d, caseId: e.target.value, travellerIndex: 0 }))}
          >
            <option value="">{t('Choose a trip')}</option>
            {started.map((p) => (
              <option key={p.caseId} value={p.caseId}>
                {p.reference} · {p.destination} · {date(p.startDate)}
              </option>
            ))}
          </select>
        </Field>
        {policy && (
          <Field label={t('Insured person')}>
            <select
              value={draft.travellerIndex}
              onChange={(e) => set('travellerIndex', Number(e.target.value))}
            >
              {policy.travellers.map((p) => (
                <option key={p.index} value={p.index}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </fieldset>
      <fieldset>
        <legend>{t('2. What are you claiming for?')}</legend>
        <div className="claim-types">
          {options.claimTypes.types.map((x) => (
            <label key={x.code} className={draft.claimType === x.code ? 'selected' : ''}>
              <input
                type="radio"
                name="claim-type"
                required
                value={x.code}
                checked={draft.claimType === x.code}
                onChange={() => set('claimType', x.code)}
              />
              <span>{t(x.label)}</span>
            </label>
          ))}
        </div>
        {type && (
          <div className="claim-required">
            <h3>{t('Documents you need')}</h3>
            <ul>
              {type.requiredDocuments.map((doc) => (
                <li key={doc}>{t(doc)}</li>
              ))}
            </ul>
            <p className="claim-meta">
              {t('File within {days} days of the incident.').replace(
                '{days}',
                String(type.maxDaysToFile),
              )}
            </p>
          </div>
        )}
      </fieldset>
      {type && (
        <>
          <fieldset>
            <legend>{t('3. What happened')}</legend>
            <Field label={t('Date of the incident')}>
              <input
                type="date"
                required
                min={policy?.startDate}
                max={policy && policy.endDate > today() ? today() : policy?.endDate}
                value={draft.incidentDate}
                onChange={(e) => set('incidentDate', e.target.value)}
              />
            </Field>
            <Field
              label={t('Town or province')}
              hint={t('A town or province only, not a street address.')}
            >
              <input
                required
                maxLength={60}
                value={draft.incidentPlace}
                onChange={(e) => set('incidentPlace', e.target.value)}
              />
            </Field>
            <Field label={`${t('Amount claimed')} (${policy?.currency ?? 'LAK'})`}>
              <input
                required
                inputMode={policy?.currency && policy.currency !== 'LAK' ? 'decimal' : 'numeric'}
                autoComplete="off"
                value={draft.amount}
                onChange={(e) => set('amount', e.target.value.trim())}
              />
            </Field>
            <AmountEcho text={draft.amount} currency={policy?.currency ?? 'LAK'} />
            {type.medical && (
              <Field
                label={t('Medical details (optional)')}
                hint={t(
                  'Seen only by you and the insurer’s medical reviewers. No passport or ID numbers.',
                )}
              >
                <textarea
                  rows={4}
                  maxLength={1000}
                  value={draft.medicalSummary}
                  onChange={(e) => set('medicalSummary', e.target.value)}
                />
              </Field>
            )}
          </fieldset>
          <fieldset>
            <legend>{t('4. Documents')}</legend>
            <p className="claim-meta">
              {options.uploads
                ? t('Photos are made smaller on this phone before they are sent.')
                : t(
                    'File upload is not switched on: only the document name, type and size are sent.',
                  )}
            </p>
            <ul className="claim-docs">
              {type.requiredDocuments.map((doc) => {
                const held = draft.documents.find((d) => d.document === doc);
                return (
                  <li key={doc} className={held ? 'held' : ''}>
                    <span>
                      {held ? (
                        <FileCheck2 size={18} aria-hidden="true" />
                      ) : (
                        <FileWarning size={18} aria-hidden="true" />
                      )}{' '}
                      {t(doc)}
                      {held && <span className="claim-meta"> · {kb(held.byteSize)}</span>}
                    </span>
                    <label className="button secondary claim-file">
                      <Camera size={18} aria-hidden="true" />
                      <span>{held ? t('Replace') : t('Add photo or file')}</span>
                      <input
                        type="file"
                        className="visually-hidden"
                        accept="image/*,application/pdf"
                        capture="environment"
                        aria-label={`${t('Add photo or file')}: ${t(doc)}`}
                        onChange={(e) => void addFile(doc, e.target.files?.[0])}
                      />
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          <fieldset>
            <legend>{t('5. Payout account (synthetic)')}</legend>
            <p className="claim-meta">
              {t('Only the bank name and the last four digits are kept. No real payout is made.')}
            </p>
            <Field label={t('Bank name')}>
              <input
                required
                maxLength={80}
                value={draft.payoutBank}
                onChange={(e) => set('payoutBank', e.target.value)}
              />
            </Field>
            <Field label={t('Last four digits of the account')}>
              <input
                required
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={4}
                autoComplete="off"
                value={draft.payoutLast4}
                onChange={(e) => set('payoutLast4', e.target.value.replace(/\D/g, '').slice(0, 4))}
              />
            </Field>
          </fieldset>
        </>
      )}
      {status && (
        <p className="claim-status" role="status">
          {status}
        </p>
      )}
      <div className="claim-actions">
        <button type="button" className="button secondary" onClick={save}>
          <Save size={18} aria-hidden="true" /> {t('Save draft on this phone')}
        </button>
        <button
          type="submit"
          className="button primary"
          disabled={busy || !isOnline || !type || missing.length > 0}
        >
          <Send size={18} aria-hidden="true" /> {t('Submit claim')}
        </button>
      </div>
      {type && missing.length > 0 && (
        <p className="claim-meta">
          {t('Still needed:')} {missing.map((d) => t(d)).join(', ')}
        </p>
      )}
    </form>
  );
}

function ClaimView({ me, id }: { me: Me; id: string }) {
  const [claim, setClaim] = useState<ClaimDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState('');
  const [appeal, setAppeal] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const load = useCallback(
    (signal?: AbortSignal) =>
      api<ClaimDetail>(`/claims/${id}`, me, 'GET', undefined, signal)
        .then(setClaim)
        .catch((e: Error) => !signal?.aborted && setFailed(e.message)),
    [id, me],
  );
  useEffect(() => {
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [load]);
  const act = async (path: string, body: unknown) => {
    setBusy(true);
    setError(null);
    try {
      setClaim(await api<ClaimDetail>(`/claims/${id}/${path}`, me, 'POST', body));
      setReply('');
      setAppeal('');
      heading.current?.focus();
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, (e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  if (failed)
    return (
      <StateMessage
        level={1}
        icon={<FileWarning size={28} />}
        title={t('Claim could not be loaded')}
        body={<p>{failed}</p>}
        action={{ label: t('Back to claims'), href: '#claims' }}
      />
    );
  if (!claim)
    return (
      <div className="panel loading" role="status">
        {t('Loading…')}
      </div>
    );
  const last = claim.decisions[claim.decisions.length - 1];
  const billed = claim.source === 'hospital_billed';
  const canAppeal =
    !billed &&
    !!last &&
    last.round === 1 &&
    !claim.appeal &&
    claim.moneyStatus === 'not_started' &&
    (claim.decisionStatus === 'declined' || claim.decisionStatus === 'partially_approved');
  const canWithdraw =
    !billed &&
    ['submitted', 'needs_info', 'resubmitted'].includes(claim.requestStatus) &&
    claim.decisionStatus === 'pending';
  const asked = [...claim.messages].reverse().find((m) => m.kind === 'needs_info');
  return (
    <div className="claims claim-detail">
      <a className="back-link" href="#claims">
        {t('Back to claims')}
      </a>
      <h1 tabIndex={-1} ref={heading}>
        {claim.reference}
      </h1>
      <p className="claim-meta">
        {t(claim.claimTypeLabel)} · {claim.caseReference} · {date(claim.incidentDate)}
        {claim.amountClaimed !== null && ` · ${money(claim.amountClaimed, claim.currency)}`}
      </p>
      {billed && (
        <p className="claim-meta">
          <BilledByHospital />{' '}
          {t('The hospital billed your insurer directly on its guarantee of payment.')}
        </p>
      )}
      <SyntheticClaimNotice />
      <ClaimTracks claim={claim} />
      <ErrorBox error={error} clear={() => setError(null)} />
      {claim.requestStatus === 'needs_info' && (
        <section className="panel claim-ask" aria-labelledby="claim-ask">
          <h2 id="claim-ask">{t('The insurer asks for more information')}</h2>
          {asked && <blockquote>{asked.body}</blockquote>}
          <Field
            label={t('Your answer')}
            hint={t('No ID numbers or medical details here; medical details go in your claim.')}
          >
            <textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} />
          </Field>
          <button
            type="button"
            className="button primary"
            disabled={busy || reply.trim().length < 2}
            onClick={() => void act('reply', { message: reply.trim() })}
          >
            <Send size={18} aria-hidden="true" /> {t('Send answer')}
          </button>
        </section>
      )}
      {last && (
        <section className="panel" aria-labelledby="claim-decision">
          <h2 id="claim-decision">
            {last.round === 2 ? t('Appeal decision') : t('Insurer decision')}
          </h2>
          <p>
            <strong>{t(decisionLabel[last.outcome])}</strong>
            {last.approvedAmount !== null && ` · ${money(last.approvedAmount, claim.currency)}`}
          </p>
          <p>{last.reason}</p>
        </section>
      )}
      {canAppeal && (
        <section className="panel" aria-labelledby="claim-appeal">
          <h2 id="claim-appeal">{t('Appeal this decision')}</h2>
          <p className="claim-meta">
            {t('One appeal per decision. A different reviewer at the insurer looks at it again.')}
          </p>
          <Field label={t('Why should the insurer look again?')}>
            <textarea rows={3} value={appeal} onChange={(e) => setAppeal(e.target.value)} />
          </Field>
          <button
            type="button"
            className="button primary"
            disabled={busy || appeal.trim().length < 10}
            onClick={() => void act('appeal', { reason: appeal.trim() })}
          >
            {t('Send appeal')}
          </button>
        </section>
      )}
      <section aria-labelledby="claim-timeline">
        <h2 id="claim-timeline">{t('Timeline')}</h2>
        <Timeline
          entries={claim.events.map((e, i) => ({
            key: String(i),
            title: eventLabel(e.track, e.status),
            time: e.createdAt,
            tone: timelineTone(e.status),
          }))}
        />
      </section>
      <section aria-labelledby="claim-documents">
        <h2 id="claim-documents">{t('Documents')}</h2>
        <ul className="claim-docs">
          {billed && (
            <li className="held">
              <span>
                <FileCheck2 size={18} aria-hidden="true" /> {t(claim.requiredDocuments[0])}
              </span>
            </li>
          )}
          {claim.documents.map((d) => (
            <li key={d.id} className="held">
              <span>
                <FileCheck2 size={18} aria-hidden="true" /> {t(d.document)}
                <span className="claim-meta">
                  {' '}
                  · {kb(d.byteSize)} · {d.uploadId ? t('File sent') : t('Details only')}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="claim-facts">
        <h2 id="claim-facts">{t('Claim details')}</h2>
        <dl className="claim-facts">
          <dt>{t('Town or province')}</dt>
          <dd>{claim.incidentPlace}</dd>
          <dt>{t('Payout account (synthetic)')}</dt>
          <dd>{billed ? t(claim.payoutBank) : `${claim.payoutBank} ···· ${claim.payoutLast4}`}</dd>
          {claim.medicalSummary && (
            <>
              <dt>{t('Medical details')}</dt>
              <dd>{claim.medicalSummary}</dd>
            </>
          )}
        </dl>
      </section>
      {canWithdraw && (
        <button
          type="button"
          className="button secondary danger-text"
          disabled={busy}
          onClick={() => void act('withdraw', {})}
        >
          {t('Withdraw claim')}
        </button>
      )}
    </div>
  );
}
