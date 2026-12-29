import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Countdown, DemoLaoQr } from './DemoLaoQr';
import { bandFor } from '../../shared/products';
import { pointLabel } from '../../shared/checkpointNames';
import { productText, useCatalog } from '../catalog';
import { insurerName, useInsurers } from '../insurers';
import { ArrowUpRight, Check, ArrowLeft, AlertCircle, Download, LockKeyhole } from 'lucide-react';
import type { CaseDetail, ImportPage } from '../../shared/contracts';
import {
  api,
  label,
  money,
  date,
  destinationLabel,
  shownStatus,
  type ActionProps,
  dateTime,
} from '../lib';
import { Field, Badge, PageHeading } from '../components';
import { t } from '../i18n';
import { type StepState, JourneyStep, StatusBoard, useCoverChoice } from './shared';
import { GroupVerification } from './GroupVerification';
import { IndividualPolicy } from './IndividualPolicy';
import { CoverChoice } from './CoverChoice';
import { DraftEditor } from './DraftEditor';
import { AuditTrail } from '../ui/AuditTrail';
import { MobilePayment } from './MobilePayment';
import { ResultStatus } from './ResultStatus';
import { isEnabled } from '../flags';
import { SaveTravellers } from '../traveller/SaveTravellers';
import { replacementMoney } from '../../shared/replacement';
import { buyAgainApplication } from '../../shared/buyAgain';
import { vientianeToday } from '../../shared/tripDates';

// Hospital guarantee of payment on the traveller's timeline (ADR-042): own chunk, `gop` only.
const GopTimeline = lazy(() =>
  import('../traveller/GopTimeline').then((m) => ({ default: m.GopTimeline })),
);
export function ApplicationDetail({
  detail: d,
  me,
  busy,
  act,
  traveller = false,
}: ActionProps & {
  detail: CaseDetail;
  /** Inside the phone traveller app (ADR-024/027): sticky actions, LaoQR flow, three statuses. */
  traveller?: boolean;
}) {
  // shortcut: draft plan choice is local until quoted; persist it when approved product terms exist.
  const insurers = useInsurers();
  const products = useCatalog();
  // Test finding 5: the step 1 editor's unsaved changes, saved by Submit before it submits.
  const editorSave = useRef<(() => Promise<CaseDetail | null>) | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [attested, setAttested] = useState(false),
    [accepted, setAccepted] = useState(false),
    [paymentMethod, setPaymentMethod] = useState<'card' | 'lao_qr'>('lao_qr'),
    [changeCover, setChangeCover] = useState(false),
    [bindOutcome, setBindOutcome] = useState('confirm'),
    [imports, setImports] = useState(d.imports),
    [importsNextCursor, setImportsNextCursor] = useState(d.importsNextCursor),
    [importsBusy, setImportsBusy] = useState(false),
    [importsError, setImportsError] = useState(false);
  // No insurer is pre-selected for a new case (the platform must not steer business to one
  // insurer); the user's own choice in the draft carries into the cover step (finding 5).
  const { insurerId, setInsurerId, productId, setProductId } = useCoverChoice(d, me);
  const importAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    setImports(d.imports);
    setImportsNextCursor(d.importsNextCursor);
    setImportsBusy(false);
    setImportsError(false);
    return () => {
      importAbort.current?.abort();
      importAbort.current = null;
    };
  }, [d.id, d.imports, d.importsNextCursor, me.tenantId]);
  async function loadOlderImports() {
    if (!importsNextCursor || importAbort.current) return;
    const abort = new AbortController();
    importAbort.current = abort;
    setImportsBusy(true);
    setImportsError(false);
    try {
      const query = new URLSearchParams({ cursor: importsNextCursor });
      const page = await api<ImportPage>(
        `/cases/${d.id}/imports?${query}`,
        me,
        'GET',
        undefined,
        abort.signal,
      );
      if (!abort.signal.aborted) {
        setImports((current) => [...current, ...page.items]);
        setImportsNextCursor(page.nextCursor);
      }
    } catch {
      if (!abort.signal.aborted) setImportsError(true);
    } finally {
      if (!abort.signal.aborted) setImportsBusy(false);
      if (importAbort.current === abort) importAbort.current = null;
    }
  }
  useEffect(() => {
    setAttested(false);
    setAccepted(false);
  }, [d.id, d.version]);
  useEffect(() => {
    setChangeCover(false);
  }, [d.id]);
  const payment = d.payments[0],
    q = d.quotes.find((q) => q.id === payment?.quoteId) ?? d.quotes[0],
    quoteExpired = q ? new Date(q.expiresAt).getTime() <= Date.now() : false,
    canSubmit = me.role !== 'preparer';
  // An individual reads the submission count (first submission = version 1); the group and
  // operator views keep the case version that reviews, quotes and endorsements cite.
  const shownVersion = d.kind === 'individual' ? d.submissionNumber : d.version;
  const draftEntry =
    d.tour && !['RETURNED', 'REJECTED'].includes(d.tour.status) ? d.tour.payload : d.payload;
  const shownEntry = d.snapshotId
    ? d.kind === 'group'
      ? d.insuranceEntry
      : d.payload
    : draftEntry;
  useEffect(() => {
    if (q) {
      setInsurerId(q.insurerId);
      setProductId(q.productId);
    }
  }, [d.id, q?.id]);
  // One folding form: a finished step collapses to its summary and the next step opens.
  const paid = payment?.status === 'SIMULATED_SUCCEEDED';
  // The insurer's own answer from its workspace (ADR-034 amendment): once it decided, the
  // agency only records that answer; while it decides there, the agency waits.
  const insurerTask = d.insurerTask;
  const insurerFinal =
    insurerTask?.status === 'ACCEPTED_DEMO' || insurerTask?.status === 'DECLINED_DEMO'
      ? insurerTask.status
      : null;
  const insurerWaits = !insurerFinal && Boolean(insurerTask?.insurerDecides);
  const complete = d.status === 'DEMO_COMPLETE';
  const active = d.status === 'DRAFT' ? 1 : paid || d.bind ? 3 : 2;
  const stateOf = (i: number): StepState =>
    complete || i < active ? 'done' : i === active ? 'active' : 'locked';
  const [openSteps, setOpenSteps] = useState<Record<number, boolean>>({});
  const stepHeads = useRef<(HTMLButtonElement | null)[]>([]);
  const lastActive = useRef(active);
  const goToStep = (i: number) => {
    const head = stepHeads.current[i];
    head?.focus({ preventScroll: true });
    head?.scrollIntoView({
      block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  };
  useEffect(() => {
    const from = lastActive.current;
    lastActive.current = active;
    // A phone payment that just succeeded keeps focus on its receipt (see receiptOpen).
    setOpenSteps({});
    if (from !== active && !(traveller && from === 2 && active === 3)) goToStep(active);
  }, [d.id, active]);
  // A draft without a destination keeps step 1 open so the trip can be completed first.
  const tripIncomplete =
    d.status === 'DRAFT' &&
    !d.destination?.trim() &&
    !(d.tour && !['RETURNED', 'REJECTED'].includes(d.tour.status));
  // M5: after a phone payment succeeds, its receipt stays open beside the unlocked insurer
  // step until the traveller continues or the insurer answers.
  const receiptOpen = traveller && paid && !d.bind && !complete;
  const isOpen = (i: number) =>
    openSteps[i] ??
    (complete ? i === 3 : i === active || (i === 0 && tripIncomplete) || (i === 2 && receiptOpen));
  const stepProps = (i: number) => ({
    index: i,
    state: stateOf(i),
    open: isOpen(i),
    onToggle: () => setOpenSteps((s) => ({ ...s, [i]: !isOpen(i) })),
    headRef: (el: HTMLButtonElement | null) => {
      stepHeads.current[i] = el;
    },
  });
  // Earlier steps stay editable: a draft edits in place; a submitted, unpaid version revises.
  const tripEditable =
    d.status === 'DRAFT' && !(d.tour && !['RETURNED', 'REJECTED'].includes(d.tour.status));
  const canRevise = canSubmit && d.status !== 'DRAFT' && !paid;
  // A paid individual trip is changed by replacing its ePolicy (ADR-103).
  const cancelled = d.status === 'CANCELLED';
  const canReplace =
    canSubmit &&
    d.kind === 'individual' &&
    d.status !== 'DRAFT' &&
    paid &&
    !d.replacement &&
    !cancelled;
  const discardChange = () =>
    void act(() =>
      api(`/cases/${d.id}/replacement/discard`, me, 'POST', { expectedVersion: d.version }),
    );
  // Premium already held from the replaced version: only the difference is charged.
  const change = d.credit && q ? replacementMoney(q.amountMinor, d.credit.heldMinor) : null;
  // G9: an individual trip that was paid (or cancelled after payment) can be bought again:
  // a new draft with the same travellers and destination, dates from tomorrow.
  const canBuyAgain =
    me.role === 'customer' && d.kind === 'individual' && (paid || cancelled) && !d.replacement;
  const buyAgain = () =>
    void act(async () => {
      const next = await api<CaseDetail>(
        '/cases',
        me,
        'POST',
        buyAgainApplication(d.payload, vientianeToday()),
      );
      location.hash = 'case/' + next.id;
    });
  const revise = () =>
    void act(() => api(`/cases/${d.id}/revise`, me, 'POST', { expectedVersion: d.version }));
  // G3 (ADR-104): a declined attempt leaves the payment open, so the desk retries in place
  // and may switch between card and LaoQR; only one attempt can ever succeed.
  const lastAttempt = payment?.attempts[0] ?? null;
  const switchable = payment?.method === 'card' || payment?.method === 'lao_qr';
  const deskOutcome = (outcome: 'success' | 'failure') =>
    void act(async () => {
      // An older payment kind takes no attempts: its outcome is recorded on the payment.
      if (!switchable)
        return void (await api(`/payments/${payment!.id}/simulate`, me, 'POST', { outcome }));
      const open =
        lastAttempt?.status === 'PENDING'
          ? lastAttempt
          : await api<{ id: string }>(`/payments/${payment!.id}/attempts`, me, 'POST', {
              idempotencyKey: crypto.randomUUID(),
              simulated: true,
            });
      await api(`/payment-attempts/${open.id}/simulate`, me, 'POST', { outcome });
    });
  const switchMethod = (method: 'card' | 'lao_qr') =>
    void act(() =>
      api(`/quotes/${q!.id}/payment`, me, 'POST', {
        idempotencyKey: crypto.randomUUID(),
        method,
      }),
    );
  // In the traveller app the step's primary action sticks above the bottom tab bar.
  const primary = (node: ReactNode) =>
    traveller ? <div className="sticky-action">{node}</div> : node;
  const mobilePay =
    traveller &&
    !!q?.acceptedAt &&
    !(quoteExpired && !payment) &&
    !(change && !change.chargeMinor) &&
    (!payment ||
      (payment.method !== 'legacy_demo' &&
        payment.method !== 'credit' &&
        payment.status !== 'SIMULATED_FAILED'));
  // A draft edits trip details inside step 1; DraftEditor renders its trip fields into this slot.
  const [tripSlot, setTripSlot] = useState<HTMLDivElement | null>(null);
  const travellers = `${d.travellerCount} ${t(d.travellerCount === 1 ? 'traveller' : 'travellers')}`;
  const entryText = shownEntry?.entryBorder
    ? pointLabel(shownEntry.entryPoint, shownEntry.entryBorder)
    : shownEntry?.entryPoint;
  const summaries = [
    `${destinationLabel(d.destination)} · ${date(d.startDate)} – ${date(d.endDate)}`,
    d.status === 'DRAFT'
      ? `${travellers} · ${t('draft')}`
      : `${t('Submitted version')} ${shownVersion} · ${travellers}`,
    q
      ? `${q.productName} · ${money(q.amountMinor, q.currency)} · ${
          payment ? label(payment.status) : t(q.acceptedAt ? 'terms accepted' : 'quote ready')
        }`
      : active < 2
        ? t('Opens after you submit step 2')
        : t('Choose cover and get a quote'),
    complete
      ? t('Demonstration ePolicy record · no coverage')
      : d.bind
        ? label(d.bind.status)
        : active < 3
          ? t('Opens after payment')
          : t('Insurer outcome pending'),
  ];
  return (
    <>
      <a href="#applications" className="back-link">
        <ArrowLeft size={17} />
        {t('All applications')}
      </a>
      <PageHeading
        eyebrow={`${d.reference} · ${t('VERSION')} ${shownVersion}`}
        title={destinationLabel(d.destination)}
        subtitle={`${date(d.startDate)} – ${date(d.endDate)} · ${t(d.kind === 'group' ? 'Group tour' : 'Individual trip')}`}
        action={<Badge value={shownStatus(d)} />}
      />
      {d.replacement && (
        <div className="notice replace-banner" role="status">
          <strong>{t('You are changing a paid ePolicy')}</strong>
          <span>
            {t(
              d.replacement.namesOnly
                ? 'The trip has started, so only traveller names can change. Your current ePolicy stays valid until the new one is issued; the name fix is free.'
                : 'Your current ePolicy stays valid until the new one is issued. What you already paid counts as credit: you pay only the difference, and travellers you remove are refunded in full.',
            )}
          </span>
          {canSubmit && !paid && (
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={discardChange}
            >
              {t('Discard the change')}
            </button>
          )}
        </div>
      )}
      {d.replacedVersions > 0 && !d.replacement && paid && (
        <p className="notice" role="status">
          {t(
            'This ePolicy replaced an earlier version. The earlier ePolicy is marked Replaced and its QR no longer confirms cover.',
          )}
        </p>
      )}
      {canBuyAgain && (
        <div className="notice buy-again" role="note">
          <span>
            {t(
              'Travelling again? Start a new trip with the same travellers and destination. The dates start tomorrow; you can change them, choose cover and pay as usual.',
            )}
          </span>
          <button type="button" className="button secondary" disabled={busy} onClick={buyAgain}>
            {t('Buy again')}
          </button>
        </div>
      )}
      <div className="detail-layout">
        <section className="journey" aria-label={t('Application steps')}>
          <JourneyStep
            {...stepProps(0)}
            editable={tripEditable || canRevise}
            summary={summaries[0]}
          >
            {tripEditable ? (
              <div ref={setTripSlot} className="trip-slot" />
            ) : (
              <>
                <dl className="summary-grid">
                  <div>
                    <dt>{t('Destination')}</dt>
                    <dd>{destinationLabel(d.destination)}</dd>
                  </div>
                  <div>
                    <dt>{t('Requested dates')}</dt>
                    <dd>
                      {date(d.startDate)} – {date(d.endDate)}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Planned entry')}</dt>
                    <dd>{entryText ?? t('Not recorded')}</dd>
                  </div>
                  <div>
                    <dt>{t('Trip type')}</dt>
                    <dd>{d.kind === 'group' ? t('Group tour') : t('Individual trip')}</dd>
                  </div>
                </dl>
                {canRevise ? (
                  <div className="journey-edit">
                    <p className="muted">
                      {t(
                        'This version is submitted and frozen. To change the trip, create a revision; it opens a new draft before payment.',
                      )}
                    </p>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busy}
                      onClick={revise}
                    >
                      {t('Create a revision to edit')}
                    </button>
                  </div>
                ) : canReplace ? (
                  <div className="journey-edit replace-policy">
                    <p className="muted">
                      {t(
                        'Need to add or remove a traveller or fix a name? Change this ePolicy: what you already paid counts as credit, so you pay only the difference. Travellers removed before the trip starts are refunded in full, and a name fix is free. Once the trip starts, only names can change. Your current ePolicy stays valid until the new one is issued.',
                      )}
                    </p>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busy}
                      onClick={revise}
                    >
                      {t('Change travellers or fix a name')}
                    </button>
                  </div>
                ) : cancelled ? (
                  <p className="muted">
                    {t('This trip was cancelled with an approved refund. It cannot be changed.')}
                  </p>
                ) : (
                  d.status !== 'DRAFT' && (
                    <p className="muted">
                      {t('Paid versions stay frozen. A change needs a new application.')}
                    </p>
                  )
                )}
              </>
            )}
          </JourneyStep>
          <JourneyStep {...stepProps(1)} editable={canRevise} summary={summaries[1]}>
            {d.status === 'DRAFT' ? (
              <>
                {d.tour && !['RETURNED', 'REJECTED'].includes(d.tour.status) ? (
                  <div className="frozen-summary">
                    <h3>{t('Shared trip and roster frozen')}</h3>
                    <p>
                      {t('TeleTour version')} {d.tour.version} {t('uses these')} {d.travellerCount}{' '}
                      {t(
                        'travellers. You can submit insurance from this trip while review continues. Shared details need a versioned amendment before they can change.',
                      )}
                    </p>
                  </div>
                ) : (
                  <DraftEditor
                    detail={d}
                    me={me}
                    busy={busy}
                    act={act}
                    insurerId={insurerId}
                    onInsurerChange={setInsurerId}
                    productId={productId}
                    onProductChange={setProductId}
                    tripSlot={tripSlot}
                    traveller={traveller}
                    saveRef={editorSave}
                    onDirtyChange={setEditorDirty}
                  />
                )}
                <div className="journey-checks">
                  <h3>{t('Application checks')}</h3>
                  {d.errors.length ? (
                    <ul className="validation-list">
                      {d.errors.map((e, i) => (
                        <li key={i}>
                          <AlertCircle size={16} />
                          {t(e.message)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="success-copy">
                      <Check size={17} />
                      {t('Your saved draft passes the application checks.')}
                    </p>
                  )}
                  <p className="fineprint">
                    {t('Checks apply to the saved draft. Save your changes before submitting.')}
                  </p>
                  {me.demoWorkflows === false && (
                    <p className="notice" role="note">
                      {t(
                        'Submitting, payment and cover are not available here yet: no partner contract is live. You can prepare and save a draft, but you cannot submit or pay for it.',
                      )}
                    </p>
                  )}
                  {canSubmit && (
                    <>
                      <label className="check-label">
                        <input
                          type="checkbox"
                          checked={attested}
                          onChange={(e) => setAttested(e.target.checked)}
                        />
                        {t(
                          'I have checked the traveller details and attest to this synthetic submission.',
                        )}
                      </label>
                      {primary(
                        <button
                          className="button primary"
                          disabled={busy || !attested || (d.errors.length > 0 && !editorDirty)}
                          onClick={() =>
                            void act(async () => {
                              const saved = (await editorSave.current?.()) ?? null;
                              // A save that leaves check errors stops here; the list shows them.
                              if (saved && saved.errors.length) return;
                              return api(`/cases/${d.id}/submit`, me, 'POST', {
                                expectedVersion: saved?.version ?? d.version,
                                idempotencyKey: crypto.randomUUID(),
                                attested: true,
                              });
                            })
                          }
                        >
                          {d.kind === 'individual'
                            ? t('Submit application')
                            : t('Submit frozen version')}{' '}
                          <ArrowUpRight size={16} />
                        </button>,
                      )}
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="frozen-summary">
                <div className="section-title">
                  <h3>
                    <LockKeyhole size={19} />
                    {t('Submitted version')}
                  </h3>
                  <span className="muted">v{shownVersion}</span>
                </div>
                <p>
                  {t(
                    'This insurance snapshot is frozen. A material change before payment creates a new draft.',
                  )}
                </p>
                <dl className="summary-grid">
                  <div>
                    <dt>{t('Travellers')}</dt>
                    <dd>{d.travellerCount}</dd>
                  </div>
                  <div>
                    <dt>{t('Snapshot')}</dt>
                    <dd>
                      <code>{d.snapshotHash?.slice(0, 16)}…</code>
                    </dd>
                  </div>
                </dl>
                <div className="traveller-summary">
                  {d.payload.travellers.map((person, i) => (
                    <div key={i}>
                      <span className="mini-avatar">{person.name[0]}</span>
                      <strong>{person.name}</strong>
                      <span>
                        {person.nationality} · ••••{person.documentNumber.slice(-3)}
                      </span>
                    </div>
                  ))}
                </div>
                {canSubmit && !d.payments.some((p) => p.status === 'SIMULATED_SUCCEEDED') && (
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() =>
                      void act(() =>
                        api(`/cases/${d.id}/revise`, me, 'POST', { expectedVersion: d.version }),
                      )
                    }
                  >
                    {t('Create a revision')}
                  </button>
                )}
              </div>
            )}
          </JourneyStep>
          <JourneyStep {...stepProps(2)} summary={summaries[2]}>
            {d.kind === 'group' &&
              ['TOURISM_REVIEW', 'SECURITY_REVIEW', 'CORRECTION_REQUIRED', 'REJECTED'].includes(
                d.status,
              ) && (
                <div className="journey-block">
                  <h3>{t('Earlier group review')}</h3>
                  <p className="muted">
                    {t(
                      'This version was submitted under the earlier review-first demonstration flow. Its assigned decisions must finish or the unpaid version must be revised before quoting.',
                    )}
                  </p>
                  {d.decisions.map((decision) => (
                    <p key={decision.stage}>
                      {decision.stage}: <Badge value={decision.outcome} /> {decision.reason}
                    </p>
                  ))}
                </div>
              )}
            {d.status === 'READY_FOR_QUOTE' &&
              canSubmit &&
              !payment &&
              (!q?.acceptedAt || quoteExpired) && (
                <div className="journey-block">
                  <h3>{t('Proposed cover')}</h3>
                  {insurerId && !changeCover ? (
                    <>
                      <dl className="summary-grid">
                        <div>
                          <dt>{t('Insurer')}</dt>
                          <dd>{insurerName(insurers.find((i) => i.id === insurerId)?.name)}</dd>
                        </div>
                        <div>
                          <dt>{t('Package')}</dt>
                          <dd>
                            {productText(
                              products.find((p) => p.id === productId),
                              'name',
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt>{t('Requested dates')}</dt>
                          <dd>
                            {date(d.startDate)} – {date(d.endDate)}
                          </dd>
                        </div>
                        <div>
                          <dt>{t('Travellers')}</dt>
                          <dd>{travellers}</dd>
                        </div>
                      </dl>
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy}
                        onClick={() => setChangeCover(true)}
                      >
                        {t('Change insurer or package')}
                      </button>
                    </>
                  ) : (
                    <CoverChoice
                      startDate={d.startDate}
                      endDate={d.endDate}
                      travellerCount={d.travellerCount}
                      insurerId={insurerId}
                      onInsurerChange={(id) => {
                        setChangeCover(true);
                        setInsurerId(id);
                      }}
                      productId={productId}
                      onProductChange={setProductId}
                      suggest={traveller}
                    >
                      <p>
                        {t('Planned entry:')} {entryText ?? t('Not recorded')}
                      </p>
                      <p>
                        {t('Requested cover:')} {date(d.startDate)} – {date(d.endDate)}
                      </p>
                      <p>
                        {d.travellerCount} {t('traveller(s) in the frozen roster.')}
                      </p>
                    </CoverChoice>
                  )}
                  {!insurerId && <p role="status">{t('Choose an insurer to get a quote.')}</p>}
                  {primary(
                    <button
                      className="button primary"
                      disabled={
                        busy ||
                        !!payment ||
                        !insurerId ||
                        !bandFor(productId, d.startDate, d.endDate, products)
                      }
                      onClick={() =>
                        void act(() =>
                          api(`/cases/${d.id}/quotes`, me, 'POST', { productId, insurerId }),
                        )
                      }
                    >
                      {quoteExpired
                        ? t('Request a fresh demonstration quote')
                        : t('Get demonstration quote')}
                    </button>,
                  )}
                </div>
              )}
            {q && (
              <div className="journey-block purchase-panel">
                <h3>{q.productName}</h3>
                <p className="muted">
                  {insurerName(insurers.find((i) => i.id === q.insurerId)?.name) ??
                    t('Legacy demonstration brand')}
                </p>
                <div className="quote-total">
                  <span>{t('Total illustrative premium')}</span>
                  <strong>{money(q.amountMinor, q.currency)}</strong>
                </div>
                {(change || (payment && payment.creditMinor > 0)) && (
                  <dl className="replace-money">
                    <div>
                      <dt>{t('Already paid on the earlier version')}</dt>
                      <dd>− {money(change?.creditMinor ?? payment!.creditMinor, q.currency)}</dd>
                    </div>
                    <div className="quote-total">
                      <dt>
                        {t(
                          (change?.refundMinor ?? payment!.refundMinor)
                            ? 'Refunded to you (demonstration)'
                            : 'To pay for this change',
                        )}
                      </dt>
                      <dd>
                        {money(
                          (change?.refundMinor ?? payment!.refundMinor) ||
                            (change?.chargeMinor ?? payment!.chargeMinor),
                          q.currency,
                        )}
                      </dd>
                    </div>
                  </dl>
                )}
                <p className="muted">
                  {d.travellerCount} {t('traveller(s) ·')}{' '}
                  {money(q.amountMinor / d.travellerCount, q.currency)}{' '}
                  {t('per person · requested dates')} {date(d.startDate)} – {date(d.endDate)}.
                </p>
                <p className="muted">
                  {t('Expires')}{' '}
                  {new Date(q.expiresAt).toLocaleTimeString('en-GB', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'Asia/Vientiane',
                  })}{' '}
                  {t('· terms')} {q.termsVersion}
                  {t('. No real cover is offered.')}
                </p>
                {d.doubleCover?.length > 0 && (
                  <div className="notice" role="status" data-testid="double-cover">
                    <AlertCircle aria-hidden="true" />
                    <strong>{t('Some travellers already have cover for these dates')}</strong>
                    <ul>
                      {d.doubleCover.map((c) => (
                        <li key={c.caseId}>
                          {c.people.join(', ')} · <a href={`#case/${c.caseId}`}>{c.reference}</a> ·{' '}
                          {date(c.startDate)} – {date(c.endDate)}
                        </li>
                      ))}
                    </ul>
                    <span>
                      {t(
                        'Check before you pay: a second ePolicy for the same person and dates is usually not needed. You can still continue.',
                      )}
                    </span>
                  </div>
                )}
                {!payment && !quoteExpired && <Countdown expiresAt={q.expiresAt} />}
                {quoteExpired && !payment ? (
                  <p role="status">
                    {t('This quote has expired. Request a fresh quote to continue.')}
                  </p>
                ) : !q.acceptedAt ? (
                  <>
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={accepted}
                        onChange={(e) => setAccepted(e.target.checked)}
                      />
                      {t(
                        'I confirm the listed travellers, selected insurer and package, total, and sample terms. I understand this is a demonstration without coverage.',
                      )}
                    </label>
                    {primary(
                      <button
                        className="button primary"
                        disabled={busy || !accepted}
                        onClick={() =>
                          void act(() =>
                            api(`/quotes/${q.id}/accept`, me, 'POST', {
                              termsVersion: q.termsVersion,
                              accepted: true,
                            }),
                          )
                        }
                      >
                        {t('Accept demonstration terms')}
                      </button>,
                    )}
                  </>
                ) : change && !change.chargeMinor && !payment ? (
                  primary(
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() =>
                        void act(() =>
                          api(`/quotes/${q.id}/payment`, me, 'POST', {
                            idempotencyKey: crypto.randomUUID(),
                            method: paymentMethod,
                          }),
                        )
                      }
                    >
                      {t(
                        change.refundMinor
                          ? 'Confirm the change and refund the difference'
                          : 'Confirm the change',
                      )}
                    </button>,
                  )
                ) : mobilePay ? (
                  <MobilePayment
                    detail={d}
                    quote={q}
                    payment={payment}
                    me={me}
                    busy={busy}
                    act={act}
                    onContinue={() => {
                      setOpenSteps({ 2: false, 3: true });
                      requestAnimationFrame(() => goToStep(3));
                    }}
                  />
                ) : !payment ? (
                  <>
                    <fieldset className="payment-methods">
                      <legend>{t('Choose one payment method · demonstration')}</legend>
                      <label>
                        <input
                          type="radio"
                          name="paymentMethod"
                          value="card"
                          checked={paymentMethod === 'card'}
                          onChange={() => setPaymentMethod('card')}
                        />
                        <span>
                          <strong>{t('Card')}</strong>
                          <small>{t('No card details are collected here.')}</small>
                        </span>
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="paymentMethod"
                          value="lao_qr"
                          checked={paymentMethod === 'lao_qr'}
                          onChange={() => setPaymentMethod('lao_qr')}
                        />
                        <span>
                          <strong>{t('Lao QR')}</strong>
                          <small>{t('No payable QR is generated.')}</small>
                        </span>
                      </label>
                    </fieldset>
                    <p className="muted">
                      {t('No payable QR is created and no card details are collected.')}
                    </p>
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() =>
                        void act(() =>
                          api(`/quotes/${q.id}/payment`, me, 'POST', {
                            idempotencyKey: crypto.randomUUID(),
                            method: paymentMethod,
                          }),
                        )
                      }
                    >
                      {t('Create demonstration payment')}
                    </button>
                  </>
                ) : (
                  <>
                    <Badge value={payment.status} />
                    <p className="muted">
                      {t('Method:')}{' '}
                      {payment.method === 'lao_qr'
                        ? 'LAO QR'
                        : payment.method === 'card'
                          ? t('Card')
                          : payment.method === 'credit'
                            ? t('Already paid (credit)')
                            : t('Legacy demonstration')}
                    </p>
                    {payment.status === 'PENDING' && payment.method === 'lao_qr' && (
                      <DemoLaoQr
                        paymentId={payment.id}
                        amountMinor={payment.chargeMinor}
                        currency={payment.currency}
                        expiresAt={q.expiresAt}
                      />
                    )}
                    {payment.status === 'PENDING' && lastAttempt?.status === 'FAILED' && (
                      <div className="notice" role="status" data-testid="payment-declined">
                        <strong>{t('Payment declined · no money moved')}</strong>
                        <span>
                          {t(
                            'Try again with the same method or switch method below. Only one payment can ever succeed.',
                          )}
                        </span>
                      </div>
                    )}
                    {payment.status === 'PENDING' && switchable && (
                      <fieldset className="payment-methods compact">
                        <legend>{t('Payment method · demonstration')}</legend>
                        {(['card', 'lao_qr'] as const).map((m) => (
                          <label key={m}>
                            <input
                              type="radio"
                              name="paymentMethodSwitch"
                              value={m}
                              checked={payment.method === m}
                              disabled={busy}
                              onChange={() => switchMethod(m)}
                            />
                            <span>
                              <strong>{m === 'card' ? t('Card') : t('Lao QR')}</strong>
                            </span>
                          </label>
                        ))}
                      </fieldset>
                    )}
                    {payment.status === 'PENDING' && (
                      <div className="simulation-controls">
                        <p>{t('No money will move. Choose a test outcome.')}</p>
                        <button
                          className="button primary"
                          disabled={busy}
                          onClick={() => deskOutcome('success')}
                        >
                          {t('Simulate successful payment')}
                        </button>
                        <button
                          className="button secondary"
                          disabled={busy}
                          onClick={() => deskOutcome('failure')}
                        >
                          {t('Simulate failure')}
                        </button>
                      </div>
                    )}
                    {payment.status === 'SIMULATED_FAILED' && (
                      <div className="notice" role="status">
                        <strong>{t('Payment failed · no money moved')}</strong>
                        <span>
                          {t(
                            'Each version takes one payment. To try again, create a revision: the trip and travellers carry over, then submit and pay the new quote.',
                          )}
                        </span>
                        {canRevise && (
                          <button
                            type="button"
                            className="button primary"
                            disabled={busy}
                            onClick={revise}
                          >
                            {t('Try again with a revision')}
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </JourneyStep>
          <JourneyStep {...stepProps(3)} summary={summaries[3]}>
            {traveller && <ResultStatus detail={d} />}
            {q && paid && !d.bind && d.demoBindReady && insurerFinal && (
              <div className="journey-block simulation-controls">
                <p>
                  <strong>{label(insurerFinal)}</strong>
                  {insurerTask?.decidedAt ? ` · ${dateTime(insurerTask.decidedAt)}` : ''}
                </p>
                {insurerTask?.reason && (
                  <p>
                    {t('Insurer note:')} {insurerTask.reason}
                  </p>
                )}
                <p>
                  {t(
                    'The insurer answered in its workspace. Record its answer on this case. This is a demonstration: no cover is bound.',
                  )}
                </p>
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    void act(() =>
                      api(`/cases/${d.id}/simulate-bind`, me, 'POST', {
                        quoteId: q.id,
                        idempotencyKey: crypto.randomUUID(),
                        outcome: insurerFinal === 'ACCEPTED_DEMO' ? 'confirm' : 'decline',
                      }),
                    )
                  }
                >
                  {t('Record the insurer’s answer')}
                </button>
              </div>
            )}
            {q && paid && !d.bind && d.demoBindReady && !insurerFinal && insurerWaits && (
              <div className="notice" role="status">
                <strong>
                  {insurerTask?.status === 'REFERRED_DEMO'
                    ? t('The insurer needs more information')
                    : t('Waiting for the insurer')}
                </strong>
                <span>
                  {insurerTask?.reason ? `${t('Insurer note:')} ${insurerTask.reason} ` : ''}
                  {t(
                    'The insurer decides this case in its own workspace. Its answer appears here when it is recorded.',
                  )}
                </span>
              </div>
            )}
            {q && paid && !d.bind && d.demoBindReady && !insurerFinal && !insurerWaits && (
              <div className="journey-block simulation-controls">
                <p>
                  {t(
                    'Payment is simulated. The selected insurer must confirm before any ePolicy can be issued. Choose a test outcome.',
                  )}
                </p>
                <Field label={t('Demonstration insurer outcome')}>
                  <select value={bindOutcome} onChange={(e) => setBindOutcome(e.target.value)}>
                    <option value="confirm">{t('Confirm simulation')}</option>
                    <option value="decline">{t('Decline simulation')}</option>
                    <option value="unknown">{t('Unknown / timed out')}</option>
                  </select>
                </Field>
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    void act(() =>
                      api(`/cases/${d.id}/simulate-bind`, me, 'POST', {
                        quoteId: q.id,
                        idempotencyKey: crypto.randomUUID(),
                        outcome: bindOutcome,
                      }),
                    )
                  }
                >
                  {t('Run demonstration bind')}
                </button>
              </div>
            )}
            {cancelled && (
              <div className="notice" role="status" data-testid="trip-cancelled">
                <strong>{t('Trip cancelled · refund approved (demo)')}</strong>
                <span>
                  {t(
                    'The insurer approved the refund for the whole trip. The demonstration ePolicy is cancelled and its QR codes no longer pass a check. The refund page shows the money status.',
                  )}
                </span>
              </div>
            )}
            {d.bind && !traveller && !cancelled && d.bind.authority === 'delegated_demo' && (
              <div className="notice">
                <strong>
                  {d.kind === 'group'
                    ? t('ePolicy issued after TeleTour approval (demo)')
                    : t('ePolicy issued after payment (demo)')}
                </strong>
                <span>
                  {d.kind === 'group'
                    ? t(
                        'Issued when the paid group’s TeleTour plan was approved by both ministries, under delegated insurer authority. The insurer reviews it afterwards. Demonstration only: no insurance coverage until a signed delegation agreement exists.',
                      )
                    : t(
                        'Issued right after the successful payment under delegated insurer authority. The insurer reviews it afterwards. Demonstration only: no insurance coverage until a signed delegation agreement exists.',
                      )}
                </span>
              </div>
            )}
            {d.bind && !traveller && !cancelled && d.bind.authority !== 'delegated_demo' && (
              <div className="notice">
                <strong>{label(d.bind.status)}</strong>
                <span>
                  {t(
                    'Simulation results provide no insurance coverage. A real policy requires authoritative insurer confirmation.',
                  )}
                </span>
              </div>
            )}
            {!cancelled &&
              d.bind?.authority === 'delegated_demo' &&
              insurerFinal === 'DECLINED_DEMO' && (
                <div className="notice" role="alert">
                  <strong>{t('The insurer declined after issue')}</strong>
                  <span>
                    {insurerTask?.reason ? `${t('Insurer note:')} ${insurerTask.reason} ` : ''}
                    {t(
                      'This is an exception: cancel the trip insurance and assess a refund. The ePolicy stays on record until then.',
                    )}
                  </span>
                </div>
              )}
            {q && d.kind === 'group' && d.provisional && !d.bind && (
              <div className="notice" role="status">
                <strong>{t('Payment simulated · ePolicy issuance pending')}</strong>
                <span>
                  {t('eTI provisional confirmation. Case reference')} {d.reference}
                  {t(
                    '. No insurer policy number or ePolicy is available yet; this is not coverage.',
                  )}{' '}
                  {d.insurerTask
                    ? t(
                        'Insurer pre-review is queued in the local portal. External email is not connected.',
                      )
                    : t('Insurer pre-review is not assigned yet.')}{' '}
                  {d.tour && ['RETURNED', 'REJECTED'].includes(d.tour.status)
                    ? t(
                        'TeleTour needs correction or has been rejected. Insurance issuance is blocked; payment cancellation or refund needs a separate assessment.',
                      )
                    : t('You can continue TeleTour while review is pending.')}
                </span>
              </div>
            )}
            {d.kind === 'individual' && paid && !d.bind && !traveller && (
              <div className="notice" role="status">
                <strong>{t('Payment simulated · ePolicy issuance pending')}</strong>
                <span>
                  {t(
                    'No insurer policy number or ePolicy is available. This demonstration does not establish coverage.',
                  )}
                </span>
              </div>
            )}
            {complete && (
              <div className="journey-block epolicy-record">
                <Badge value={d.status} />
                <h3>{t('Demonstration ePolicy record')}</h3>
                {me.role === 'customer' && <IndividualPolicy detail={d} />}
                <p className="muted">
                  {t('Case reference')} {d.reference} {t('· version')} {shownVersion}
                  {/* L2 (7 Dec retest): a delegated issue already reads "ePolicy issued" above,
                      so this line must not contradict it. */}
                  {d.bind?.authority === 'delegated_demo'
                    ? t(
                        '. Demonstration ePolicy issued under delegated insurer authority. It provides no insurance coverage until a signed delegation agreement exists.',
                      )
                    : t(
                        '. This record traces the simulated workflow. It is not an ePolicy, a policy number or insurance coverage. Real issuance needs a confirmed bind by the selected insurer and approved eTravel issuance authority.',
                      )}
                </p>
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      const data = await api(`/cases/${d.id}/evidence`, me);
                      const url = URL.createObjectURL(
                        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
                      );
                      const link = document.createElement('a');
                      link.href = url;
                      link.download = 'etravel-demonstration.json';
                      link.click();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                    })
                  }
                >
                  <Download size={17} />
                  {t('Download workflow record')}
                </button>
              </div>
            )}
          </JourneyStep>
          {d.kind === 'individual' &&
            paid &&
            me.role === 'customer' &&
            isEnabled(me, 'traveller.app') && (
              <SaveTravellers
                me={me}
                busy={busy}
                act={act}
                caseId={d.id}
                travellers={d.payload.travellers}
              />
            )}
          {d.kind === 'group' && (
            <div className="panel">
              <h2>{t('TeleTour Contract')}</h2>
              <p>
                {t('Separate group document ·')} <Badge value={d.tour?.status ?? 'NOT_SUBMITTED'} />
              </p>
              <p className="muted">
                {t('Use this trip and roster in the parallel TeleTour workflow.')}
              </p>
              <a className="button secondary" href={`#tour/${d.id}`}>
                {t('Open TeleTour')} <ArrowUpRight size={16} />
              </a>
            </div>
          )}
          <GroupVerification detail={d} me={me} busy={busy} act={act} />
        </section>
        <aside className="case-aside">
          {d.status !== 'DRAFT' && !traveller && <StatusBoard detail={d} />}
          <div className="panel activity">
            <h3>{t('Activity')}</h3>
            {imports.length > 0 && (
              <>
                <h3>{t('Manifest previews')}</h3>
                {imports.map((batch) => (
                  <div key={batch.id}>
                    <p>
                      {batch.sourceKind.toUpperCase()} · {batch.acceptedCount} {t('valid ·')}{' '}
                      {batch.errorCount} {batch.errorCount === 1 ? t('error') : t('errors')} ·{' '}
                      {batch.appliedVersion
                        ? `${batch.selectedSourceRows?.length ?? batch.acceptedCount} ${t('applied in draft v')}${batch.appliedVersion}`
                        : t('not applied')}
                    </p>
                    {batch.selectedSourceRows && (
                      <details>
                        <summary>{t('Selected source rows for this import')}</summary>
                        <p className="selected-row-summary">
                          {batch.selectedSourceRows.join(', ')}
                        </p>
                      </details>
                    )}
                  </div>
                ))}
                {importsNextCursor && (
                  <button
                    className="button secondary"
                    type="button"
                    disabled={importsBusy}
                    onClick={() => void loadOlderImports()}
                  >
                    {importsBusy ? t('Loading older previews…') : t('Load older import previews')}
                  </button>
                )}
                {importsError && (
                  <p role="alert">{t('Could not load older import previews. Try again.')}</p>
                )}
              </>
            )}
            {traveller && me.role === 'customer' && isEnabled(me, 'gop') && (
              <Suspense fallback={null}>
                <GopTimeline me={me} caseId={d.id} />
              </Suspense>
            )}
            <AuditTrail
              caseId={d.id}
              me={me}
              initial={{ items: d.audit, nextCursor: d.auditNextCursor }}
            />
          </div>
        </aside>
      </div>
    </>
  );
}
