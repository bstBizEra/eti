import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { eligibleProducts, bandFor, travelDays, insurers, products } from '../shared/products';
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
import { api, ApiError, label, money, date, emptyTraveller, type ActionProps } from './lib';
import { Field, Badge, PageHeading } from './components';
import { BorderPicker, PlacePicker, TravelPlacesPicker, useLaoReferences } from './references';

async function downloadSamplePdf(path: string, filename: string, tenantId: string) {
  const response = await fetch(`/api/v1${path}`, {
    credentials: 'same-origin',
    headers: { 'X-Tenant-ID': tenantId },
  });
  if (!response.ok) throw new Error('The sample PDF could not be downloaded.');
  const url = URL.createObjectURL(
    new Blob([await response.arrayBuffer()], { type: 'application/pdf' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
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
  const [travelPlaces, setTravelPlaces] = useState<NonNullable<Application['travelPlaces']>>([]);
  const [entryPoint, setEntryPoint] = useState('');
  const [entryBorder, setEntryBorder] = useState<Application['entryBorder']>();
  const { catalog, error: referenceError } = useLaoReferences();
  const days = travelDays(startDate, endDate);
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
      <form
        className="panel new-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void act(async () => {
            const c = await api<CaseDetail>('/cases', me, 'POST', {
              kind: me.role === 'customer' ? 'individual' : 'group',
              destination: f.get('destination'),
              ...(destinationPlace ? { destinationPlace } : {}),
              ...(travelPlaces.length ? { travelPlaces } : {}),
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
        <Field label="Destination">
          <input
            name="destination"
            placeholder="e.g. Luang Prabang, Laos"
            value={destination}
            onChange={(e) => {
              setDestination(e.target.value);
              setDestinationPlace(undefined);
            }}
            required
            minLength={2}
            maxLength={160}
          />
        </Field>
        <PlacePicker
          key={destination}
          title="Destination"
          catalog={catalog}
          error={referenceError}
          value={destinationPlace}
          onChange={(place) => {
            setDestinationPlace(place);
            if (place) setDestination(`${place.village.en}, ${place.province.en}`);
          }}
        />
        <TravelPlacesPicker
          catalog={catalog}
          error={referenceError}
          value={travelPlaces}
          onChange={setTravelPlaces}
        />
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
        {referenceError && (
          <p className="muted" role="status">
            Place{next === 'insurance' ? ' and border' : ''} references are unavailable. Enter
            details manually.
          </p>
        )}
        <div className="form-grid">
          <Field
            label={
              next === 'tour' ? 'Planned entry date' : 'Planned entry date / requested cover start'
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
              next === 'tour' ? 'Planned exit date' : 'Planned exit date / requested cover end'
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
        <div className="notice" role="status">
          <strong>
            {days ? `${days} travel day${days === 1 ? '' : 's'}` : 'Check travel dates'}
          </strong>
          <span>
            {next === 'tour'
              ? 'Use these dates for the shared trip. TeleTour plan and evidence follow.'
              : `${
                  days
                    ? eligibleProducts(startDate, endDate)
                        .map(
                          (p) =>
                            `${p.name} ${money(bandFor(p.id, startDate, endDate)!.amountMinor, p.currency)} per person`,
                        )
                        .join(' · ') || 'No proposed package for this duration.'
                    : 'The end date must be on or after the start date.'
                } Proposed demonstration rates only.`}
          </span>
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
      </form>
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
    [insuredPage, setInsuredPage] = useState(0),
    [paymentMethod, setPaymentMethod] = useState<
      'lao_qr' | 'visa' | 'mastercard' | 'alipay' | 'wechat' | 'lapnet'
    >('lao_qr'),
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
  const steps = ['Cover & travellers', 'Review & payment', 'Status & documents'];
  const activeStep =
    d.status === 'DRAFT' || (d.status === 'READY_FOR_QUOTE' && !q)
      ? 0
      : payment?.status === 'SIMULATED_SUCCEEDED' || d.bind
        ? 2
        : 1;
  return (
    <>
      <a href="#applications" className="back-link">
        <ArrowLeft size={17} />
        All applications
      </a>
      <PageHeading
        eyebrow={`${d.reference} · VERSION ${d.version}`}
        title={d.destination}
        subtitle={`${date(d.startDate)} – ${date(d.endDate)} · ${d.kind === 'group' ? 'Group tour' : 'Individual trip'}`}
        action={
          <span className="sample-status">
            <Badge value={d.status} />
            {d.samplePolicy && <span className="sample-stamp">SAMPLE · NO COVERAGE</span>}
          </span>
        }
      />
      <div className="progress-track" role="region" aria-label="Application progress" tabIndex={0}>
        {steps.map((s, i) => (
          <div
            key={s}
            className={i < activeStep || d.status === 'DEMO_COMPLETE' ? 'done' : ''}
            aria-current={i === activeStep ? 'step' : undefined}
          >
            <span>
              {i < activeStep || d.status === 'DEMO_COMPLETE' ? <Check size={13} /> : i + 1}
            </span>
            {s}
          </div>
        ))}
      </div>
      <div className="detail-layout">
        <section>
          {d.status === 'DRAFT' ? (
            d.tour && !['RETURNED', 'REJECTED'].includes(d.tour.status) ? (
              <div className="panel frozen-summary">
                <h2>Shared trip and roster frozen</h2>
                <p>
                  TeleTour version {d.tour.version} uses these {d.travellerCount} travellers. You
                  can submit insurance from this trip while review continues. Shared details need a
                  versioned amendment before they can change.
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
              />
            )
          ) : (
            <>
              <div className="panel frozen-summary">
                <div className="section-title">
                  <h2>
                    <LockKeyhole size={19} />
                    Submitted version
                  </h2>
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
                  {d.payload.travellers
                    .slice(insuredPage * 20, insuredPage * 20 + 20)
                    .map((t, offset) => {
                      const i = insuredPage * 20 + offset;
                      return (
                        <div key={i}>
                          <span className="mini-avatar">{t.name[0]}</span>
                          <strong>{t.name}</strong>
                          <small>Insured No. {i + 1}</small>
                          <span>
                            {t.nationality} · ••••{t.documentNumber.slice(-3)}
                          </span>
                        </div>
                      );
                    })}
                </div>
                {d.payload.travellers.length > 20 && (
                  <nav className="page-controls" aria-label="Insured list pages">
                    <span>
                      Travellers {insuredPage * 20 + 1}–
                      {Math.min((insuredPage + 1) * 20, d.payload.travellers.length)} of{' '}
                      {d.payload.travellers.length}
                    </span>
                    <select
                      aria-label="Insured list page"
                      value={insuredPage}
                      onChange={(event) => setInsuredPage(Number(event.target.value))}
                    >
                      {Array.from(
                        { length: Math.ceil(d.payload.travellers.length / 20) },
                        (_, index) => (
                          <option key={index} value={index}>
                            Page {index + 1}
                          </option>
                        ),
                      )}
                    </select>
                  </nav>
                )}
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
              {d.kind === 'group' &&
                ['TOURISM_REVIEW', 'SECURITY_REVIEW', 'CORRECTION_REQUIRED', 'REJECTED'].includes(
                  d.status,
                ) && (
                  <div className="panel">
                    <h2>Earlier group review</h2>
                    <p className="muted">
                      This version was submitted under the earlier review-first demonstration flow.
                      Its assigned decisions must finish or the unpaid version must be revised
                      before quoting.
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
                  <div className="panel">
                    <h2>Section 01 · Choose proposed cover</h2>
                    <CoverChoice
                      startDate={d.startDate}
                      endDate={d.endDate}
                      travellerCount={d.travellerCount}
                      insurerId={insurerId}
                      onInsurerChange={setInsurerId}
                      productId={productId}
                      onProductChange={setProductId}
                    >
                      <p>
                        Planned entry:{' '}
                        {shownEntry?.entryBorder?.en ?? shownEntry?.entryPoint ?? 'Not recorded'}
                      </p>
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
                <div className="panel purchase-panel">
                  <span className="eyebrow">STEP 02 · REVIEW TOTAL & PAYMENT</span>
                  <h2>{q.productName}</h2>
                  <p className="muted">
                    {insurers.find((i) => i.id === q.insurerId)?.name ??
                      'Legacy demonstration brand'}
                  </p>
                  <div className="quote-total">
                    <span>Total illustrative premium</span>
                    <strong>{money(q.amountMinor, q.currency)}</strong>
                  </div>
                  <p className="muted">
                    {d.travellerCount} traveller(s) ·{' '}
                    {money(q.amountMinor / d.travellerCount, q.currency)} per person · requested
                    dates {date(d.startDate)} – {date(d.endDate)}.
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
                        {(
                          [
                            ['lao_qr', 'Lao QR', 'No payable QR is generated.'],
                            ['visa', 'Visa', 'No card details are collected.'],
                            ['mastercard', 'Mastercard', 'No card details are collected.'],
                            ['alipay', 'Alipay', 'No wallet is contacted.'],
                            ['wechat', 'WeChat Pay', 'No wallet is contacted.'],
                            ['lapnet', 'Lao LAPNet', 'No network payment is requested.'],
                          ] as const
                        ).map(([value, label, note]) => (
                          <label key={value}>
                            <input
                              type="radio"
                              name="paymentMethod"
                              value={value}
                              checked={paymentMethod === value}
                              onChange={() => setPaymentMethod(value)}
                            />
                            <span>
                              <strong>{label}</strong>
                              <small>{note}</small>
                            </span>
                          </label>
                        ))}
                      </fieldset>
                      <p className="muted">
                        This simulation never moves money or contacts a bank or wallet.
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
                        {
                          {
                            lao_qr: 'Lao QR',
                            visa: 'Visa',
                            mastercard: 'Mastercard',
                            alipay: 'Alipay',
                            wechat: 'WeChat Pay',
                            lapnet: 'Lao LAPNet',
                            card: 'Legacy card demonstration',
                            legacy_demo: 'Legacy demonstration',
                          }[payment.method]
                        }
                      </p>
                      {payment.status === 'PENDING' ? (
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
                      ) : payment.status === 'SIMULATED_SUCCEEDED' && !d.bind && d.demoBindReady ? (
                        <div className="simulation-controls">
                          <Field label="Demonstration insurer outcome">
                            <select
                              value={bindOutcome}
                              onChange={(e) => setBindOutcome(e.target.value)}
                            >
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
                      ) : null}
                    </>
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
                  {d.kind === 'group' && d.provisional && !d.bind && (
                    <div className="notice" role="status">
                      <strong>Step 03 · Payment simulated · insurance issuance pending</strong>
                      <span>
                        eTI provisional confirmation. Case reference {d.reference}. No insurer
                        policy number or ePolicy is available yet; this is not coverage.{' '}
                        {d.insurerTask
                          ? 'Insurer pre-review is queued in the local portal. External email is not connected.'
                          : 'Insurer pre-review is not assigned yet.'}{' '}
                        {d.tour && ['RETURNED', 'REJECTED'].includes(d.tour.status)
                          ? 'TeleTour needs correction or has been rejected. Insurance issuance is blocked; payment cancellation or refund needs a separate assessment.'
                          : 'You can continue TeleTour while review is pending.'}
                      </span>
                    </div>
                  )}
                  {d.kind === 'individual' &&
                    payment?.status === 'SIMULATED_SUCCEEDED' &&
                    !d.bind && (
                      <div className="notice" role="status">
                        <strong>Step 03 · Payment simulated · insurance issuance pending</strong>
                        <span>
                          No insurer policy number or ePolicy is available. This demonstration does
                          not establish coverage.
                        </span>
                      </div>
                    )}
                  {d.status === 'DEMO_COMPLETE' && (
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
                  )}
                  {d.bind?.status === 'SIMULATED_CONFIRMED' &&
                    (d.kind === 'individual' || d.tour?.sample) && (
                      <section className="notice" aria-label="Sample insurance document">
                        <strong>Step 04 · Local sample only</strong>
                        {d.samplePolicy ? (
                          <>
                            <p>
                              <strong className="sample-stamp">SAMPLE · NO COVERAGE</strong> Sample
                              number {d.samplePolicy.number} · created{' '}
                              {new Date(d.samplePolicy.createdAt).toLocaleString()}
                            </p>
                            <p>
                              This PDF and QR show a synthetic status. They provide no coverage,
                              payment receipt or government authorization.
                            </p>
                            <button
                              className="button secondary"
                              disabled={busy}
                              onClick={() =>
                                void act(() =>
                                  downloadSamplePdf(
                                    `/cases/${d.id}/sample-policy.pdf`,
                                    'etravel-sample-no-coverage.pdf',
                                    me.tenantId,
                                  ),
                                )
                              }
                            >
                              <Download size={17} /> Download NO COVERAGE sample PDF
                            </button>
                            <TravellerQR
                              token={d.samplePolicy.token}
                              name="SAMPLE · NO COVERAGE verification"
                            />
                          </>
                        ) : (
                          <>
                            <p>
                              The simulated payment and insurer bind have completed. You can create
                              one nonofficial sample document for this version.
                            </p>
                            <button
                              className="button secondary"
                              disabled={busy}
                              onClick={() =>
                                void act(() => api(`/cases/${d.id}/sample-policy`, me, 'POST'))
                              }
                            >
                              Create sample policy
                            </button>
                          </>
                        )}
                      </section>
                    )}
                </div>
              )}
            </>
          )}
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
          {d.status === 'DRAFT' ? (
            <div className="panel">
              <span className="eyebrow">BEFORE YOU SUBMIT</span>
              <h2>Application checks</h2>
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
                    I have checked the traveller details and attest to this synthetic submission.
                  </label>
                  <button
                    className="button primary full"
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
          ) : (
            <div className="panel status-note">
              <ShieldCheck />
              <h3>Clear status. Every step.</h3>
              <p>Insurance, payment, insurer response and TeleTour review have separate status.</p>
              <p>Only your insurer can confirm a real policy.</p>
            </div>
          )}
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
                  <strong>
                    {a.action === 'sample.policy.issued.demo'
                      ? 'Sample PDF created · NO COVERAGE'
                      : a.action === 'teletour.sample.issued.demo'
                        ? 'Joint Telex sample created · NO PERMIT'
                        : a.action.replaceAll('.', ' ').replaceAll('demo', 'demonstration')}
                  </strong>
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
        subtitle={`${d.destination} · ${date(d.startDate)} – ${date(d.endDate)}`}
        action={
          <span className="sample-status">
            <Badge value={d.tour?.status ?? 'NOT_SUBMITTED'} />
            {d.tour?.sample && <span className="sample-stamp">SAMPLE · NO PERMIT</span>}
          </span>
        }
      />
      <div className="panel">
        <h2>Shared trip and traveller roster</h2>
        <p>
          {d.destination} · {date(d.startDate)} – {date(d.endDate)} · {d.travellerCount} traveller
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
      {d.tour && (
        <section className="panel" aria-label="Joint TeleTour sample status">
          <h2>Joint Telex sample</h2>
          <p className="muted">
            This local exercise records two independent officer endorsements. It cannot authorize
            entry or replace a ministry document.
          </p>
          {(['tourism', 'security'] as const).map((stage) => {
            const decision = d.tour!.decisions.find((item) => item.stage === stage);
            const endorsement = d.tour!.endorsements.find((item) => item.stage === stage);
            return (
              <p key={stage}>
                {stage === 'tourism' ? 'MoCT' : 'MoPS'}:{' '}
                {decision ? label(decision.outcome) : 'Waiting for review'} ·{' '}
                {endorsement
                  ? `Locally endorsed ${new Date(endorsement.createdAt).toLocaleString()}`
                  : 'No local endorsement'}
              </p>
            );
          })}
          {d.tour.sample ? (
            <div className="notice" role="status">
              <strong>
                <span className="sample-stamp">SAMPLE · NO PERMIT</span> Sample Telex number{' '}
                {d.tour.sample.number}
              </strong>
              <span>
                DEMO_FREE · 0 LAK · created {new Date(d.tour.sample.createdAt).toLocaleString()} ·
                no permit or official fee approval.
              </span>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  void act(() =>
                    downloadSamplePdf(
                      `/cases/${d.id}/sample-teletour.pdf`,
                      'etravel-sample-telex-no-permit.pdf',
                      me.tenantId,
                    ),
                  )
                }
              >
                <Download size={17} /> Download NO PERMIT Telex sample PDF
              </button>
            </div>
          ) : d.tour.status === 'DEMO_APPROVED' && d.tour.endorsements.length === 2 ? (
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => void act(() => api(`/cases/${d.id}/sample-teletour`, me, 'POST'))}
            >
              Recover joint Telex sample
            </button>
          ) : (
            <p role="status">
              Next: wait for both local officer decisions and endorsements for this version.
              Insurance purchase is optional.
            </p>
          )}
        </section>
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
        <h3>{selectedProduct?.name ?? 'Package'} · proposed coverage details</h3>
        {band ? (
          <>
            <p>{selectedProduct!.description}</p>
            <ul>
              {selectedProduct!.features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
            <p>
              <strong>Terms and exclusions:</strong> {selectedProduct!.exclusions}
            </p>
            <p className="fineprint">
              Proposal version {selectedProduct!.termsVersion}. Requested dates are not confirmed
              cover dates.
            </p>
          </>
        ) : (
          <p>No proposed demonstration package covers the selected dates.</p>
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
}: ActionProps & {
  detail: CaseDetail;
  workflow?: 'insurance' | 'tour';
  insurerId: string;
  onInsurerChange: (id: string) => void;
  productId: string;
  onProductChange: (id: string) => void;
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
    if (file.size > 2_000_000 || !/\.(csv|xlsx)$/i.test(file.name)) {
      setPreview({
        rows: [],
        errors: [{ path: 'file', message: 'Choose CSV or XLSX smaller than 2 MB.' }],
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
          const timeout = setTimeout(() => reject(new Error('XLSX processing timed out.')), 30000);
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
        if (new Blob([csv]).size > 2_000_000) throw new Error('Converted manifest exceeds 2 MB.');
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
      <Field label="Destination">
        <input
          required
          minLength={2}
          maxLength={160}
          value={p.destination}
          onChange={(e) => setP({ ...p, destination: e.target.value, destinationPlace: undefined })}
        />
      </Field>
      <PlacePicker
        key={`${detail.version}:${p.destination}`}
        title="Destination"
        catalog={catalog}
        error={referenceError}
        value={p.destinationPlace}
        onChange={(place) =>
          setP({
            ...p,
            destinationPlace: place,
            destination: place ? `${place.village.en}, ${place.province.en}` : p.destination,
          })
        }
      />
      <TravelPlacesPicker
        catalog={catalog}
        error={referenceError}
        value={p.travelPlaces ?? []}
        onChange={(travelPlaces) => setP({ ...p, travelPlaces })}
      />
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
  return (
    <form
      className="draft-editor"
      onSubmit={(e: FormEvent) => {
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
      }}
    >
      <div className="panel">
        <h2>Section 01 · Shared trip</h2>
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
            {tripInputs}
          </CoverChoice>
        ) : (
          tripInputs
        )}
      </div>
      <div className="panel">
        <div className="section-title">
          <div>
            <h2>Section 02 · Traveller details</h2>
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
        {p.travellers.slice(firstTraveller, firstTraveller + travellerPageSize).map((t, offset) => {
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
                        Math.max(0, Math.ceil((p.travellers.length - 1) / travellerPageSize) - 1),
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
                <Field label="Gender (optional)">
                  <select
                    value={t.gender ?? ''}
                    onChange={(e) => {
                      setImportBatchId(null);
                      setImportSelection(null);
                      setP({
                        ...p,
                        travellers: p.travellers.map((row, index) =>
                          index === i
                            ? {
                                ...row,
                                gender: (e.target.value || undefined) as Traveller['gender'],
                              }
                            : row,
                        ),
                      });
                    }}
                  >
                    <option value="">Prefer not to state</option>
                    <option value="F">Female</option>
                    <option value="M">Male</option>
                    <option value="X">Other</option>
                  </select>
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
                      invalidTraveller?.index === i && invalidTraveller.field === 'documentNumber'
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
        <button
          type="button"
          className="button secondary"
          disabled={p.travellers.length >= 10000}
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
                Preview up to 10,000 rows before replacing your draft manifest. Nothing is saved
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
                          .slice(validPage * travellerPageSize, (validPage + 1) * travellerPageSize)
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
                              disabled={(validPage + 1) * travellerPageSize >= preview.rows.length}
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
                {p.destination} · {date(p.startDate)} – {date(p.endDate)}
                {p.destinationPlace && (
                  <small>
                    {' '}
                    · {p.destinationPlace.province.en} / {p.destinationPlace.district.en} /{' '}
                    {p.destinationPlace.village.en}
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
