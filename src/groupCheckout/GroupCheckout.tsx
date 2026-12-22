import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Check,
  CreditCard,
  Printer,
  QrCode,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import type { Application, CaseDetail, DestinationPlace, Traveller } from '../../shared/contracts';
import {
  groupPrice,
  groupReceipt,
  type GroupCertificate,
  type GroupReceipt,
} from '../../shared/groupCheckout';
import { bandFor, defaultProductId } from '../../shared/products';
import { replacementMoney } from '../../shared/replacement';
import { productText, useCatalog, useDefaultTripDays } from '../catalog';
import { insurerName, insurerNames, useInsurers } from '../insurers';
import { api, date, emptyTraveller, money, type ActionProps, type Me, dateTime } from '../lib';
import { Field, PageHeading, QrReference } from '../components';
import { PlacePicker, useLaoReferences } from '../references';
import { CoverChoice } from '../applications/CoverChoice';
import { MobilePayment } from '../applications/MobilePayment';
import { destinationText } from '../applications/shared';
import { t } from '../i18n';
import {
  addDays,
  endAfterStartMove,
  lastTripEnd,
  tripEnd,
  vientianeToday,
} from '../../shared/tripDates';
import { Stepper, showToast, stepAnnouncement, useAnnounce } from '../ui/a11y';
// The LaoQR payment panel shares the traveller app's styles.
import '../traveller/traveller.css';
import './group-checkout.css';
import { RosterEditor } from '../roster/RosterEditor';
import { rowIssue } from '../../shared/roster';
import { FxHint, Money } from '../ui/Money';

/**
 * Group tour insurance checkout (ADR-056), behind `group.checkout`. A tour operator buys
 * proposed cover for a whole tour group on one page: trip, roster, cover and price, then a
 * mock payment (approved, or declined on request) and one demonstration certificate per traveller.
 * With the EASYPOS test gateway (ADR-110) LaoQR shows the gateway's code and waits for its notice.
 * Nothing here is real cover: insurer confirmation still waits for the TeleTour approval.
 */
type Trip = {
  startDate: string;
  endDate: string;
  destination: string;
  destinationPlace?: DestinationPlace;
};
const STEPS = ['Trip', 'Travellers', 'Cover & price', 'Review & pay', 'Certificates'] as const;
type Step = 0 | 1 | 2 | 3 | 4;

/** What an unconfirmed group still waits for. */
const groupWaits = {
  teletour: 'Insurer confirmation waits for the TeleTour approval of this group',
  insurer: 'TeleTour approved. Waiting for the insurer’s answer',
  record: 'The insurer has answered. Record the answer in Insurance application, step 4',
} as const;

export function GroupCheckout({ me, busy, act, caseId }: ActionProps & { caseId?: string }) {
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [loadError, setLoadError] = useState('');
  const tomorrow = addDays(vientianeToday(), 1);
  // One default trip length from Settings (M7), the same as individual trips.
  const tripDays = useDefaultTripDays();
  const [trip, setTrip] = useState<Trip>({
    startDate: tomorrow,
    endDate: tripEnd(tomorrow, tripDays),
    destination: '',
  });
  const tripEdited = useRef(false);
  useEffect(() => {
    if (caseId || tripEdited.current) return;
    setTrip((t) => ({ ...t, endDate: tripEnd(t.startDate, tripDays) }));
  }, [caseId, tripDays]);
  const [roster, setRoster] = useState<Traveller[]>([emptyTraveller()]);
  const [insurerId, setInsurerId] = useState('');
  const insurers = useInsurers();
  const products = useCatalog();
  // The package Settings suggests (ADR-085) until the agency picks another.
  const [picked, setProductId] = useState('');
  const productId = products.some((p) => p.id === picked) ? picked : defaultProductId(products);
  const [method, setMethod] = useState<'lao_qr' | 'card'>('lao_qr');
  const [attested, setAttested] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [step, setStep] = useState<Step>(0);
  const stepNames = STEPS.map((name) => t(name));
  useAnnounce(stepAnnouncement(stepNames, step), step);
  const [payKey] = useState(() => crypto.randomUUID());

  // Resume a saved group: its trip and roster come from the draft; a paid one opens its certificates.
  useEffect(() => {
    if (!caseId) return;
    let active = true;
    api<CaseDetail>(`/cases/${caseId}`, me)
      // Paid while this page was closed: the certificates are still to be prepared.
      .then((d) => withCertificates(d, me).catch(() => d))
      .then((d) => {
        if (!active) return;
        setDetail(d);
        setTrip({
          startDate: d.payload.startDate,
          endDate: d.payload.endDate,
          destination: d.payload.destination,
          destinationPlace: d.payload.destinationPlace,
        });
        setRoster(d.payload.travellers.length ? d.payload.travellers : [emptyTraveller()]);
        const waiting = gatewayPayment(d);
        const quote = d.quotes.find((q) => q.id === waiting?.quoteId);
        if (quote) {
          setProductId(quote.productId);
          setInsurerId(quote.insurerId);
        }
        setStep(groupReceipt(d) ? 4 : quote ? 3 : d.payload.travellers.length ? 2 : 1);
      })
      .catch((e: Error) => active && setLoadError(e.message));
    return () => {
      active = false;
    };
  }, [caseId, me]);

  const receipt = detail ? groupReceipt(detail, insurerNames(insurers)) : null;
  const price = groupPrice(productId, trip.startDate, trip.endDate, roster.length, products);
  // A paid group whose roster changed: its earlier premium counts as credit (ADR-103).
  const credit =
    detail?.credit && price && detail.credit.currency === price.currency
      ? replacementMoney(price.totalMinor, detail.credit.heldMinor)
      : null;
  const rosterValid = roster.length > 0 && roster.every(complete);
  const canPay = me.role === 'submitter';

  if (loadError)
    return (
      <div className="panel" role="alert">
        {loadError}
      </div>
    );
  if (caseId && !detail)
    return (
      <div className="panel loading" role="status">
        {t('Loading group…')}
      </div>
    );
  if (detail && detail.kind !== 'group')
    return (
      <div className="panel" role="alert">
        {t('This application is not a group trip.')}
      </div>
    );
  const editable = !detail || detail.status === 'DRAFT';

  /** Creates the group draft or saves the roster on it, then moves to the cover step. */
  const saveRoster = () =>
    act(async () => {
      const payload: Application = {
        ...(detail?.payload ?? { kind: 'group', itinerary: [] }),
        kind: 'group',
        startDate: trip.startDate,
        endDate: trip.endDate,
        destination: trip.destination,
        ...(trip.destinationPlace ? { destinationPlace: trip.destinationPlace } : {}),
        travellers: roster,
        itinerary: detail?.payload.itinerary ?? [],
      };
      const saved = detail
        ? await api<CaseDetail>(`/cases/${detail.id}`, me, 'PUT', {
            expectedVersion: detail.version,
            payload,
          })
        : await api<CaseDetail>('/cases', me, 'POST', payload);
      setDetail(saved);
      setRoster(saved.payload.travellers);
      setStep(2);
      showToast(t('Travellers saved.'));
      if (!detail) history.replaceState(null, '', '#group-insurance/' + saved.id);
    }, false);

  /** Reads the case again; a paid one gets its certificates and moves to the last step. */
  const reload = async () => {
    const d = await withCertificates(await api<CaseDetail>(`/cases/${detail!.id}`, me), me);
    setDetail(d);
    if (groupReceipt(d)) setStep(4);
  };
  const pay = (outcome: 'approve' | 'decline' = 'approve') =>
    act(async () => {
      const paid = await api<CaseDetail>(`/group-checkout/cases/${detail!.id}/pay`, me, 'POST', {
        expectedVersion: detail!.version,
        productId,
        insurerId,
        method,
        attested: true,
        termsAccepted: true,
        idempotencyKey: payKey,
        ...(outcome === 'decline' ? { outcome } : {}),
      }).catch(async (error) => {
        // The gateway may have failed after the payment was opened: show where it stands.
        if (me.laoQrGateway) await reload().catch(() => undefined);
        throw error;
      });
      setDetail(paid);
      // A declined mock payment keeps the operator on this step to retry (audit G6).
      if (paid.payments.some((p) => p.status === 'SIMULATED_SUCCEEDED')) setStep(4);
    });
  // The open payment's newest attempt was declined: show it and offer a retry.
  const declined = Boolean(
    detail?.payments.some((p) => p.status === 'PENDING' && p.attempts[0]?.status === 'FAILED'),
  );

  // LaoQR through the test gateway: the payer scans, so the page waits instead of paying.
  const scan = me.laoQrGateway === true && method === 'lao_qr' && !(credit && !credit.chargeMinor);
  const waiting = detail && canPay ? gatewayPayment(detail) : undefined;
  const waitingQuote = detail?.quotes.find((q) => q.id === waiting?.quoteId);

  const tripSummary = `${trip.destination || t('Destination not set')} · ${date(trip.startDate)} – ${date(trip.endDate)}`;
  return (
    <div className="group-checkout">
      <a href="#applications" className="back-link">
        <ArrowLeft size={17} />
        {t('All applications')}
      </a>
      <PageHeading
        eyebrow={t('GROUP TOUR INSURANCE')}
        title={t('Insure your tour group')}
        subtitle={t(
          'One page for the whole group: trip, travellers, cover and payment. The payment is a mock; no money moves and no real cover is created.',
        )}
      />
      <Stepper
        className="gc-steps"
        numClassName="gc-step-num"
        label={t('Checkout steps')}
        steps={stepNames}
        current={step}
      />

      {step === 0 && (
        <TripStep
          trip={trip}
          editable={editable}
          onChange={(next) => {
            tripEdited.current = true;
            setTrip(next);
          }}
          onNext={() => setStep(1)}
        />
      )}

      {step === 1 && (
        <section className="panel gc-panel" aria-labelledby="gc-roster-title">
          <Heading id="gc-roster-title" icon={<UsersRound />} title={t('Who is travelling?')}>
            {tripSummary}
          </Heading>
          <RosterEditor
            rows={roster}
            onChange={setRoster}
            caption={t('Group roster')}
            disabled={!editable}
            requireGender
            minRows={1}
          />
          <p className="fineprint">
            {t(
              'Use synthetic test data only. Real passport numbers must not be entered in this demonstration.',
            )}
          </p>
          <div className="form-actions gc-actions">
            <button type="button" className="button secondary" onClick={() => setStep(0)}>
              {t('Back')}
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy || !rosterValid}
              onClick={() => (editable ? void saveRoster() : setStep(2))}
            >
              {editable ? t('Save roster and continue') : t('Continue')}
            </button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="panel gc-panel" aria-labelledby="gc-cover-title">
          <Heading
            id="gc-cover-title"
            icon={<ShieldCheck />}
            title={t('Choose cover for the group')}
          >
            {tripSummary} · {roster.length} {t(roster.length === 1 ? 'traveller' : 'travellers')}
          </Heading>
          <CoverChoice
            startDate={trip.startDate}
            endDate={trip.endDate}
            travellerCount={roster.length}
            insurerId={insurerId}
            onInsurerChange={setInsurerId}
            productId={productId}
            onProductChange={setProductId}
          >
            <PriceCard price={price} />
          </CoverChoice>
          <div className="form-actions gc-actions">
            <button type="button" className="button secondary" onClick={() => setStep(1)}>
              {t('Back')}
            </button>
            <button
              type="button"
              className="button primary"
              disabled={!insurerId || !price}
              onClick={() => setStep(3)}
            >
              {insurerId ? t('Continue to review') : t('Choose an insurer to continue')}
            </button>
          </div>
        </section>
      )}

      {step === 3 && detail && price && (
        <section className="panel gc-panel" aria-labelledby="gc-pay-title">
          <Heading id="gc-pay-title" icon={<CreditCard />} title={t('Review and pay')}>
            {t('Check the group once more. Paying freezes this roster version.')}
          </Heading>
          <div className="gc-review">
            <dl className="gc-summary">
              <Row term={t('Reference')} value={detail.reference} />
              <Row term={t('Trip')} value={tripSummary} />
              <Row
                term={t('Package')}
                value={productText(
                  products.find((p) => p.id === productId),
                  'name',
                )}
              />
              <Row
                term={t('Insurer')}
                value={t(insurers.find((i) => i.id === insurerId)?.name ?? '')}
              />
              <Row
                term={t('Travellers')}
                value={`${price.travellerCount} × ${money(price.perPersonMinor, price.currency)}`}
              />
              {credit ? (
                <>
                  <Row term={t('New premium')} value={money(price.totalMinor, price.currency)} />
                  <Row
                    term={t('Already paid on the earlier version')}
                    value={`− ${money(credit.creditMinor, price.currency)}`}
                  />
                  <div className="gc-total">
                    <dt>{t(credit.refundMinor ? 'To refund to you' : 'Total to pay')}</dt>
                    <dd>
                      <Money
                        minor={credit.refundMinor || credit.chargeMinor}
                        currency={price.currency}
                      />
                    </dd>
                  </div>
                </>
              ) : (
                <div className="gc-total">
                  <dt>{t('Total to pay')}</dt>
                  <dd>
                    <Money minor={price.totalMinor} currency={price.currency} />
                  </dd>
                </div>
              )}
            </dl>
            {credit && (
              <p className="notice" role="status">
                {t(
                  'This replaces the paid ePolicy: the earlier version is marked Replaced and its premium counts as credit. Only the difference is charged or refunded.',
                )}
              </p>
            )}
            {detail && waiting && waitingQuote ? (
              <MobilePayment
                detail={detail}
                quote={waitingQuote}
                payment={waiting}
                me={me}
                busy={busy}
                act={(fn, refresh = true) =>
                  act(async () => {
                    await fn();
                    if (refresh) await reload();
                  }, false)
                }
              />
            ) : (
              <div className="gc-pay-box">
                <fieldset className="payment-methods">
                  <legend>
                    {t(me.laoQrGateway ? 'Payment method · test' : 'Payment method · mock')}
                  </legend>
                  <label>
                    <input
                      type="radio"
                      name="gc-method"
                      checked={method === 'lao_qr'}
                      onChange={() => setMethod('lao_qr')}
                    />
                    <QrCode size={18} aria-hidden="true" />
                    <span>
                      <strong>{t('Lao QR')}</strong>
                      <small>
                        {t(
                          me.laoQrGateway
                            ? 'Scan a test code with a banking app.'
                            : 'No payable QR is generated.',
                        )}
                      </small>
                    </span>
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="gc-method"
                      checked={method === 'card'}
                      onChange={() => setMethod('card')}
                    />
                    <CreditCard size={18} aria-hidden="true" />
                    <span>
                      <strong>{t('Card')}</strong>
                      <small>{t('No card details are collected.')}</small>
                    </span>
                  </label>
                </fieldset>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={attested}
                    onChange={(e) => setAttested(e.target.checked)}
                  />
                  {t('I checked every traveller against their travel document')}
                </label>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                  />
                  {t('I accept the demonstration terms of this package')}
                </label>
                {declined && (
                  <div className="notice" role="status" data-testid="gc-payment-declined">
                    <strong>{t('Payment declined · no money moved')}</strong>
                    <span>
                      {t(
                        'Try again with the same method or switch method above. Only one payment can ever succeed.',
                      )}
                    </span>
                  </div>
                )}
                {!canPay && (
                  <p className="notice" role="status">
                    {t(
                      'Only a submitter in your agency can pay. Your roster and choices are saved.',
                    )}
                  </p>
                )}
                <button
                  type="button"
                  className="button primary gc-pay"
                  disabled={busy || !attested || !termsAccepted || !canPay}
                  onClick={() => void pay()}
                >
                  {scan
                    ? t('Show LaoQR code')
                    : busy
                      ? t('Processing mock payment…')
                      : credit && !credit.chargeMinor
                        ? t('Confirm the new ePolicy (mock)')
                        : `${t('Pay')} ${money(credit ? credit.chargeMinor : price.totalMinor, price.currency)} ${t('(mock)')}`}
                </button>
                {!scan && (
                  <button
                    type="button"
                    className="button secondary gc-decline"
                    disabled={busy || !attested || !termsAccepted || !canPay}
                    onClick={() => void pay('decline')}
                  >
                    {t('Simulate a declined payment (mock)')}
                  </button>
                )}
                <p className="fineprint">
                  {t(
                    scan
                      ? 'Test payment gateway: you get a code to scan and the certificates follow once it is paid. No real money moves.'
                      : 'Mock payment: the bank approves unless you simulate a decline. No money moves and no bank is contacted.',
                  )}
                </p>
              </div>
            )}
          </div>
          {!waiting && (
            <div className="form-actions gc-actions">
              <button type="button" className="button secondary" onClick={() => setStep(2)}>
                {t('Back')}
              </button>
            </div>
          )}
        </section>
      )}

      {step === 4 && detail && receipt && <Certificates detail={detail} receipt={receipt} />}
    </div>
  );
}

/** The open payment that went to the test gateway (ADR-110), whatever its newest attempt says. */
const gatewayPayment = (d: CaseDetail) =>
  d.payments.find(
    (p) => p.status === 'PENDING' && p.attempts.some((a) => a.provider === 'easypos-sandbox'),
  );

/**
 * A gateway notice settles the payment but prepares no certificate, because no member of the
 * agency is signed in at that moment. The submitter's page does it when it reads the paid case.
 */
async function withCertificates(d: CaseDetail, me: Me) {
  const viaGateway = d.payments.some(
    (p) =>
      p.status === 'SIMULATED_SUCCEEDED' &&
      p.attempts.some((a) => a.provider === 'easypos-sandbox'),
  );
  return viaGateway && me.role === 'submitter' && d.verification.length < d.travellerCount
    ? api<CaseDetail>(`/cases/${d.id}/verification-handles`, me, 'POST', {})
    : d;
}

function Heading({
  id,
  icon,
  title,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="form-section-title">
      <span className="small-icon" aria-hidden="true">
        {icon}
      </span>
      <div>
        <h2 id={id}>{title}</h2>
        {children && <p>{children}</p>}
      </div>
    </div>
  );
}

function Row({ term, value }: { term: string; value: string }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function TripStep({
  trip,
  editable,
  onChange,
  onNext,
}: {
  trip: Trip;
  editable: boolean;
  onChange: (trip: Trip) => void;
  onNext: () => void;
}) {
  const { catalog, error } = useLaoReferences();
  const products = useCatalog();
  const tripDays = useDefaultTripDays();
  const offered = products.some((p) => bandFor(p.id, trip.startDate, trip.endDate, products));
  return (
    <form
      className="panel gc-panel"
      aria-labelledby="gc-trip-title"
      onSubmit={(e) => {
        e.preventDefault();
        onNext();
      }}
    >
      <Heading id="gc-trip-title" icon={<UsersRound />} title={t('Where is the group going?')}>
        {t('Enter the trip once. Every traveller in the group shares these dates.')}
      </Heading>
      <fieldset className="form-grid" disabled={!editable}>
        <Field label={t('Start date')}>
          <input
            type="date"
            required
            min={editable ? vientianeToday() : undefined}
            value={trip.startDate}
            onChange={(e) =>
              onChange({
                ...trip,
                startDate: e.target.value,
                endDate: endAfterStartMove(e.target.value, trip.endDate, tripDays),
              })
            }
          />
        </Field>
        <Field label={t('End date')}>
          <input
            type="date"
            required
            min={trip.startDate}
            max={trip.startDate ? lastTripEnd(trip.startDate) : undefined}
            value={trip.endDate}
            onChange={(e) => onChange({ ...trip, endDate: e.target.value })}
          />
        </Field>
        <div className="full">
          {error ? (
            <Field label={t('Destination')}>
              <input
                required
                minLength={2}
                maxLength={160}
                value={trip.destination}
                onChange={(e) => onChange({ ...trip, destination: e.target.value })}
              />
            </Field>
          ) : (
            <PlacePicker
              level="district"
              required
              title={t('Destination')}
              catalog={catalog}
              error={error}
              value={trip.destinationPlace}
              onChange={(place) =>
                onChange({
                  ...trip,
                  destinationPlace: place,
                  destination: place ? destinationText(place) : '',
                })
              }
            />
          )}
        </div>
      </fieldset>
      {!offered && (
        <p className="notice" role="status">
          {t('No package is offered for these dates. Trips of 1 to 60 days can be insured.')}
        </p>
      )}
      <div className="form-actions gc-actions">
        <button
          type="submit"
          className="button primary"
          disabled={!offered || trip.destination.trim().length < 2}
        >
          {t('Continue to travellers')}
        </button>
      </div>
    </form>
  );
}

/** A roster row the checkout can pay for: valid, and with the gender the ePolicy shows. */
const complete = (r: Traveller) => !rowIssue(r, { requireGender: true });

function PriceCard({ price }: { price: ReturnType<typeof groupPrice> }) {
  if (!price)
    return (
      <p className="notice" role="status">
        {t('This package is not offered for these dates.')}
      </p>
    );
  return (
    <div className="gc-price" aria-live="polite">
      <span className="eyebrow">{t('GROUP PRICE')}</span>
      <div className="gc-price-line">
        <span>{t('Per person')}</span>
        <strong>{money(price.perPersonMinor, price.currency)}</strong>
      </div>
      <div className="gc-price-line">
        <span>{t('Travellers')}</span>
        <strong>× {price.travellerCount}</strong>
      </div>
      <div className="gc-price-line gc-price-total">
        <span>{t('Total')}</span>
        <strong>{money(price.totalMinor, price.currency)}</strong>
      </div>
      <FxHint minor={price.totalMinor} currency={price.currency} />
      <small>
        {price.days} {t(price.days === 1 ? 'inclusive travel day' : 'inclusive travel days')} ·{' '}
        {t('proposed rate, not an insurer offer')}
      </small>
    </div>
  );
}

function Certificates({ detail: d, receipt: r }: { detail: CaseDetail; receipt: GroupReceipt }) {
  const products = useCatalog();
  const product = products.find((p) => p.name === r.productName);
  return (
    <>
      <section className="panel gc-success" aria-labelledby="gc-success-title">
        <span className="gc-success-icon" aria-hidden="true">
          <Check size={28} />
        </span>
        <div>
          <h2 id="gc-success-title">{t('Payment successful (mock)')}</h2>
          <p>
            {money(r.totalMinor, r.currency)} {t('for')} {r.travellerCount}{' '}
            {t(r.travellerCount === 1 ? 'traveller' : 'travellers')} · {r.reference}
          </p>
        </div>
        <button type="button" className="button secondary gc-print" onClick={() => print()}>
          <Printer size={16} /> {t('Print certificates')}
        </button>
      </section>
      <div className="gc-receipt-grid">
        <section className="panel" aria-labelledby="gc-receipt-title">
          <h2 id="gc-receipt-title">{t('Receipt')}</h2>
          <dl className="gc-summary">
            <Row term={t('Payment reference')} value={r.paymentReference ?? '—'} />
            <Row term={t('Paid at')} value={r.paidAt ? dateTime(r.paidAt) : '—'} />
            <Row
              term={t('Method')}
              value={
                r.method === 'credit'
                  ? t('Already paid (credit)')
                  : r.method === 'card'
                    ? t('Card')
                    : t('Lao QR')
              }
            />
            <Row term={t('Package')} value={`${r.productName} · ${insurerName(r.insurerName)}`} />
            <Row
              term={t('Per person')}
              value={`${money(r.perPersonMinor, r.currency)} × ${r.travellerCount}`}
            />
            {r.creditMinor > 0 && (
              <Row
                term={t('Already paid on the earlier version')}
                value={`− ${money(r.creditMinor, r.currency)}`}
              />
            )}
            <div className="gc-total">
              <dt>
                {t(
                  r.refundMinor
                    ? 'Refunded to you (mock)'
                    : r.creditMinor
                      ? 'Charged for this change (mock)'
                      : 'Total paid (mock)',
                )}
              </dt>
              <dd>
                {money(r.refundMinor || (r.creditMinor ? r.chargeMinor : r.totalMinor), r.currency)}
              </dd>
            </div>
          </dl>
        </section>
        <section className="panel" aria-labelledby="gc-next-title">
          <h2 id="gc-next-title">{t('What happens next')}</h2>
          <ul className="gc-next">
            <li data-state="done">{t('Payment recorded (mock success)')}</li>
            <li data-state="done">
              {r.certificates.length} {t('traveller certificates ready')}
            </li>
            <li data-state={r.insurerConfirmed ? 'done' : 'next'}>
              {r.insurerConfirmed
                ? t('Insurer confirmed (demo)')
                : r.insurerReviewPending
                  ? t('Issued (demo) · insurer review pending')
                  : r.insurerDeclined
                    ? t('Cancelled · refund under review')
                    : t(groupWaits[r.insurerWaitsFor])}
            </li>
          </ul>
          <div className="gc-next-actions">
            <a className="button secondary" href={`#epolicy/${d.id}`}>
              {t('Group policy schedule (PDF)')}
            </a>
            <a className="button secondary" href={`#case/${d.id}`}>
              {t('Open in Insurance application')}
            </a>
          </div>
          <p className="fineprint">
            {t(
              'Demonstration certificates are not insurance policies. An insurer policy number appears only after authoritative issuance.',
            )}
          </p>
        </section>
      </div>
      <section className="gc-certificates" aria-labelledby="gc-certs-title">
        <h2 id="gc-certs-title">{t('Traveller certificates')}</h2>
        <div className="gc-cert-grid">
          {r.certificates.map((c) => (
            <Certificate
              key={c.token}
              cert={c}
              epolicy={`#epolicy/${d.id}/${c.index}`}
              trip={`${date(d.payload.startDate)} – ${date(d.payload.endDate)}`}
              destination={d.payload.destination}
              cover={`${product?.name ?? r.productName} · ${insurerName(r.insurerName)}`}
            />
          ))}
        </div>
      </section>
    </>
  );
}

function Certificate({
  cert,
  trip,
  destination,
  cover,
  epolicy,
}: {
  cert: GroupCertificate;
  epolicy: string;
  trip: string;
  destination: string;
  cover: string;
}) {
  const [image, setImage] = useState('');
  const href = `${location.origin}/#verify/${cert.token}`;
  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(href, { width: 132, margin: 1 }).then((url) => active && setImage(url));
    return () => {
      active = false;
    };
  }, [href]);
  return (
    <article className="gc-cert" aria-label={`${t('Certificate')} ${cert.number}`}>
      <header>
        <div className="gc-cert-marks" aria-hidden="true">
          <img src="/brand/moct.png" alt="" />
          <img src="/brand/laos.png" alt="" />
          <img src="/brand/mops.png" alt="" />
        </div>
        <div>
          <span className="eyebrow">{t('DEMONSTRATION CERTIFICATE')}</span>
          <strong>{cert.number}</strong>
        </div>
      </header>
      <div className="gc-cert-body">
        <dl>
          <Row term={t('Traveller')} value={cert.name} />
          <Row term={t('Nationality')} value={cert.nationality} />
          <Row term={t('Travel dates')} value={trip} />
          <Row term={t('Destination')} value={destination} />
          <Row term={t('Cover')} value={cover} />
        </dl>
        {image && (
          <figure className="gc-cert-qr">
            <img
              src={image}
              width={132}
              height={132}
              alt={`${t('Verification QR for')} ${cert.name}`}
            />
            <figcaption>
              <QrReference token={cert.token} />
            </figcaption>
          </figure>
        )}
      </div>
      <footer>
        <a href={epolicy}>{t('ePolicy PDF')}</a>
        <a href={`#verify/${cert.token}`}>{t('Open verification')}</a>
        <span>{t('Not an insurance policy')}</span>
      </footer>
    </article>
  );
}
