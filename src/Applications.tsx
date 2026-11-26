import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { bandFor, travelDays, insurers, products } from '../shared/products';
import {
  PlaneTakeoff,
  ShieldCheck,
  Plus,
  ArrowUpRight,
  UsersRound,
  CalendarDays,
  ChevronRight,
  Check,
  ArrowLeft,
  AlertCircle,
  Download,
  Trash2,
  Upload,
  LockKeyhole,
} from 'lucide-react';
import type {
  Application,
  CaseDetail,
  ImportPage,
  Traveller,
  FieldError,
} from '../shared/contracts';
import {
  api,
  ApiError,
  label,
  money,
  date,
  destinationLabel,
  emptyTraveller,
  type ActionProps,
} from './lib';
import { Field, Badge, PageHeading } from './components';
import { BorderPicker, PlacePicker, useLaoReferences } from './references';
const destinationText = (place: { province: { en: string }; district: { en: string } }) =>
  `${place.district.en}, ${place.province.en}`;
export function NewApplication({
  me,
  busy,
  act,
  next = 'insurance',
}: ActionProps & { next?: 'insurance' | 'tour' }) {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(tomorrow);
  const [endDate, setEndDate] = useState(tomorrow);
  const [destination, setDestination] = useState('');
  const [destinationPlace, setDestinationPlace] = useState<Application['destinationPlace']>();
  const [entryPoint, setEntryPoint] = useState('');
  const [entryBorder, setEntryBorder] = useState<Application['entryBorder']>();
  const { catalog, error: referenceError } = useLaoReferences();
  const days = travelDays(startDate, endDate);
  // Group insurance trips enter the destination in Cover & travellers.
  const askDestination = me.role === 'customer' || next === 'tour';
  // Insurance starts the single folding form at step 1; TeleTour keeps its own page.
  const wrapJourney = (form: ReactNode) =>
    next === 'tour' ? (
      form
    ) : (
      <div className="journey" aria-label="Application steps">
        <JourneyStep index={0} state="active" open summary="Dates, destination and entry">
          {form}
        </JourneyStep>
        {[1, 2, 3].map((i) => (
          <JourneyStep
            key={i}
            index={i}
            state="locked"
            open={false}
            summary="Opens after the step before it"
          />
        ))}
      </div>
    );
  return (
    <>
      <a href={next === 'tour' ? '#tele-tour' : '#applications'} className="back-link">
        <ArrowLeft size={17} />
        {next === 'tour' ? 'TeleTour cases' : 'All applications'}
      </a>
      <PageHeading
        eyebrow="LET’S BEGIN"
        title={me.role === 'customer' ? 'Start an insurance application' : 'Create a group trip'}
        subtitle={
          me.role === 'customer'
            ? 'Create a trip draft, then add the insured travellers and choose proposed cover. No policy is issued at this step.'
            : 'Save the shared trip first. Insurance and TeleTour can then proceed separately. No document is issued at this step.'
        }
      />
      {wrapJourney(
        <form
          className={next === 'tour' ? 'panel new-form' : 'new-form'}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void act(async () => {
              const c = await api<CaseDetail>('/cases', me, 'POST', {
                kind: me.role === 'customer' ? 'individual' : 'group',
                ...(askDestination ? { destination } : {}),
                ...(askDestination && destinationPlace ? { destinationPlace } : {}),
                ...(entryPoint.trim() ? { entryPoint: entryPoint.trim() } : {}),
                ...(entryBorder ? { entryBorder } : {}),
                startDate: f.get('startDate'),
                endDate: f.get('endDate'),
                travellers: [],
                itinerary: [],
              });
              location.hash = (next === 'tour' ? 'tour/' : 'case/') + c.id;
            });
          }}
        >
          <div className="form-section-title">
            <span className="small-icon">
              {me.role === 'customer' ? <PlaneTakeoff /> : <UsersRound />}
            </span>
            <div>
              <h2>{me.role === 'customer' ? 'Individual travel' : 'Group trip'}</h2>
              <p>
                {me.role === 'customer'
                  ? 'For you and the people travelling with you.'
                  : 'Start with insurance or TeleTour using one shared trip and traveller roster.'}
              </p>
            </div>
          </div>
          <div className="trip-layout">
            <div className="trip-fields">
              {next === 'insurance' && (
                <BorderPicker
                  title="Planned entry"
                  catalog={catalog}
                  value={entryBorder}
                  text={entryPoint}
                  required={false}
                  onChange={(text, border) => {
                    setEntryPoint(text);
                    setEntryBorder(border);
                  }}
                />
              )}
              {askDestination &&
                (referenceError ? (
                  <Field
                    label="Destination"
                    hint="The place list is unavailable; enter the destination."
                  >
                    <input
                      value={destination}
                      onChange={(e) => setDestination(e.target.value)}
                      required
                      minLength={2}
                      maxLength={160}
                    />
                  </Field>
                ) : (
                  <PlacePicker
                    level="district"
                    required
                    title="Destination"
                    catalog={catalog}
                    error={referenceError}
                    value={destinationPlace}
                    onChange={(place) => {
                      setDestinationPlace(place);
                      setDestination(place ? destinationText(place) : '');
                    }}
                  />
                ))}
              {referenceError && (
                <p className="muted" role="status">
                  {askDestination ? `Place${next === 'insurance' ? ' and border' : ''}` : 'Border'}{' '}
                  references are unavailable. Enter details manually.
                </p>
              )}
              <div className="form-grid">
                <Field
                  label={
                    next === 'tour'
                      ? 'Planned entry date'
                      : 'Planned entry date / requested cover start'
                  }
                >
                  <input
                    name="startDate"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    required
                  />
                </Field>
                <Field
                  label={
                    next === 'tour'
                      ? 'Planned exit date'
                      : 'Planned exit date / requested cover end'
                  }
                >
                  <input
                    name="endDate"
                    type="date"
                    min={startDate}
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    required
                  />
                </Field>
              </div>
              {next === 'tour' && (
                <div className="notice" role="status">
                  <strong>
                    {days ? `${days} travel day${days === 1 ? '' : 's'}` : 'Check travel dates'}
                  </strong>
                  <span>
                    Use these dates for the shared trip. TeleTour plan and evidence follow.
                  </span>
                </div>
              )}
            </div>
            {next === 'insurance' && <RateCard startDate={startDate} endDate={endDate} />}
          </div>
          <div className="form-actions">
            <a href={next === 'tour' ? '#tele-tour' : '#applications'} className="button secondary">
              Cancel
            </a>
            <button className="button primary" disabled={busy}>
              {next === 'tour' ? 'Continue to TeleTour' : 'Continue to cover & travellers'}{' '}
              <ChevronRight size={17} />
            </button>
          </div>
        </form>,
      )}
    </>
  );
}

export function ApplicationDetail({
  detail: d,
  me,
  busy,
  act,
}: ActionProps & { detail: CaseDetail }) {
  // shortcut: draft plan choice is local until quoted; persist it when approved product terms exist.
  const [attested, setAttested] = useState(false),
    [accepted, setAccepted] = useState(false),
    [paymentMethod, setPaymentMethod] = useState<'card' | 'lao_qr'>('lao_qr'),
    [insurerId, setInsurerId] = useState('demo-a'),
    [productId, setProductId] = useState('gold-demo'),
    [bindOutcome, setBindOutcome] = useState('confirm'),
    [imports, setImports] = useState(d.imports),
    [importsNextCursor, setImportsNextCursor] = useState(d.importsNextCursor),
    [importsBusy, setImportsBusy] = useState(false),
    [importsError, setImportsError] = useState(false);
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
    setInsurerId('demo-a');
    setProductId('gold-demo');
  }, [d.id]);
  const payment = d.payments[0],
    q = d.quotes.find((q) => q.id === payment?.quoteId) ?? d.quotes[0],
    quoteExpired = q ? new Date(q.expiresAt).getTime() <= Date.now() : false,
    canSubmit = me.role !== 'preparer';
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
  const complete = d.status === 'DEMO_COMPLETE';
  const active = d.status === 'DRAFT' ? 1 : paid || d.bind ? 3 : 2;
  const stateOf = (i: number): StepState =>
    complete || i < active ? 'done' : i === active ? 'active' : 'locked';
  const [openSteps, setOpenSteps] = useState<Record<number, boolean>>({});
  const stepHeads = useRef<(HTMLButtonElement | null)[]>([]);
  const lastActive = useRef(active);
  useEffect(() => {
    setOpenSteps({});
    if (lastActive.current === active) return;
    lastActive.current = active;
    const head = stepHeads.current[active];
    head?.focus({ preventScroll: true });
    head?.scrollIntoView({
      block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, [d.id, active]);
  // A draft without a destination keeps step 1 open so the trip can be completed first.
  const tripIncomplete =
    d.status === 'DRAFT' &&
    !d.destination?.trim() &&
    !(d.tour && !['RETURNED', 'REJECTED'].includes(d.tour.status));
  const isOpen = (i: number) =>
    openSteps[i] ?? (complete ? i === 3 : i === active || (i === 0 && tripIncomplete));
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
  const revise = () =>
    void act(() => api(`/cases/${d.id}/revise`, me, 'POST', { expectedVersion: d.version }));
  // A draft edits trip details inside step 1; DraftEditor renders its trip fields into this slot.
  const [tripSlot, setTripSlot] = useState<HTMLDivElement | null>(null);
  const travellers = `${d.travellerCount} traveller${d.travellerCount === 1 ? '' : 's'}`;
  const entryText = shownEntry?.entryBorder?.en ?? shownEntry?.entryPoint;
  const summaries = [
    `${destinationLabel(d.destination)} · ${date(d.startDate)} – ${date(d.endDate)}`,
    d.status === 'DRAFT'
      ? `${travellers} · draft`
      : `Submitted version ${d.version} · ${travellers}`,
    q
      ? `${q.productName} · ${money(q.amountMinor, q.currency)} · ${
          payment ? label(payment.status) : q.acceptedAt ? 'terms accepted' : 'quote ready'
        }`
      : active < 2
        ? 'Opens after you submit step 2'
        : 'Choose cover and get a quote',
    complete
      ? 'Demonstration ePolicy record · no coverage'
      : d.bind
        ? label(d.bind.status)
        : active < 3
          ? 'Opens after payment'
          : 'Insurer outcome pending',
  ];
  return (
    <>
      <a href="#applications" className="back-link">
        <ArrowLeft size={17} />
        All applications
      </a>
      <PageHeading
        eyebrow={`${d.reference} · VERSION ${d.version}`}
        title={destinationLabel(d.destination)}
        subtitle={`${date(d.startDate)} – ${date(d.endDate)} · ${d.kind === 'group' ? 'Group tour' : 'Individual trip'}`}
        action={<Badge value={d.status} />}
      />
      <div className="detail-layout">
        <section className="journey" aria-label="Application steps">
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
                    <dt>Destination</dt>
                    <dd>{destinationLabel(d.destination)}</dd>
                  </div>
                  <div>
                    <dt>Requested dates</dt>
                    <dd>
                      {date(d.startDate)} – {date(d.endDate)}
                    </dd>
                  </div>
                  <div>
                    <dt>Planned entry</dt>
                    <dd>{entryText ?? 'Not recorded'}</dd>
                  </div>
                  <div>
                    <dt>Trip type</dt>
                    <dd>{d.kind === 'group' ? 'Group tour' : 'Individual trip'}</dd>
                  </div>
                </dl>
                {canRevise ? (
                  <div className="journey-edit">
                    <p className="muted">
                      This version is submitted and frozen. To change the trip, create a revision;
                      it opens a new draft before payment.
                    </p>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busy}
                      onClick={revise}
                    >
                      Create a revision to edit
                    </button>
                  </div>
                ) : (
                  d.status !== 'DRAFT' && (
                    <p className="muted">
                      Paid versions stay frozen. A change needs a new application.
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
                    <h3>Shared trip and roster frozen</h3>
                    <p>
                      TeleTour version {d.tour.version} uses these {d.travellerCount} travellers.
                      You can submit insurance from this trip while review continues. Shared details
                      need a versioned amendment before they can change.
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
                  />
                )}
                <div className="journey-checks">
                  <h3>Application checks</h3>
                  {d.errors.length ? (
                    <ul className="validation-list">
                      {d.errors.map((e, i) => (
                        <li key={i}>
                          <AlertCircle size={16} />
                          {e.message}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="success-copy">
                      <Check size={17} />
                      Your saved draft passes the application checks.
                    </p>
                  )}
                  <p className="fineprint">
                    Checks apply to the saved draft. Save your changes before submitting.
                  </p>
                  {canSubmit && (
                    <>
                      <label className="check-label">
                        <input
                          type="checkbox"
                          checked={attested}
                          onChange={(e) => setAttested(e.target.checked)}
                        />
                        I have checked the traveller details and attest to this synthetic
                        submission.
                      </label>
                      <button
                        className="button primary"
                        disabled={busy || !attested || d.errors.length > 0}
                        onClick={() =>
                          void act(() =>
                            api(`/cases/${d.id}/submit`, me, 'POST', {
                              expectedVersion: d.version,
                              idempotencyKey: crypto.randomUUID(),
                              attested: true,
                            }),
                          )
                        }
                      >
                        Submit frozen version <ArrowUpRight size={16} />
                      </button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="frozen-summary">
                <div className="section-title">
                  <h3>
                    <LockKeyhole size={19} />
                    Submitted version
                  </h3>
                  <span className="muted">v{d.version}</span>
                </div>
                <p>
                  This insurance snapshot is frozen. A material change before payment creates a new
                  draft.
                </p>
                <dl className="summary-grid">
                  <div>
                    <dt>Travellers</dt>
                    <dd>{d.travellerCount}</dd>
                  </div>
                  <div>
                    <dt>Snapshot</dt>
                    <dd>
                      <code>{d.snapshotHash?.slice(0, 16)}…</code>
                    </dd>
                  </div>
                </dl>
                <div className="traveller-summary">
                  {d.payload.travellers.map((t, i) => (
                    <div key={i}>
                      <span className="mini-avatar">{t.name[0]}</span>
                      <strong>{t.name}</strong>
                      <span>
                        {t.nationality} · ••••{t.documentNumber.slice(-3)}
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
                    Create a revision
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
                  <h3>Earlier group review</h3>
                  <p className="muted">
                    This version was submitted under the earlier review-first demonstration flow.
                    Its assigned decisions must finish or the unpaid version must be revised before
                    quoting.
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
                  <h3>Choose proposed cover</h3>
                  <CoverChoice
                    startDate={d.startDate}
                    endDate={d.endDate}
                    travellerCount={d.travellerCount}
                    insurerId={insurerId}
                    onInsurerChange={setInsurerId}
                    productId={productId}
                    onProductChange={setProductId}
                  >
                    <p>Planned entry: {entryText ?? 'Not recorded'}</p>
                    <p>
                      Requested cover: {date(d.startDate)} – {date(d.endDate)}
                    </p>
                    <p>{d.travellerCount} traveller(s) in the frozen roster.</p>
                  </CoverChoice>
                  <button
                    className="button primary"
                    disabled={busy || !!payment || !bandFor(productId, d.startDate, d.endDate)}
                    onClick={() =>
                      void act(() =>
                        api(`/cases/${d.id}/quotes`, me, 'POST', { productId, insurerId }),
                      )
                    }
                  >
                    {quoteExpired
                      ? 'Request a fresh demonstration quote'
                      : 'Get demonstration quote'}
                  </button>
                </div>
              )}
            {q && (
              <div className="journey-block purchase-panel">
                <h3>{q.productName}</h3>
                <p className="muted">
                  {insurers.find((i) => i.id === q.insurerId)?.name ?? 'Legacy demonstration brand'}
                </p>
                <div className="quote-total">
                  <span>Total illustrative premium</span>
                  <strong>{money(q.amountMinor, q.currency)}</strong>
                </div>
                <p className="muted">
                  {d.travellerCount} traveller(s) ·{' '}
                  {money(q.amountMinor / d.travellerCount, q.currency)} per person · requested dates{' '}
                  {date(d.startDate)} – {date(d.endDate)}.
                </p>
                <p className="muted">
                  Expires{' '}
                  {new Date(q.expiresAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  · terms {q.termsVersion}. No real cover is offered.
                </p>
                {quoteExpired && !payment ? (
                  <p role="status">This quote has expired. Request a fresh quote to continue.</p>
                ) : !q.acceptedAt ? (
                  <>
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={accepted}
                        onChange={(e) => setAccepted(e.target.checked)}
                      />
                      I confirm the listed travellers, selected insurer and package, total, and
                      sample terms. I understand this is a demonstration without coverage.
                    </label>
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
                      Accept demonstration terms
                    </button>
                  </>
                ) : !payment ? (
                  <>
                    <fieldset className="payment-methods">
                      <legend>Choose one payment method · demonstration</legend>
                      <label>
                        <input
                          type="radio"
                          name="paymentMethod"
                          value="card"
                          checked={paymentMethod === 'card'}
                          onChange={() => setPaymentMethod('card')}
                        />
                        <span>
                          <strong>Card</strong>
                          <small>No card details are collected here.</small>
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
                          <strong>Lao QR</strong>
                          <small>No payable QR is generated.</small>
                        </span>
                      </label>
                    </fieldset>
                    <p className="muted">
                      No payable QR is created and no card details are collected.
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
                      Create demonstration payment
                    </button>
                  </>
                ) : (
                  <>
                    <Badge value={payment.status} />
                    <p className="muted">
                      Method:{' '}
                      {payment.method === 'lao_qr'
                        ? 'LAO QR'
                        : payment.method === 'card'
                          ? 'Card'
                          : 'Legacy demonstration'}
                    </p>
                    {payment.status === 'PENDING' && (
                      <div className="simulation-controls">
                        <p>No money will move. Choose a test outcome.</p>
                        <button
                          className="button primary"
                          disabled={busy}
                          onClick={() =>
                            void act(() =>
                              api(`/payments/${payment.id}/simulate`, me, 'POST', {
                                outcome: 'success',
                              }),
                            )
                          }
                        >
                          Simulate successful payment
                        </button>
                        <button
                          className="button secondary"
                          disabled={busy}
                          onClick={() =>
                            void act(() =>
                              api(`/payments/${payment.id}/simulate`, me, 'POST', {
                                outcome: 'failure',
                              }),
                            )
                          }
                        >
                          Simulate failure
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </JourneyStep>
          <JourneyStep {...stepProps(3)} summary={summaries[3]}>
            {q && paid && !d.bind && d.demoBindReady && (
              <div className="journey-block simulation-controls">
                <p>
                  Payment is simulated. The selected insurer must confirm before any ePolicy can be
                  issued. Choose a test outcome.
                </p>
                <Field label="Demonstration insurer outcome">
                  <select value={bindOutcome} onChange={(e) => setBindOutcome(e.target.value)}>
                    <option value="confirm">Confirm simulation</option>
                    <option value="decline">Decline simulation</option>
                    <option value="unknown">Unknown / timed out</option>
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
                  Run demonstration bind
                </button>
              </div>
            )}
            {d.bind && (
              <div className="notice">
                <strong>{label(d.bind.status)}</strong>
                <span>
                  Simulation results provide no insurance coverage. A real policy requires
                  authoritative insurer confirmation.
                </span>
              </div>
            )}
            {q && d.kind === 'group' && d.provisional && !d.bind && (
              <div className="notice" role="status">
                <strong>Payment simulated · ePolicy issuance pending</strong>
                <span>
                  eTI provisional confirmation. Case reference {d.reference}. No insurer policy
                  number or ePolicy is available yet; this is not coverage.{' '}
                  {d.insurerTask
                    ? 'Insurer pre-review is queued in the local portal. External email is not connected.'
                    : 'Insurer pre-review is not assigned yet.'}{' '}
                  {d.tour && ['RETURNED', 'REJECTED'].includes(d.tour.status)
                    ? 'TeleTour needs correction or has been rejected. Insurance issuance is blocked; payment cancellation or refund needs a separate assessment.'
                    : 'You can continue TeleTour while review is pending.'}
                </span>
              </div>
            )}
            {d.kind === 'individual' && paid && !d.bind && (
              <div className="notice" role="status">
                <strong>Payment simulated · ePolicy issuance pending</strong>
                <span>
                  No insurer policy number or ePolicy is available. This demonstration does not
                  establish coverage.
                </span>
              </div>
            )}
            {complete && (
              <div className="journey-block epolicy-record">
                <Badge value={d.status} />
                <h3>Demonstration ePolicy record</h3>
                <p className="muted">
                  Case reference {d.reference} · version {d.version}. This record traces the
                  simulated workflow. It is not an ePolicy, a policy number or insurance coverage.
                  Real issuance needs a confirmed bind by the selected insurer and approved eTravel
                  issuance authority.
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
                  Download workflow record
                </button>
              </div>
            )}
          </JourneyStep>
          {d.kind === 'group' && (
            <div className="panel">
              <h2>TeleTour Contract</h2>
              <p>
                Separate group document · <Badge value={d.tour?.status ?? 'NOT_SUBMITTED'} />
              </p>
              <p className="muted">Use this trip and roster in the parallel TeleTour workflow.</p>
              <a className="button secondary" href={`#tour/${d.id}`}>
                Open TeleTour <ArrowUpRight size={16} />
              </a>
            </div>
          )}
          <GroupVerification detail={d} me={me} busy={busy} act={act} />
        </section>
        <aside className="case-aside">
          {d.status !== 'DRAFT' && <StatusBoard detail={d} />}
          <div className="panel activity">
            <h3>Activity</h3>
            {imports.length > 0 && (
              <>
                <h3>Manifest previews</h3>
                {imports.map((batch) => (
                  <div key={batch.id}>
                    <p>
                      {batch.sourceKind.toUpperCase()} · {batch.acceptedCount} valid ·{' '}
                      {batch.errorCount} {batch.errorCount === 1 ? 'error' : 'errors'} ·{' '}
                      {batch.appliedVersion
                        ? `${batch.selectedSourceRows?.length ?? batch.acceptedCount} applied in draft v${batch.appliedVersion}`
                        : 'not applied'}
                    </p>
                    {batch.selectedSourceRows && (
                      <details>
                        <summary>Selected source rows for this import</summary>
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
                    {importsBusy ? 'Loading older previews…' : 'Load older import previews'}
                  </button>
                )}
                {importsError && (
                  <p role="alert">Could not load older import previews. Try again.</p>
                )}
              </>
            )}
            {d.audit.map((a, i) => (
              <div key={i}>
                <span className="activity-dot" />
                <p>
                  <strong>{auditLabel(a.action)}</strong>
                  <small>
                    {a.actor} · {new Date(a.createdAt).toLocaleDateString('en-GB')}
                  </small>
                </p>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </>
  );
}

const nextFor: Record<string, string> = {
  TOURISM_REVIEW: 'Wait for officer review.',
  SECURITY_REVIEW: 'Wait for officer review.',
  CORRECTION_REQUIRED: 'Correct the application and submit again.',
  RETURNED: 'Correct the TeleTour plan and submit again.',
  REJECTED: 'This version cannot continue.',
  READY_FOR_QUOTE: 'Accept a quote, then pay.',
  DEMO_APPROVED: 'Nothing needed.',
  DEMO_COMPLETE: 'Nothing needed. Demonstration only: no coverage.',
  DEMO_DECLINED: 'No cover in this demonstration.',
  BIND_UNKNOWN: 'Wait for the insurer outcome.',
  NOT_SUBMITTED: 'Submit the TeleTour plan.',
  PENDING: 'Complete the payment.',
  SIMULATED_FAILED: 'Try the payment again.',
  SIMULATED_SUCCEEDED: 'Nothing needed.',
  PRE_REVIEW_DEMO: 'Wait for insurer pre-review.',
  SIMULATED_CONFIRMED: 'Nothing needed. Demonstration only: no coverage.',
  SIMULATED_DECLINED: 'No cover in this demonstration.',
  SIMULATED_UNKNOWN: 'Wait for the insurer outcome.',
};
const auditLabel = (action: string) => {
  const text = action
    .split('.')
    .map((part) => {
      const code = part.toUpperCase();
      const known = label(code);
      if (known !== code.replaceAll('_', ' ').toLowerCase()) return known;
      return part
        .replaceAll('_', ' ')
        .replace(/\bdemo\b/g, 'demonstration')
        .replace(/^teletour$/i, 'TeleTour');
    })
    .join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const when = (value: string) =>
  new Date(value).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
/** Full proposed rate card for Gold and Platinum, with the trip's cover-days band highlighted. */
function RateCard({ startDate, endDate }: { startDate: string; endDate: string }) {
  const days = travelDays(startDate, endDate);
  const bands = [
    ...new Map(products.flatMap((p) => p.bands).map((b) => [b.minDays, b] as const)).values(),
  ].sort((a, b) => a.minDays - b.minDays);
  const prices = days
    ? products
        .map((p) => {
          const band = bandFor(p.id, startDate, endDate);
          return band ? `${p.name} ${money(band.amountMinor, p.currency)}` : null;
        })
        .filter(Boolean)
        .join(' · ')
    : '';
  return (
    <aside className="rate-card" aria-label="Proposed packages by cover days">
      <p className="rate-card-status" role="status">
        <strong>
          {days ? `${days} travel day${days === 1 ? '' : 's'}` : 'Check travel dates'}
        </strong>
        <span>
          {days
            ? prices || 'No proposed package for this duration.'
            : 'The end date must be on or after the start date.'}
        </span>
      </p>
      <table>
        <caption>Cover days and price per person</caption>
        <thead>
          <tr>
            <th scope="col">Cover days</th>
            {products.map((p) => (
              <th scope="col" className="num" key={p.id}>
                {p.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {bands.map((b) => {
            const current = !!days && b.minDays <= days && days <= b.maxDays;
            return (
              <tr key={b.minDays} className={current ? 'is-current' : undefined}>
                <th scope="row">
                  {b.minDays === b.maxDays ? b.minDays : `${b.minDays}–${b.maxDays}`}
                  {current && <span className="here">Your trip</span>}
                </th>
                {products.map((p) => {
                  const pb = p.bands.find((x) => x.minDays === b.minDays);
                  return (
                    <td className={pb ? 'num' : 'num unavailable'} key={p.id}>
                      {pb ? money(pb.amountMinor, p.currency) : 'Not offered'}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="rate-card-note">Proposed demonstration rates only.</p>
    </aside>
  );
}
const JOURNEY_STEPS = ['Trip details', 'Cover & travellers', 'Review & payment', 'ePolicy'];
type StepState = 'done' | 'active' | 'locked';
/** One step of the single insurance form. A finished step folds to its summary; locked steps wait. */
function JourneyStep({
  index,
  state,
  summary,
  open,
  onToggle,
  headRef,
  editable = false,
  children,
}: {
  index: number;
  state: StepState;
  editable?: boolean;
  summary?: string;
  open: boolean;
  onToggle?: () => void;
  headRef?: (el: HTMLButtonElement | null) => void;
  children?: ReactNode;
}) {
  const id = `journey-step-${index + 1}`;
  const shown = open && state !== 'locked';
  return (
    <section className="journey-step" data-state={state} aria-labelledby={`${id}-title`}>
      <h2 className="journey-head" id={`${id}-title`}>
        <button
          type="button"
          ref={headRef}
          aria-expanded={state === 'locked' ? undefined : shown}
          aria-controls={shown ? `${id}-body` : undefined}
          disabled={state === 'locked'}
          onClick={onToggle}
        >
          <span className="journey-num" aria-hidden="true">
            {state === 'done' ? <Check size={14} /> : index + 1}
          </span>
          <span className="journey-title">
            <span>
              Step {index + 1} · {JOURNEY_STEPS[index]}
            </span>
            {summary && <small>{summary}</small>}
          </span>
          <span className="journey-state">
            {state === 'locked'
              ? 'Locked'
              : state === 'active'
                ? 'In progress'
                : shown
                  ? 'Hide'
                  : editable
                    ? 'Edit'
                    : 'View'}
          </span>
        </button>
      </h2>
      {shown && (
        <div className="journey-body" id={`${id}-body`}>
          {children}
        </div>
      )}
    </section>
  );
}
function StatusBoard({ detail: d }: { detail: CaseDetail }) {
  const payment = d.payments[0];
  const latestTourDecision = d.tour?.decisions.reduce<string | null>(
    (latest, decision) => (!latest || decision.createdAt > latest ? decision.createdAt : latest),
    null,
  );
  const rows: { name: string; status: string; source: string; at?: string | null; next: string }[] =
    [
      {
        name: 'Insurance application',
        status: d.status,
        source: 'eTravel case record',
        at: d.updatedAt,
        next: nextFor[d.status] ?? 'Nothing needed now.',
      },
      {
        name: 'Payment',
        status: payment?.status ?? 'NOT_STARTED',
        source:
          !payment || payment.synthetic ? 'Payment simulator (demonstration)' : 'Payment provider',
        next: payment
          ? (nextFor[payment.status] ?? 'Nothing needed now.')
          : d.status === 'READY_FOR_QUOTE'
            ? 'Accept a quote, then pay.'
            : 'Opens when the application is ready for a quote.',
      },
      {
        name: 'Insurer',
        status: d.bind?.status ?? d.insurerTask?.status ?? 'NOT_STARTED',
        source: 'Insurer simulator (demonstration)',
        next:
          nextFor[d.bind?.status ?? d.insurerTask?.status ?? ''] ??
          (payment?.status === 'SIMULATED_SUCCEEDED'
            ? 'Waiting for the insurer step.'
            : 'Starts after payment.'),
      },
      ...(d.kind === 'group'
        ? [
            {
              name: 'TeleTour review',
              status: d.tour?.status ?? 'NOT_SUBMITTED',
              source: 'TeleTour officer review (demonstration)',
              at: latestTourDecision,
              next: nextFor[d.tour?.status ?? 'NOT_SUBMITTED'] ?? 'Open TeleTour for details.',
            },
          ]
        : []),
    ];
  return (
    <section className="panel status-board" aria-labelledby="status-board-title">
      <h2 id="status-board-title">
        <ShieldCheck size={19} />
        Where each part stands
      </h2>
      <p className="muted">
        Each part has its own status and source. Only the selected insurer can confirm a real
        policy.
      </p>
      <dl>
        {rows.map((row) => (
          <div className="status-row" key={row.name}>
            <dt>{row.name}</dt>
            <dd>
              <Badge value={row.status} />
              <small>
                {row.source}
                {row.at ? ` · updated ${when(row.at)}` : ''}
              </small>
              <span className="status-next">
                <strong>Next:</strong> {row.next}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
export function TourDetail({ detail: d, me, busy, act }: ActionProps & { detail: CaseDetail }) {
  const [insurerId, setInsurerId] = useState('demo-a');
  const [productId, setProductId] = useState('gold-demo');
  if (d.kind !== 'group') {
    return (
      <div className="panel" role="status">
        TeleTour is available only for group trips. <a href={`#case/${d.id}`}>Open insurance</a>.
      </div>
    );
  }
  const sharedEditable =
    d.status === 'DRAFT' && (!d.tour || ['RETURNED', 'REJECTED'].includes(d.tour.status));
  const tourLocked =
    d.bind?.status === 'SIMULATED_CONFIRMED' ||
    (d.tour &&
      ['RETURNED', 'REJECTED'].includes(d.tour.status) &&
      d.payments.some((payment) => payment.status === 'SIMULATED_SUCCEEDED'));
  return (
    <>
      <a href="#tele-tour" className="back-link">
        <ArrowLeft size={17} /> TeleTour cases
      </a>
      <PageHeading
        eyebrow={`${d.reference} · GROUP TRIP`}
        title="TeleTour Contract"
        subtitle={`${destinationLabel(d.destination)} · ${date(d.startDate)} – ${date(d.endDate)}`}
        action={<Badge value={d.tour?.status ?? 'NOT_SUBMITTED'} />}
      />
      <div className="panel">
        <h2>Shared trip and traveller roster</h2>
        <p>
          {destinationLabel(d.destination)} · {date(d.startDate)} – {date(d.endDate)} ·{' '}
          {d.travellerCount} traveller
          {d.travellerCount === 1 ? '' : 's'}
        </p>
        <p className="muted">
          These case details are reused by insurance and TeleTour. Each submission freezes its own
          workflow snapshot; neither snapshot is an issued policy or permit.
        </p>
        <p>
          Insurance: <Badge value={d.status} />{' '}
          <a href={`#case/${d.id}`}>Open insurance workflow</a>
        </p>
      </div>
      {sharedEditable && (
        <details className="shared-editor-details" open={d.travellerCount === 0}>
          <summary>Edit shared trip and travellers</summary>
          <DraftEditor
            key={`${d.id}-${d.version}`}
            detail={d}
            me={me}
            busy={busy}
            act={act}
            workflow="tour"
            insurerId={insurerId}
            onInsurerChange={setInsurerId}
            productId={productId}
            onProductChange={setProductId}
          />
        </details>
      )}
      {d.travellerCount === 0 ? (
        <div className="panel" role="status">
          Save at least one traveller in the shared roster before submitting TeleTour.
        </div>
      ) : tourLocked ? (
        <div className="panel" role="status">
          This paid or bound group needs reconciliation before another TeleTour version can be
          submitted. Payment cancellation or refund requires separate assessment. No coverage or
          permit is established by this demonstration.
        </div>
      ) : !['TOURISM_REVIEW', 'SECURITY_REVIEW', 'CORRECTION_REQUIRED', 'REJECTED'].includes(
          d.status,
        ) ? (
        <TourEditor
          key={`${d.id}-${d.version}-${d.rosterVersion}-${d.tour?.version ?? 0}-${d.tour?.status ?? ''}`}
          detail={d}
          me={me}
          busy={busy}
          act={act}
        />
      ) : (
        <div className="panel" role="status">
          This legacy review version must finish or be revised before a new TeleTour submission.
        </div>
      )}
      <GroupVerification detail={d} me={me} busy={busy} act={act} />
    </>
  );
}

function GroupVerification({ detail: d, me, busy, act }: ActionProps & { detail: CaseDetail }) {
  const [page, setPage] = useState(0);
  if (
    d.kind !== 'group' ||
    (d.verification.length === 0 &&
      !d.payments.some((payment) => payment.status === 'SIMULATED_SUCCEEDED') &&
      d.status !== 'DEMO_COMPLETE')
  )
    return null;
  const pageSize = 20;
  const pages = Math.ceil(d.verification.length / pageSize);
  const currentPage = Math.min(page, Math.max(0, pages - 1));
  const first = currentPage * pageSize;
  const names = new Map(d.payload.travellers.map((row) => [row.membershipId, row.name]));
  return (
    <div className="panel" id="verification">
      <h2>Traveller verification QR</h2>
      <p className="muted">
        Each traveller has one QR showing separate insurance and TeleTour demonstration statuses.
        Share only with an authorised person. No real coverage or permit is created.
      </p>
      <p className="fineprint">
        Case reference {d.reference}. An insurer policy number appears only after authoritative
        issuance.
      </p>
      {d.verification.length < d.travellerCount &&
        (me.role === 'submitter' ? (
          <button
            className="button secondary"
            disabled={busy}
            onClick={() =>
              void act(() => api(`/cases/${d.id}/verification-handles`, me, 'POST', {}))
            }
          >
            Prepare traveller QR
          </button>
        ) : (
          <p>Ask a submitter in this workspace to prepare the traveller QR.</p>
        ))}
      <div className="verification-grid">
        {d.verification
          .slice(first, first + pageSize)
          .map(({ token, travellerIndex, membershipId }) => (
            <TravellerQR
              key={token}
              token={token}
              name={names.get(membershipId) ?? `Traveller ${travellerIndex + 1}`}
            />
          ))}
      </div>
      {pages > 1 && (
        <nav className="page-controls traveller-pages" aria-label="Traveller QR pages">
          <span className="list-count">
            Travellers {first + 1}–{Math.min(first + pageSize, d.verification.length)} of{' '}
            {d.verification.length}
          </span>
          <select
            aria-label="Traveller QR page"
            value={currentPage}
            onChange={(event) => setPage(Number(event.target.value))}
          >
            {Array.from({ length: pages }, (_, index) => (
              <option key={index} value={index}>
                Page {index + 1} of {pages}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="button secondary"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous travellers
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={currentPage >= pages - 1}
            onClick={() => setPage(currentPage + 1)}
          >
            Next travellers
          </button>
        </nav>
      )}
    </div>
  );
}

function TravellerQR({ token, name }: { token: string; name: string }) {
  const [image, setImage] = useState('');
  const href = `${location.origin}${location.pathname}#verify/${token}`;
  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(href, { width: 208, margin: 2 }).then((url) => {
      if (active) setImage(url);
    });
    return () => {
      active = false;
    };
  }, [href]);
  return (
    <div className="verification-card">
      <strong>{name}</strong>
      {image && <img src={image} width={208} height={208} alt={`Verification QR for ${name}`} />}
      <a href={`#verify/${token}`}>Open dual-status verification</a>
    </div>
  );
}

function CoverChoice({
  children,
  startDate,
  endDate,
  travellerCount,
  insurerId,
  onInsurerChange,
  productId,
  onProductChange,
}: {
  children: ReactNode;
  startDate: string;
  endDate: string;
  travellerCount: number;
  insurerId: string;
  onInsurerChange: (id: string) => void;
  productId: string;
  onProductChange: (id: string) => void;
}) {
  const selectedProduct = products.find((product) => product.id === productId);
  const band = bandFor(productId, startDate, endDate);
  const days = travelDays(startDate, endDate);
  return (
    <div className="coverage-grid">
      <div className="coverage-inputs">
        {children}
        <fieldset className="insurer-choices">
          <legend>Choose one insurer · demonstration</legend>
          {insurers.map((insurer) => (
            <label key={insurer.id}>
              <input
                type="radio"
                name="insurer"
                value={insurer.id}
                checked={insurerId === insurer.id}
                onChange={() => onInsurerChange(insurer.id)}
              />
              <span className="insurer-mark" aria-hidden="true">
                {insurer.mark}
              </span>
              <span>{insurer.name}</span>
            </label>
          ))}
        </fieldset>
        <p className="fineprint">
          A–E are placeholders with the same proposed price and benefits; no insurer offer or logo
          is approved.
        </p>
      </div>
      <fieldset className="package-selection">
        <legend>Choose one package</legend>
        <p className="fineprint">
          Gold is selected by default. Dates highlight the matching price band.
        </p>
        {products.map((product) => {
          const priceBand = bandFor(product.id, startDate, endDate);
          return (
            <label className="package-option" key={product.id}>
              <input
                type="radio"
                name="package"
                value={product.id}
                checked={productId === product.id}
                disabled={!priceBand}
                onChange={() => onProductChange(product.id)}
              />
              <span>
                <strong>{product.name}</strong>
                <small>
                  {priceBand
                    ? `${priceBand.minDays}–${priceBand.maxDays} day band · ${money(priceBand.amountMinor, product.currency)} per person`
                    : 'Unavailable for these dates'}
                </small>
              </span>
            </label>
          );
        })}
        <p role="status" className="fineprint">
          {days
            ? `${days} inclusive travel day${days === 1 ? '' : 's'}`
            : 'Check the entry and exit dates'}
          {band && travellerCount > 0
            ? ` · Estimated total ${money(band.amountMinor * travellerCount, selectedProduct!.currency)}`
            : ''}
        </p>
      </fieldset>
      <section className="coverage-detail" aria-label="Proposed package coverage details">
        <div className="coverage-band">
          <h3>{selectedProduct?.name ?? 'Package'} · proposed coverage details</h3>
          {band ? (
            <>
              <span className="coverage-eyeline">{selectedProduct!.description}</span>
              <span className="coverage-eyeline coverage-headline-label">
                {selectedProduct!.features[0]?.split(': ')[0]}
              </span>
              <strong>{selectedProduct!.features[0]?.split(': ')[1] ?? ''}</strong>
              <span className="coverage-tag">Proposed · not coverage</span>
            </>
          ) : (
            <span className="coverage-eyeline">
              No proposed demonstration package covers the selected dates.
            </span>
          )}
        </div>
        {band && (
          <>
            <dl className="coverage-list">
              {selectedProduct!.features.slice(1).map((feature) => {
                const [term, ...rest] = feature.split(': ');
                return (
                  <div key={feature}>
                    <dt>{term}</dt>
                    <dd>{rest.join(': ') || term}</dd>
                  </div>
                );
              })}
            </dl>
            <p className="coverage-terms">
              <strong>Terms and exclusions:</strong> {selectedProduct!.exclusions} Proposal version{' '}
              {selectedProduct!.termsVersion}. Requested dates are not confirmed cover dates.
            </p>
          </>
        )}
      </section>
    </div>
  );
}

function sharedDraftPayload(detail: CaseDetail): Application {
  if (!detail.tour) return detail.payload;
  const returned = ['RETURNED', 'REJECTED'].includes(detail.tour.status);
  const entry = returned ? detail.payload : detail.tour.payload;
  return {
    ...detail.payload,
    entryPoint: entry.entryPoint,
    entryBorder: entry.entryBorder,
  };
}

function DraftEditor({
  detail,
  me,
  busy,
  act,
  workflow = 'insurance',
  insurerId,
  onInsurerChange,
  productId,
  onProductChange,
  tripSlot,
}: ActionProps & {
  detail: CaseDetail;
  workflow?: 'insurance' | 'tour';
  insurerId: string;
  onInsurerChange: (id: string) => void;
  productId: string;
  onProductChange: (id: string) => void;
  /** When set, trip fields render in this element (step 1) with their own save button. */
  tripSlot?: HTMLElement | null;
}) {
  const { catalog, error: referenceError } = useLaoReferences();
  const [p, setP] = useState<Application>(() => sharedDraftPayload(detail)),
    [csv, setCsv] = useState(''),
    [sourceKind, setSourceKind] = useState<'csv' | 'xlsx'>('csv'),
    [importBatchId, setImportBatchId] = useState<string | null>(null),
    [importSelection, setImportSelection] = useState<
      { index: number; sourceRow: number; proof: string }[] | null
    >(null),
    [chosenRows, setChosenRows] = useState<number[]>([]),
    [validPage, setValidPage] = useState(0),
    [travellerPage, setTravellerPage] = useState(0),
    [invalidTraveller, setInvalidTraveller] = useState<{
      index: number;
      field: 'name' | 'nationality' | 'birthDate' | 'documentNumber';
      message: string;
    } | null>(null),
    [preview, setPreview] = useState<{
      rows: Traveller[];
      errors: FieldError[];
      batchId?: string;
      rowProofs?: string[];
      sourceRows?: number[];
    } | null>(null);
  const importGeneration = useRef(0);
  const travellerPageSize = 20;
  const [errorPage, setErrorPage] = useState(0);
  const errorPageSize = 20;
  async function chooseManifest(file: File) {
    const generation = ++importGeneration.current;
    setPreview(null);
    setErrorPage(0);
    setValidPage(0);
    setChosenRows([]);
    setImportBatchId(null);
    setImportSelection(null);
    setCsv('');
    setSourceKind(/\.xlsx$/i.test(file.name) ? 'xlsx' : 'csv');
    if (file.size > 512000 || !/\.(csv|xlsx)$/i.test(file.name)) {
      setPreview({
        rows: [],
        errors: [{ path: 'file', message: 'Choose CSV or XLSX smaller than 500 KB.' }],
      });
      return;
    }
    try {
      if (/\.csv$/i.test(file.name)) {
        const text = await file.text();
        if (generation === importGeneration.current) setCsv(text);
        return;
      }
      const worker = new Worker(new URL('./manifest-worker.ts', import.meta.url), {
        type: 'module',
      });
      try {
        const buffer = await file.arrayBuffer();
        const csv = await new Promise<string>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('XLSX processing timed out.')), 10000);
          worker.onmessage = (event: MessageEvent<{ csv?: string; error?: string }>) => {
            clearTimeout(timeout);
            if (event.data.error) reject(new Error(event.data.error));
            else if (event.data.csv) resolve(event.data.csv);
            else reject(new Error('XLSX could not be read.'));
          };
          worker.onerror = () => {
            clearTimeout(timeout);
            reject(new Error('XLSX could not be read.'));
          };
          worker.postMessage(buffer, [buffer]);
        });
        if (new Blob([csv]).size > 512000) throw new Error('Converted manifest exceeds 500 KB.');
        if (generation === importGeneration.current) setCsv(csv);
      } finally {
        worker.terminate();
      }
    } catch (error) {
      if (generation !== importGeneration.current) return;
      setPreview({
        rows: [],
        errors: [
          {
            path: 'file',
            message: error instanceof Error ? error.message : 'XLSX could not be read.',
          },
        ],
      });
    }
  }
  useEffect(
    () => () => {
      importGeneration.current++;
    },
    [],
  );
  useEffect(() => {
    setP(sharedDraftPayload(detail));
    setTravellerPage(0);
    setInvalidTraveller(null);
    setImportBatchId(null);
    setImportSelection(null);
    setPreview(null);
    setErrorPage(0);
    setValidPage(0);
    setChosenRows([]);
  }, [detail]);
  useEffect(() => {
    if (
      invalidTraveller &&
      Math.floor(invalidTraveller.index / travellerPageSize) === travellerPage
    ) {
      const input = document.getElementById(
        `traveller-${invalidTraveller.index}-${invalidTraveller.field}`,
      );
      input?.focus();
      input?.scrollIntoView({ block: 'center' });
    }
  }, [invalidTraveller, travellerPage]);
  useEffect(() => {
    if (!bandFor(productId, p.startDate, p.endDate) && bandFor('gold-demo', p.startDate, p.endDate))
      onProductChange('gold-demo');
  }, [p.startDate, p.endDate, productId, onProductChange]);
  const updateTraveller = (index: number, key: keyof Traveller, value: string) => {
    setInvalidTraveller(null);
    setImportBatchId(null);
    setImportSelection(null);
    setP({
      ...p,
      travellers: p.travellers.map((t, i) => (i === index ? { ...t, [key]: value } : t)),
    });
  };
  const firstTraveller = travellerPage * travellerPageSize,
    travellerPages = Math.ceil(p.travellers.length / travellerPageSize);
  function downloadCsv(filename: string, content: string) {
    const url = URL.createObjectURL(
      new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function template() {
    downloadCsv(
      'etravel-manifest.csv',
      'name,nationality,birthDate,documentNumber\nSynthetic Traveller,LA,1990-01-01,TEST-001\n',
    );
  }
  const tripInputs = (
    <>
      {workflow === 'insurance' && (
        <BorderPicker
          title="Planned entry"
          catalog={catalog}
          value={p.entryBorder}
          text={p.entryPoint ?? ''}
          required={false}
          onChange={(text, border) =>
            setP({ ...p, entryPoint: text || undefined, entryBorder: border })
          }
        />
      )}
      {referenceError ? (
        <Field label="Destination" hint="The place list is unavailable; enter the destination.">
          <input
            required
            minLength={2}
            maxLength={160}
            value={p.destination}
            onChange={(e) =>
              setP({ ...p, destination: e.target.value, destinationPlace: undefined })
            }
          />
        </Field>
      ) : (
        <PlacePicker
          key={detail.version}
          level="district"
          title="Destination"
          catalog={catalog}
          error={referenceError}
          value={p.destinationPlace}
          onChange={(place) =>
            setP({
              ...p,
              destinationPlace: place,
              destination: place ? destinationText(place) : p.destination,
            })
          }
        />
      )}
      {referenceError && (
        <p className="muted" role="status">
          Place{workflow === 'insurance' ? ' and border' : ''} references are unavailable. Enter
          details manually.
        </p>
      )}
      <div className="form-grid">
        <Field
          label={
            workflow === 'tour'
              ? 'Planned entry date'
              : 'Planned entry date / requested cover start'
          }
        >
          <input
            type="date"
            required
            value={p.startDate}
            onChange={(e) => setP({ ...p, startDate: e.target.value })}
          />
        </Field>
        <Field
          label={
            workflow === 'tour' ? 'Planned exit date' : 'Planned exit date / requested cover end'
          }
        >
          <input
            type="date"
            required
            min={p.startDate}
            value={p.endDate}
            onChange={(e) => setP({ ...p, endDate: e.target.value })}
          />
        </Field>
      </div>
      {workflow === 'insurance' && (
        <p className="fineprint">
          Requested dates are not confirmed cover dates. The insurer determines the actual policy
          period.
        </p>
      )}
    </>
  );
  const save = (e: FormEvent) => {
    e.preventDefault();
    void act(async () => {
      try {
        await api(`/cases/${detail.id}`, me, 'PUT', {
          expectedVersion: detail.version,
          payload: p,
          ...(importBatchId ? { importBatchId } : {}),
          ...(importSelection ? { importSelection } : {}),
        });
      } catch (error) {
        if (error instanceof ApiError) {
          for (const field of error.fields) {
            const match =
              /^payload\.travellers\.(\d+)\.(name|nationality|birthDate|documentNumber)$/.exec(
                field.path,
              );
            if (!match) continue;
            const index = Number(match[1]);
            setInvalidTraveller({
              index,
              field: match[2] as 'name' | 'nationality' | 'birthDate' | 'documentNumber',
              message: field.message,
            });
            setTravellerPage(Math.floor(index / travellerPageSize));
            break;
          }
        }
        throw error;
      }
    });
  };
  const tripInStepOne = workflow === 'insurance' && tripSlot !== undefined;
  return (
    <>
      {tripInStepOne &&
        tripSlot &&
        createPortal(
          <form className="trip-step-form" onSubmit={save}>
            <div className="trip-layout">
              <div className="trip-fields">{tripInputs}</div>
              <RateCard startDate={p.startDate} endDate={p.endDate} />
            </div>
            <div className="form-actions">
              <button className="button primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save trip details'} <Check size={17} />
              </button>
            </div>
          </form>,
          tripSlot,
        )}
      <form className="draft-editor" onSubmit={save}>
        <div className="panel">
          <h3 id="trip-and-cover">{tripInStepOne ? 'Cover' : 'Trip and cover'}</h3>
          {workflow === 'insurance' ? (
            <CoverChoice
              startDate={p.startDate}
              endDate={p.endDate}
              travellerCount={p.travellers.length}
              insurerId={insurerId}
              onInsurerChange={onInsurerChange}
              productId={productId}
              onProductChange={onProductChange}
            >
              {tripInStepOne ? (
                <p className="muted">
                  Trip: {destinationLabel(p.destination)} · {date(p.startDate)} – {date(p.endDate)}.
                  Change it in step 1.
                </p>
              ) : (
                tripInputs
              )}
            </CoverChoice>
          ) : (
            tripInputs
          )}
        </div>
        <div className="panel">
          <div className="section-title">
            <div>
              <h3>Traveller details</h3>
              <p className="muted">Enter names as they appear on the travel document.</p>
            </div>
            <span className="count-pill">{p.travellers.length}</span>
          </div>
          {invalidTraveller && (
            <p id="traveller-error" className="error" role="alert">
              Traveller {invalidTraveller.index + 1} ·{' '}
              {
                {
                  name: 'Full name',
                  nationality: 'Nationality',
                  birthDate: 'Date of birth',
                  documentNumber: 'Travel document number',
                }[invalidTraveller.field]
              }
              : {invalidTraveller.message}
            </p>
          )}
          {p.travellers.length === 0 && (
            <div className="roster-example">
              <p>
                <strong>Example only · not saved</strong>
              </p>
              <div
                className="table-scroll"
                role="region"
                aria-label="Example traveller table"
                tabIndex={0}
              >
                <table>
                  <thead>
                    <tr>
                      <th>Full name</th>
                      <th>Nationality</th>
                      <th>Date of birth</th>
                      <th>Travel document number</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Sample Traveller</td>
                      <td>LA</td>
                      <td>1990-01-01</td>
                      <td>TEST-001</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {p.travellers
            .slice(firstTraveller, firstTraveller + travellerPageSize)
            .map((t, offset) => {
              const i = firstTraveller + offset;
              return (
                <fieldset className="traveller-form" key={i}>
                  <legend>Traveller {i + 1}</legend>
                  <div className="traveller-heading">
                    <span className="eyebrow">PERSON {String(i + 1).padStart(2, '0')}</span>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove traveller ${i + 1}`}
                      onClick={() => {
                        setInvalidTraveller(null);
                        setImportBatchId(null);
                        setImportSelection(null);
                        setP({ ...p, travellers: p.travellers.filter((_, n) => n !== i) });
                        setTravellerPage(
                          Math.min(
                            travellerPage,
                            Math.max(
                              0,
                              Math.ceil((p.travellers.length - 1) / travellerPageSize) - 1,
                            ),
                          ),
                        );
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <div className="form-grid">
                    <Field label="Full name">
                      <input
                        id={`traveller-${i}-name`}
                        aria-describedby={
                          invalidTraveller?.index === i && invalidTraveller.field === 'name'
                            ? 'traveller-error'
                            : undefined
                        }
                        required
                        minLength={2}
                        maxLength={160}
                        value={t.name}
                        onChange={(e) => updateTraveller(i, 'name', e.target.value)}
                      />
                    </Field>
                    <Field label="Nationality (two letters)">
                      <input
                        id={`traveller-${i}-nationality`}
                        aria-describedby={
                          invalidTraveller?.index === i && invalidTraveller.field === 'nationality'
                            ? 'traveller-error'
                            : undefined
                        }
                        required
                        pattern="[a-zA-Z]{2}"
                        maxLength={2}
                        value={t.nationality}
                        onChange={(e) =>
                          updateTraveller(i, 'nationality', e.target.value.toUpperCase())
                        }
                      />
                    </Field>
                    <Field label="Date of birth">
                      <input
                        id={`traveller-${i}-birthDate`}
                        aria-describedby={
                          invalidTraveller?.index === i && invalidTraveller.field === 'birthDate'
                            ? 'traveller-error'
                            : undefined
                        }
                        required
                        type="date"
                        value={t.birthDate}
                        onChange={(e) => updateTraveller(i, 'birthDate', e.target.value)}
                      />
                    </Field>
                    <Field
                      label="Travel document number"
                      hint={
                        me.mode === 'demonstration'
                          ? 'Use a synthetic value such as TEST-001.'
                          : undefined
                      }
                    >
                      <input
                        id={`traveller-${i}-documentNumber`}
                        aria-describedby={
                          invalidTraveller?.index === i &&
                          invalidTraveller.field === 'documentNumber'
                            ? 'traveller-error'
                            : undefined
                        }
                        required
                        minLength={3}
                        maxLength={40}
                        autoComplete="off"
                        value={t.documentNumber}
                        onChange={(e) => updateTraveller(i, 'documentNumber', e.target.value)}
                      />
                    </Field>
                  </div>
                </fieldset>
              );
            })}
          {travellerPages > 1 && (
            <nav className="page-controls traveller-pages" aria-label="Traveller pages">
              <span className="list-count">
                Travellers {firstTraveller + 1}–
                {Math.min(firstTraveller + travellerPageSize, p.travellers.length)} of{' '}
                {p.travellers.length}
              </span>
              <select
                aria-label="Traveller page"
                value={travellerPage}
                onChange={(e) => setTravellerPage(Number(e.target.value))}
              >
                {Array.from({ length: travellerPages }, (_, page) => (
                  <option value={page} key={page}>
                    Page {page + 1} of {travellerPages}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="button secondary"
                disabled={travellerPage === 0}
                onClick={() => setTravellerPage(travellerPage - 1)}
              >
                Previous travellers
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={travellerPage >= travellerPages - 1}
                onClick={() => setTravellerPage(travellerPage + 1)}
              >
                Next travellers
              </button>
            </nav>
          )}
          <div className="roster-actions">
            <button
              type="button"
              className="button secondary"
              disabled={p.travellers.length >= 1000}
              onClick={() => {
                setInvalidTraveller(null);
                setImportBatchId(null);
                setImportSelection(null);
                setP({ ...p, travellers: [...p.travellers, emptyTraveller()] });
                setTravellerPage(Math.floor(p.travellers.length / travellerPageSize));
              }}
            >
              <Plus size={17} />
              Add traveller
            </button>
            <button type="button" className="text-link" onClick={template}>
              Download CSV template <Download size={14} />
            </button>
          </div>
          {(p.kind === 'group' || p.kind === 'individual') && (
            <>
              {preview?.errors.length ? (
                <p className="error-copy" role="alert">
                  Manifest preview: {preview.errors[0].message}
                </p>
              ) : null}
              <details className="import-panel">
                <summary>
                  <Upload size={16} />
                  Import a CSV or XLSX manifest
                </summary>
                <p>
                  Preview up to 1,000 rows before replacing your draft manifest. Nothing is saved
                  until you choose Save draft.
                </p>
                <Field label="CSV or XLSX file">
                  <input
                    type="file"
                    accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void chooseManifest(file);
                    }}
                  />
                </Field>
                <Field label="Or paste CSV">
                  <textarea
                    rows={4}
                    value={csv}
                    onChange={(e) => {
                      importGeneration.current++;
                      setCsv(e.target.value);
                      setPreview(null);
                      setErrorPage(0);
                      setValidPage(0);
                      setChosenRows([]);
                      setImportBatchId(null);
                      setImportSelection(null);
                      setSourceKind('csv');
                    }}
                    placeholder="name,nationality,birthDate,documentNumber"
                  />
                </Field>
                <button
                  type="button"
                  className="button secondary"
                  disabled={!csv || busy}
                  onClick={() => {
                    const generation = importGeneration.current;
                    void act(async () => {
                      const result = await api<{
                        rows: Traveller[];
                        errors: FieldError[];
                        batchId: string;
                        rowProofs: string[];
                        sourceRows: number[];
                      }>('/imports/preview', me, 'POST', { csv, caseId: detail.id, sourceKind });
                      if (generation === importGeneration.current) {
                        setPreview(result);
                        setErrorPage(0);
                        setValidPage(0);
                        setChosenRows([]);
                      }
                    }, false);
                  }}
                >
                  Preview manifest
                </button>
                {preview && (
                  <div role="status">
                    <p>
                      {preview.rows.length} valid rows · {preview.errors.length} errors
                    </p>
                    {preview.errors
                      .slice(errorPage * errorPageSize, (errorPage + 1) * errorPageSize)
                      .map((e, i) => (
                        <p className="error-copy" key={errorPage * errorPageSize + i}>
                          {e.path}: {e.message}
                        </p>
                      ))}
                    {preview.errors.length > errorPageSize && (
                      <nav className="page-controls" aria-label="Manifest error pages">
                        <span className="list-count">
                          Errors {errorPage * errorPageSize + 1}–
                          {Math.min((errorPage + 1) * errorPageSize, preview.errors.length)} of{' '}
                          {preview.errors.length}
                        </span>
                        <button
                          type="button"
                          className="button secondary"
                          disabled={errorPage === 0}
                          onClick={() => setErrorPage(errorPage - 1)}
                        >
                          Previous errors
                        </button>
                        <button
                          type="button"
                          className="button secondary"
                          disabled={(errorPage + 1) * errorPageSize >= preview.errors.length}
                          onClick={() => setErrorPage(errorPage + 1)}
                        >
                          Next errors
                        </button>
                      </nav>
                    )}
                    {preview.errors.length > 0 && (
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() =>
                          downloadCsv(
                            'etravel-manifest-errors.csv',
                            [
                              'location,reason',
                              ...preview.errors.map(({ path, message }) =>
                                [path, message]
                                  .map((value) => `"${value.replaceAll('"', '""')}"`)
                                  .join(','),
                              ),
                            ].join('\r\n'),
                          )
                        }
                      >
                        Download error report
                      </button>
                    )}
                    {preview.rows.length > 0 && preview.errors.length === 0 && (
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => {
                          setInvalidTraveller(null);
                          setP({ ...p, travellers: preview.rows });
                          setTravellerPage(0);
                          setImportBatchId(preview.batchId ?? null);
                          setImportSelection(null);
                          setPreview(null);
                        }}
                      >
                        Replace draft manifest with these rows
                      </button>
                    )}
                    {preview.rows.length > 0 &&
                      preview.errors.length > 0 &&
                      preview.batchId &&
                      preview.rowProofs?.length === preview.rows.length &&
                      preview.sourceRows?.length === preview.rows.length && (
                        <fieldset className="valid-row-choices">
                          <legend>Valid rows to apply</legend>
                          <p>
                            Choose the valid rows that will replace the draft manifest. Invalid and
                            unselected rows will stay out.
                          </p>
                          {preview.rows
                            .slice(
                              validPage * travellerPageSize,
                              (validPage + 1) * travellerPageSize,
                            )
                            .map((row, offset) => {
                              const index = validPage * travellerPageSize + offset;
                              return (
                                <label key={index}>
                                  <input
                                    type="checkbox"
                                    aria-label={`Select source row ${preview.sourceRows![index]}`}
                                    checked={chosenRows.includes(index)}
                                    onChange={(event) =>
                                      setChosenRows((current) =>
                                        event.target.checked
                                          ? [...current, index].sort((a, b) => a - b)
                                          : current.filter((value) => value !== index),
                                      )
                                    }
                                  />
                                  <span>
                                    Source row {preview.sourceRows![index]}: {row.name} ·{' '}
                                    {row.nationality}
                                  </span>
                                </label>
                              );
                            })}
                          {preview.rows.length > travellerPageSize && (
                            <nav className="page-controls" aria-label="Valid manifest row pages">
                              <span className="list-count">
                                Valid rows {validPage * travellerPageSize + 1}–
                                {Math.min((validPage + 1) * travellerPageSize, preview.rows.length)}{' '}
                                of {preview.rows.length}
                              </span>
                              <button
                                type="button"
                                className="button secondary"
                                disabled={validPage === 0}
                                onClick={() => setValidPage(validPage - 1)}
                              >
                                Previous valid rows
                              </button>
                              <button
                                type="button"
                                className="button secondary"
                                disabled={
                                  (validPage + 1) * travellerPageSize >= preview.rows.length
                                }
                                onClick={() => setValidPage(validPage + 1)}
                              >
                                Next valid rows
                              </button>
                            </nav>
                          )}
                          <button
                            type="button"
                            className="button secondary"
                            onClick={() => setChosenRows(preview.rows.map((_, index) => index))}
                          >
                            Select all valid rows
                          </button>
                          <p className="selected-row-summary">
                            Selected source rows ({chosenRows.length}):{' '}
                            {chosenRows.length
                              ? chosenRows.map((index) => preview.sourceRows![index]).join(', ')
                              : 'None'}
                          </p>
                          <button
                            type="button"
                            className="button secondary"
                            disabled={chosenRows.length === 0}
                            onClick={() => {
                              setInvalidTraveller(null);
                              setP({
                                ...p,
                                travellers: chosenRows.map((index) => preview.rows[index]),
                              });
                              setTravellerPage(0);
                              setImportBatchId(preview.batchId ?? null);
                              setImportSelection(
                                chosenRows.map((index) => ({
                                  index,
                                  sourceRow: preview.sourceRows![index],
                                  proof: preview.rowProofs![index],
                                })),
                              );
                              setPreview(null);
                            }}
                          >
                            Confirm and replace draft with {chosenRows.length} selected valid rows
                          </button>
                        </fieldset>
                      )}
                  </div>
                )}
              </details>
            </>
          )}
        </div>
        <div className="save-bar">
          <span>
            <LockKeyhole size={14} />
            Your draft is private to this workspace.
          </span>
          <button className="button primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save draft'} <Check size={17} />
          </button>
        </div>
      </form>
    </>
  );
}

function TourEditor({ detail, me, busy, act }: ActionProps & { detail: CaseDetail }) {
  const tour = detail.tour;
  const shared = sharedDraftPayload(detail);
  const entry =
    detail.insuranceEntry ??
    (tour && ['RETURNED', 'REJECTED'].includes(tour.status) && !shared.entryPoint
      ? tour.payload
      : shared);
  const { catalog, error: referenceError } = useLaoReferences();
  const [reviewing, setReviewing] = useState(false);
  const [assignmentPage, setAssignmentPage] = useState(0);
  const [vehicleResult, setVehicleResult] = useState('');
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const entryInput = useRef<HTMLInputElement>(null);
  const reviewed = useRef(false);
  const [p, setP] = useState<Application>(() => {
    const prior = tour?.payload ?? detail.payload;
    const legacyRoster = detail.payload.travellers.some((row) => !row.membershipId);
    const currentIds = new Set(detail.payload.travellers.map((row) => row.membershipId));
    const priorVehicles = prior.vehicles
      ?.map((vehicle) => ({
        ...vehicle,
        travellerIds: vehicle.travellerIds.filter((id) => currentIds.has(id)),
      }))
      .filter((vehicle) => vehicle.travellerIds.length);
    return {
      ...detail.payload,
      ...prior,
      vehicleLicence: legacyRoster ? prior.vehicleLicence : undefined,
      vehicles: legacyRoster
        ? undefined
        : priorVehicles?.length
          ? priorVehicles
          : [
              {
                number: prior.vehicleLicence?.number ?? '',
                expiresOn: prior.vehicleLicence?.expiresOn ?? '',
                capacity:
                  prior.vehicleLicence?.capacity ?? Math.max(1, detail.payload.travellers.length),
                travellerIds: detail.payload.travellers.flatMap((row) =>
                  row.membershipId ? [row.membershipId] : [],
                ),
              },
            ],
      startDate: detail.payload.startDate,
      endDate: detail.payload.endDate,
      destination: detail.payload.destination,
      destinationPlace: detail.payload.destinationPlace,
      entryPoint: entry.entryPoint,
      entryBorder: entry.entryBorder,
      travellers: detail.payload.travellers,
      itinerary: tour?.payload.itinerary ?? detail.payload.itinerary,
    };
  });
  const legacyRoster = p.travellers.some((row) => !row.membershipId);
  const assignmentPageSize = 20;
  const firstAssignment = assignmentPage * assignmentPageSize;
  const assignmentPages = Math.ceil(p.travellers.length / assignmentPageSize);
  const assignedIds = new Set(p.vehicles?.flatMap((vehicle) => vehicle.travellerIds));
  const assignedCount = p.travellers.filter(
    (row) => row.membershipId && assignedIds.has(row.membershipId),
  ).length;
  const vehicleSeats = p.vehicles?.reduce((total, vehicle) => total + vehicle.capacity, 0) ?? 0;
  const canDistribute =
    (p.vehicles?.length ?? 0) > 0 &&
    p.travellers.length > 0 &&
    p.travellers.every((row) => row.membershipId) &&
    p.vehicles?.every(
      (vehicle) =>
        Number.isInteger(vehicle.capacity) && vehicle.capacity >= 1 && vehicle.capacity <= 1000,
    ) &&
    vehicleSeats >= p.travellers.length;
  const assignmentPager =
    assignmentPages > 1 ? (
      <nav className="page-controls traveller-pages" aria-label="Vehicle assignment pages">
        <span className="list-count">
          Travellers {firstAssignment + 1}–
          {Math.min(firstAssignment + assignmentPageSize, p.travellers.length)} of{' '}
          {p.travellers.length}
        </span>
        <select
          aria-label="Vehicle assignment page"
          value={assignmentPage}
          onChange={(event) => setAssignmentPage(Number(event.target.value))}
        >
          {Array.from({ length: assignmentPages }, (_, page) => (
            <option key={page} value={page}>
              Page {page + 1} of {assignmentPages}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="button secondary"
          disabled={assignmentPage === 0}
          onClick={() => setAssignmentPage(assignmentPage - 1)}
        >
          Previous travellers
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={assignmentPage >= assignmentPages - 1}
          onClick={() => setAssignmentPage(assignmentPage + 1)}
        >
          Next travellers
        </button>
      </nav>
    ) : null;
  useEffect(() => {
    if (reviewing) {
      reviewed.current = true;
      reviewHeading.current?.focus();
    } else if (reviewed.current) entryInput.current?.focus();
  }, [reviewing]);
  const editable =
    me.role === 'submitter' && (!tour || ['RETURNED', 'REJECTED'].includes(tour.status));
  function generateDays() {
    const days: Application['itinerary'] = [];
    for (
      let t = Date.parse(p.startDate);
      t <= Date.parse(p.endDate) && days.length < 90;
      t += 86400000
    ) {
      const day = new Date(t).toISOString().slice(0, 10);
      days.push(
        p.itinerary.find((row) => row.date === day) ?? {
          date: day,
          route: '',
          meals: '',
          stay: '',
          shopping: 'None',
        },
      );
    }
    setP({ ...p, itinerary: days });
  }
  return (
    <section className="panel" id="teletour">
      <div className="section-title">
        <div>
          <span className="eyebrow">SEPARATE GROUP WORKFLOW</span>
          <h2>Plan and evidence</h2>
        </div>
        <Badge value={tour?.status ?? 'NOT_SUBMITTED'} />
      </div>
      <p className="muted">
        The shared trip and {p.travellers.length} traveller
        {p.travellers.length === 1 ? '' : 's'} are reused. Each TeleTour submission creates a
        separate immutable version. Local reviewer decisions are demonstrations, not government
        permits.
      </p>
      {tour && (
        <p>
          TeleTour version {tour.version} · snapshot <code>{tour.snapshotHash.slice(0, 16)}…</code>
        </p>
      )}
      {tour &&
        ['tourism', 'security'].map((stage) => {
          const decision = tour.decisions.find((item) => item.stage === stage);
          return (
            <p key={stage}>
              {stage === 'tourism' ? 'Tourism' : 'Public security'}:{' '}
              {decision ? (
                <>
                  <Badge value={decision.outcome} /> {decision.reason}
                </>
              ) : (
                'Awaiting assigned reviewer'
              )}
            </p>
          );
        })}
      {me.role === 'preparer' && (
        <p>Only a submitter in this workspace can submit a TeleTour version.</p>
      )}
      {editable && !reviewing && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setReviewing(true);
          }}
        >
          <div className="form-grid">
            {detail.insuranceEntry ? (
              <Field label="Entry checkpoint · frozen with insurance">
                <input ref={entryInput} readOnly value={p.entryPoint ?? ''} />
              </Field>
            ) : (
              <BorderPicker
                title="Entry"
                catalog={catalog}
                value={p.entryBorder}
                text={p.entryPoint ?? ''}
                inputRef={entryInput}
                onChange={(entryPoint, entryBorder) => setP({ ...p, entryPoint, entryBorder })}
              />
            )}
            <BorderPicker
              title="Exit"
              catalog={catalog}
              value={p.exitBorder}
              text={p.exitPoint ?? ''}
              onChange={(exitPoint, exitBorder) => setP({ ...p, exitPoint, exitBorder })}
            />
          </div>
          {referenceError && (
            <p className="muted" role="status">
              Border references are unavailable. Enter checkpoint details manually.
            </p>
          )}
          <div className="notice">
            <strong>Licence declarations · unverified</strong>
            <span>
              References are checked locally for completeness and dates only. They are not authority
              verified.
            </span>
          </div>
          {(['companyLicence', 'guideLicence'] as const).map((key) => (
            <fieldset className="licence-form" key={key}>
              <legend>{key === 'companyLicence' ? 'Company' : 'Guide'} licence</legend>
              <div className="form-grid">
                <Field label="Licence reference">
                  <input
                    required
                    minLength={2}
                    maxLength={80}
                    value={p[key]?.number ?? ''}
                    onChange={(e) =>
                      setP({
                        ...p,
                        [key]: {
                          ...p[key],
                          number: e.target.value,
                          expiresOn: p[key]?.expiresOn ?? '',
                        },
                      })
                    }
                  />
                </Field>
                <Field label="Valid until">
                  <input
                    required
                    type="date"
                    value={p[key]?.expiresOn ?? ''}
                    onChange={(e) =>
                      setP({
                        ...p,
                        [key]: {
                          ...p[key],
                          number: p[key]?.number ?? '',
                          expiresOn: e.target.value,
                        },
                      })
                    }
                  />
                </Field>
              </div>
            </fieldset>
          ))}
          {legacyRoster ? (
            <fieldset className="licence-form">
              <legend>Legacy vehicle licence</legend>
              <p className="muted">
                This historical roster has no stable traveller IDs. Its single vehicle declaration
                remains available for an amendment.
              </p>
              <div className="form-grid">
                <Field label="Licence reference">
                  <input
                    required
                    minLength={2}
                    maxLength={80}
                    value={p.vehicleLicence?.number ?? ''}
                    onChange={(e) =>
                      setP({
                        ...p,
                        vehicleLicence: {
                          number: e.target.value,
                          expiresOn: p.vehicleLicence?.expiresOn ?? '',
                          capacity: p.vehicleLicence?.capacity ?? p.travellers.length,
                        },
                      })
                    }
                  />
                </Field>
                <Field label="Valid until">
                  <input
                    required
                    type="date"
                    value={p.vehicleLicence?.expiresOn ?? ''}
                    onChange={(e) =>
                      setP({
                        ...p,
                        vehicleLicence: {
                          number: p.vehicleLicence?.number ?? '',
                          expiresOn: e.target.value,
                          capacity: p.vehicleLicence?.capacity ?? p.travellers.length,
                        },
                      })
                    }
                  />
                </Field>
                <Field label="Passenger capacity">
                  <input
                    required
                    type="number"
                    min={p.travellers.length}
                    max={1000}
                    value={p.vehicleLicence?.capacity ?? p.travellers.length}
                    onChange={(e) =>
                      setP({
                        ...p,
                        vehicleLicence: {
                          number: p.vehicleLicence?.number ?? '',
                          expiresOn: p.vehicleLicence?.expiresOn ?? '',
                          capacity: Number(e.target.value),
                        },
                      })
                    }
                  />
                </Field>
              </div>
            </fieldset>
          ) : (
            <>
              <div className="section-title">
                <div>
                  <h3>Vehicles and traveller assignments</h3>
                  <p className="muted">
                    {assignedCount} of {p.travellers.length} travellers assigned. Each traveller
                    must have one vehicle; capacity is checked per vehicle.
                  </p>
                </div>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() =>
                    setP({
                      ...p,
                      vehicles: [
                        ...(p.vehicles ?? []),
                        { number: '', expiresOn: '', capacity: 1, travellerIds: [] },
                      ],
                    })
                  }
                >
                  Add vehicle
                </button>
              </div>
              {p.vehicles?.map((vehicle, index) => (
                <fieldset className="licence-form" key={index}>
                  <legend>
                    Vehicle {index + 1} · {vehicle.travellerIds.length} assigned
                  </legend>
                  <div className="form-grid">
                    <Field label="Licence reference">
                      <input
                        required
                        minLength={2}
                        maxLength={80}
                        value={vehicle.number}
                        onChange={(e) =>
                          setP({
                            ...p,
                            vehicles: p.vehicles?.map((row, i) =>
                              i === index ? { ...row, number: e.target.value } : row,
                            ),
                          })
                        }
                      />
                    </Field>
                    <Field label="Valid until">
                      <input
                        required
                        type="date"
                        value={vehicle.expiresOn}
                        onChange={(e) =>
                          setP({
                            ...p,
                            vehicles: p.vehicles?.map((row, i) =>
                              i === index ? { ...row, expiresOn: e.target.value } : row,
                            ),
                          })
                        }
                      />
                    </Field>
                    <Field label="Passenger capacity">
                      <input
                        required
                        type="number"
                        min={1}
                        max={1000}
                        value={vehicle.capacity}
                        onChange={(e) =>
                          setP({
                            ...p,
                            vehicles: p.vehicles?.map((row, i) =>
                              i === index ? { ...row, capacity: Number(e.target.value) } : row,
                            ),
                          })
                        }
                      />
                    </Field>
                  </div>
                  {(p.vehicles?.length ?? 0) > 1 && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={vehicle.travellerIds.length > 0}
                      onClick={() =>
                        setP({ ...p, vehicles: p.vehicles?.filter((_, i) => i !== index) })
                      }
                    >
                      Remove empty vehicle
                    </button>
                  )}
                </fieldset>
              ))}
              {(p.vehicles?.length ?? 0) > 0 && (
                <div className="form-actions">
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy || !canDistribute}
                    onClick={() => {
                      const ids = p.travellers.flatMap((row) =>
                        row.membershipId ? [row.membershipId] : [],
                      );
                      let next = 0;
                      const vehicles = p.vehicles
                        ?.map((vehicle) => {
                          const travellerIds = ids.slice(next, next + vehicle.capacity);
                          next += vehicle.capacity;
                          return { ...vehicle, travellerIds };
                        })
                        .filter((vehicle) => vehicle.travellerIds.length > 0);
                      setP({ ...p, vehicles });
                      const removed = (p.vehicles?.length ?? 0) - (vehicles?.length ?? 0);
                      setVehicleResult(
                        `Draft assignments updated. ${removed} unused vehicle${removed === 1 ? '' : 's'} removed.`,
                      );
                    }}
                  >
                    Redistribute roster and remove unused vehicles
                  </button>
                  <span className="muted">
                    {vehicleSeats} seats for {p.travellers.length} travellers. Replaces draft
                    assignments in roster order and removes vehicles left empty. Review before
                    submission.
                  </span>
                  <span role="status">{vehicleResult}</span>
                </div>
              )}
              <div className="traveller-summary" role="list">
                {p.travellers
                  .slice(firstAssignment, firstAssignment + assignmentPageSize)
                  .map((traveller, offset) => {
                    const index = firstAssignment + offset;
                    return (
                      <div key={traveller.membershipId ?? index} role="listitem">
                        <span>
                          {traveller.name} · document ending {traveller.documentNumber.slice(-3)}
                        </span>
                        <Field label={`Vehicle for traveller ${index + 1}`}>
                          <select
                            required
                            value={
                              p.vehicles?.findIndex((vehicle) =>
                                vehicle.travellerIds.includes(traveller.membershipId ?? ''),
                              ) ?? -1
                            }
                            onChange={(e) => {
                              const id = traveller.membershipId;
                              if (!id) return;
                              const selected = Number(e.target.value);
                              setP({
                                ...p,
                                vehicles: p.vehicles?.map((vehicle, i) => ({
                                  ...vehicle,
                                  travellerIds: [
                                    ...vehicle.travellerIds.filter((member) => member !== id),
                                    ...(i === selected ? [id] : []),
                                  ],
                                })),
                              });
                            }}
                          >
                            <option value={-1}>Select vehicle</option>
                            {p.vehicles?.map((_, i) => (
                              <option key={i} value={i}>
                                Vehicle {i + 1}
                              </option>
                            ))}
                          </select>
                        </Field>
                      </div>
                    );
                  })}
              </div>
              {assignmentPager}
            </>
          )}
          <div className="section-title">
            <div>
              <h3>Daily travel plan</h3>
              <p className="muted">Route, meals, stay and shopping for every travel day.</p>
            </div>
            <button type="button" className="button secondary" onClick={generateDays}>
              <CalendarDays size={16} /> Generate days
            </button>
          </div>
          {p.itinerary.map((day, i) => (
            <fieldset className="itinerary-day" key={day.date}>
              <legend>{date(day.date)}</legend>
              <div className="form-grid">
                {(['route', 'meals', 'stay', 'shopping'] as const).map((key) => (
                  <Field
                    key={key}
                    label={key === 'stay' ? 'Accommodation' : key[0].toUpperCase() + key.slice(1)}
                  >
                    <input
                      required
                      maxLength={300}
                      value={day[key]}
                      onChange={(e) =>
                        setP({
                          ...p,
                          itinerary: p.itinerary.map((row, n) =>
                            n === i
                              ? {
                                  ...row,
                                  [key]: e.target.value,
                                  ...(key === 'stay' ? { stayPlace: undefined } : {}),
                                }
                              : row,
                          ),
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
              <PlacePicker
                key={`${day.date}:${day.stay}`}
                title="Accommodation location"
                catalog={catalog}
                error={referenceError}
                value={day.stayPlace}
                onChange={(place) =>
                  setP({
                    ...p,
                    itinerary: p.itinerary.map((row, n) =>
                      n === i
                        ? {
                            ...row,
                            stayPlace: place,
                          }
                        : row,
                    ),
                  })
                }
              />
            </fieldset>
          ))}
          <button
            className="button primary"
            disabled={busy || p.itinerary.length !== travelDays(p.startDate, p.endDate)}
          >
            Review TeleTour version <ArrowUpRight size={16} />
          </button>
        </form>
      )}
      {editable && reviewing && (
        <div role="region" aria-labelledby="tour-review-title">
          <h3 id="tour-review-title" ref={reviewHeading} tabIndex={-1}>
            Review TeleTour version {(tour?.version ?? 0) + 1}
          </h3>
          <p className="muted">
            Confirm the shared trip, roster and declared evidence. Submission freezes this version
            for separate Tourism and Public Security demonstration review.
          </p>
          <dl className="summary-grid">
            <div>
              <dt>Trip and dates</dt>
              <dd>
                {destinationLabel(p.destination)} · {date(p.startDate)} – {date(p.endDate)}
                {p.destinationPlace && (
                  <small>
                    {' '}
                    · {p.destinationPlace.province.en} / {p.destinationPlace.district.en}
                    {p.destinationPlace.village ? ` / ${p.destinationPlace.village.en}` : ''}
                  </small>
                )}
              </dd>
            </div>
            <div>
              <dt>Border of Access · planned entry and exit</dt>
              <dd>
                {p.entryPoint} → {p.exitPoint}
                {(p.entryBorder || p.exitBorder) && (
                  <small>
                    {' '}
                    · reference IDs {p.entryBorder?.id ?? 'manual'} → {p.exitBorder?.id ?? 'manual'}
                    ; catalog only
                  </small>
                )}
              </dd>
            </div>
          </dl>
          <h4>Traveller roster · {p.travellers.length}</h4>
          {p.vehicles && (
            <p className="muted">
              {assignedCount} of {p.travellers.length} travellers assigned across{' '}
              {p.vehicles.length} vehicles.
            </p>
          )}
          <div className="traveller-summary" role="list">
            {p.travellers
              .slice(firstAssignment, firstAssignment + assignmentPageSize)
              .map((traveller, offset) => {
                const index = firstAssignment + offset;
                return (
                  <div key={traveller.membershipId ?? index} role="listitem">
                    <span className="mini-avatar">{index + 1}</span>
                    <strong>{traveller.name}</strong>
                    <span>
                      {traveller.nationality} · document ending {traveller.documentNumber.slice(-3)}
                      {' · '}Vehicle{' '}
                      {(p.vehicles?.findIndex((vehicle) =>
                        vehicle.travellerIds.includes(traveller.membershipId ?? ''),
                      ) ?? -1) + 1 || 'unassigned'}
                    </span>
                  </div>
                );
              })}
          </div>
          {assignmentPager}
          <h4>Licence declarations · unverified</h4>
          <dl className="summary-grid">
            {(['companyLicence', 'guideLicence'] as const).map((key) => (
              <div key={key}>
                <dt>{key === 'companyLicence' ? 'Company' : 'Guide'}</dt>
                <dd>
                  {p[key]?.number} · valid until {p[key]?.expiresOn}
                </dd>
              </div>
            ))}
            {p.vehicles?.map((vehicle, index) => (
              <div key={index}>
                <dt>Vehicle {index + 1}</dt>
                <dd>
                  {vehicle.number} · valid until {vehicle.expiresOn} · {vehicle.capacity} seats ·{' '}
                  {vehicle.travellerIds.length} assigned
                </dd>
              </div>
            ))}
            {p.vehicleLicence && (
              <div>
                <dt>Legacy vehicle</dt>
                <dd>
                  {p.vehicleLicence.number} · valid until {p.vehicleLicence.expiresOn} ·{' '}
                  {p.vehicleLicence.capacity} seats
                </dd>
              </div>
            )}
          </dl>
          <h4>Daily travel plan</h4>
          <div role="list">
            {p.itinerary.map((day) => (
              <div className="itinerary-day" key={day.date} role="listitem">
                <strong>{date(day.date)}</strong>
                <p>Route: {day.route}</p>
                <p>Meals: {day.meals}</p>
                <p>Accommodation: {day.stay}</p>
                {day.stayPlace && (
                  <p>
                    Location: {day.stayPlace.province.en} / {day.stayPlace.district.en} /{' '}
                    {day.stayPlace.village.en} · reference {day.stayPlace.village.id}
                  </p>
                )}
                <p>Shopping: {day.shopping}</p>
              </div>
            ))}
          </div>
          <div className="notice" role="note">
            This is a local demonstration submission. Licence declarations and reviewer decisions
            are not government verification or a permit.
          </div>
          <div className="form-actions">
            <button className="button secondary" type="button" onClick={() => setReviewing(false)}>
              Edit details
            </button>
            <button
              className="button primary"
              type="button"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  api(`/cases/${detail.id}/teletour`, me, 'POST', {
                    expectedVersion: tour?.version ?? 0,
                    idempotencyKey: crypto.randomUUID(),
                    attested: true,
                    payload: p,
                  }),
                )
              }
            >
              Confirm and submit version <ArrowUpRight size={16} />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
