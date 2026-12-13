import { useEffect, useMemo, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Check,
  ClipboardPaste,
  CreditCard,
  Plus,
  Printer,
  QrCode,
  ShieldCheck,
  Trash2,
  UsersRound,
} from 'lucide-react';
import type { Application, CaseDetail, DestinationPlace, Traveller } from '../../shared/contracts';
import { travellerGenders, travellerSchema, type TravellerGender } from '../../shared/contracts';
import {
  groupPrice,
  groupReceipt,
  parseRoster,
  type GroupCertificate,
  type GroupReceipt,
} from '../../shared/groupCheckout';
import { bandFor, defaultProductId } from '../../shared/products';
import { productText, useCatalog } from '../catalog';
import { insurerNames, useInsurers } from '../insurers';
import { api, date, emptyTraveller, genderLabel, money, type ActionProps, dateTime } from '../lib';
import { CountrySelect, documentNumberInput, Field, PageHeading, QrReference } from '../components';
import { PlacePicker, useLaoReferences } from '../references';
import { CoverChoice } from '../applications/CoverChoice';
import { destinationText } from '../applications/shared';
import { t } from '../i18n';
import { addDays, vientianeToday } from '../../shared/tripDates';
import { Stepper, showToast, stepAnnouncement, useAnnounce } from '../ui/a11y';
import './group-checkout.css';
import { FxHint, Money } from '../ui/Money';

/**
 * Group tour insurance checkout (ADR-056), behind `group.checkout`. A tour operator buys
 * proposed cover for a whole tour group on one page: trip, roster, cover and price, then a
 * mock payment that always succeeds and one demonstration certificate per traveller.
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

export function GroupCheckout({ me, busy, act, caseId }: ActionProps & { caseId?: string }) {
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [loadError, setLoadError] = useState('');
  const tomorrow = addDays(vientianeToday(), 1);
  const [trip, setTrip] = useState<Trip>({
    startDate: tomorrow,
    endDate: addDays(tomorrow, 4),
    destination: '',
  });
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
        setStep(groupReceipt(d) ? 4 : d.payload.travellers.length ? 2 : 1);
      })
      .catch((e: Error) => active && setLoadError(e.message));
    return () => {
      active = false;
    };
  }, [caseId, me]);

  const receipt = detail ? groupReceipt(detail, insurerNames(insurers)) : null;
  const price = groupPrice(productId, trip.startDate, trip.endDate, roster.length, products);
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

  const pay = () =>
    act(async () => {
      const paid = await api<CaseDetail>(`/group-checkout/cases/${detail!.id}/pay`, me, 'POST', {
        expectedVersion: detail!.version,
        productId,
        insurerId,
        method,
        attested: true,
        termsAccepted: true,
        idempotencyKey: payKey,
      });
      setDetail(paid);
      setStep(4);
    });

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
          'One page for the whole group: trip, travellers, cover and payment. The payment is a mock that always succeeds; no money moves and no real cover is created.',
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
        <TripStep trip={trip} editable={editable} onChange={setTrip} onNext={() => setStep(1)} />
      )}

      {step === 1 && (
        <section className="panel gc-panel" aria-labelledby="gc-roster-title">
          <Heading id="gc-roster-title" icon={<UsersRound />} title={t('Who is travelling?')}>
            {tripSummary}
          </Heading>
          <RosterEditor roster={roster} onChange={setRoster} disabled={!editable} />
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
              <div className="gc-total">
                <dt>{t('Total to pay')}</dt>
                <dd>
                  <Money minor={price.totalMinor} currency={price.currency} />
                </dd>
              </div>
            </dl>
            <div className="gc-pay-box">
              <fieldset className="payment-methods">
                <legend>{t('Payment method · mock')}</legend>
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
                    <small>{t('No payable QR is generated.')}</small>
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
              {!canPay && (
                <p className="notice" role="status">
                  {t('Only a submitter in your agency can pay. Your roster and choices are saved.')}
                </p>
              )}
              <button
                type="button"
                className="button primary gc-pay"
                disabled={busy || !attested || !termsAccepted || !canPay}
                onClick={() => void pay()}
              >
                {busy
                  ? t('Processing mock payment…')
                  : `${t('Pay')} ${money(price.totalMinor, price.currency)} ${t('(mock)')}`}
              </button>
              <p className="fineprint">
                {t('Mock payment: it always succeeds. No money moves and no bank is contacted.')}
              </p>
            </div>
          </div>
          <div className="form-actions gc-actions">
            <button type="button" className="button secondary" onClick={() => setStep(2)}>
              {t('Back')}
            </button>
          </div>
        </section>
      )}

      {step === 4 && detail && receipt && <Certificates detail={detail} receipt={receipt} />}
    </div>
  );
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
                endDate:
                  e.target.value && trip.endDate < e.target.value ? e.target.value : trip.endDate,
              })
            }
          />
        </Field>
        <Field label={t('End date')}>
          <input
            type="date"
            required
            min={trip.startDate}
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
const complete = (r: Traveller) => travellerSchema.safeParse(r).success && !!r.gender;

function RosterEditor({
  roster,
  onChange,
  disabled,
}: {
  roster: Traveller[];
  onChange: (roster: Traveller[]) => void;
  disabled: boolean;
}) {
  const [paste, setPaste] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteErrors, setPasteErrors] = useState<{ line: number; message: string }[]>([]);
  const set = (i: number, patch: Partial<Traveller>) =>
    onChange(roster.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const invalid = useMemo(() => roster.map((r) => !complete(r)), [roster]);
  return (
    <div className="gc-roster">
      <p className="muted" role="status">
        {roster.length} {t(roster.length === 1 ? 'traveller' : 'travellers')}
        {invalid.some(Boolean) && ` · ${invalid.filter(Boolean).length} ${t('to complete')}`}
      </p>
      <div className="table-scroll">
        <table className="gc-table">
          <caption className="visually-hidden">{t('Group roster')}</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">{t('Full name')}</th>
              <th scope="col">{t('Nationality')}</th>
              <th scope="col">{t('Gender')}</th>
              <th scope="col">{t('Date of birth')}</th>
              <th scope="col">{t('Travel document number')}</th>
              <th scope="col">
                <span className="visually-hidden">{t('Remove')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {roster.map((r, i) => (
              <tr key={i} data-invalid={invalid[i] || undefined}>
                <td>
                  <span className="gc-row-num">{t('Traveller')} </span>
                  {i + 1}
                </td>
                <td data-label={t('Full name')}>
                  <input
                    aria-label={`${t('Full name')} ${i + 1}`}
                    value={r.name}
                    disabled={disabled}
                    maxLength={160}
                    onChange={(e) => set(i, { name: e.target.value })}
                  />
                </td>
                <td data-label={t('Nationality')}>
                  <CountrySelect
                    aria-label={`${t('Nationality')} ${i + 1}`}
                    value={r.nationality}
                    disabled={disabled}
                    onChange={(code) => set(i, { nationality: code })}
                  />
                </td>
                <td data-label={t('Gender')}>
                  <select
                    aria-label={`${t('Gender')} ${i + 1}`}
                    value={r.gender ?? ''}
                    disabled={disabled}
                    onChange={(e) =>
                      set(i, {
                        gender: (e.target.value || undefined) as TravellerGender | undefined,
                      })
                    }
                  >
                    <option value="">{t('Choose')}</option>
                    {travellerGenders.map((g) => (
                      <option key={g} value={g}>
                        {t(genderLabel[g])}
                      </option>
                    ))}
                  </select>
                </td>
                <td data-label={t('Date of birth')}>
                  <input
                    type="date"
                    aria-label={`${t('Date of birth')} ${i + 1}`}
                    value={r.birthDate}
                    min="1900-01-01"
                    max={new Date().toISOString().slice(0, 10)}
                    disabled={disabled}
                    onChange={(e) => set(i, { birthDate: e.target.value })}
                  />
                </td>
                <td data-label={t('Travel document number')}>
                  <input
                    aria-label={`${t('Travel document number')} ${i + 1}`}
                    value={r.documentNumber}
                    disabled={disabled}
                    maxLength={40}
                    onChange={(e) =>
                      set(i, { documentNumber: documentNumberInput(e.target.value) })
                    }
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="icon-button"
                    disabled={disabled || roster.length === 1}
                    aria-label={`${t('Remove traveller')} ${i + 1}`}
                    onClick={() => onChange(roster.filter((_, j) => j !== i))}
                  >
                    <Trash2 size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="roster-actions">
        <button
          type="button"
          className="button secondary"
          disabled={disabled || roster.length >= 1000}
          onClick={() => onChange([...roster, emptyTraveller()])}
        >
          <Plus size={16} /> {t('Add traveller')}
        </button>
        <button
          type="button"
          className="button secondary"
          aria-expanded={pasteOpen}
          disabled={disabled}
          onClick={() => setPasteOpen(!pasteOpen)}
        >
          <ClipboardPaste size={16} /> {t('Paste from a spreadsheet')}
        </button>
      </div>
      {pasteOpen && (
        <div className="gc-paste">
          <Field
            label={t('Rows to add')}
            hint={t(
              'One traveller per line: full name, nationality (LA), date of birth (YYYY-MM-DD), document number, gender (M, F or X). Tabs or commas.',
            )}
          >
            <textarea rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} />
          </Field>
          <button
            type="button"
            className="button secondary"
            disabled={!paste.trim()}
            onClick={() => {
              const parsed = parseRoster(paste, 1000 - roster.length);
              const kept = roster.filter((r) => r.name.trim() || r.documentNumber.trim());
              onChange([...kept, ...parsed.travellers]);
              setPasteErrors(parsed.errors);
              if (!parsed.errors.length) {
                setPaste('');
                setPasteOpen(false);
              }
            }}
          >
            {t('Add pasted rows')}
          </button>
          {pasteErrors.length > 0 && (
            <ul className="validation-list" role="alert">
              {pasteErrors.slice(0, 10).map((e) => (
                <li key={e.line}>
                  {t('Line')} {e.line}: {e.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="fineprint">
        {t(
          'Use synthetic test data only. Real passport numbers must not be entered in this demonstration.',
        )}
      </p>
    </div>
  );
}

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
            <Row term={t('Method')} value={r.method === 'card' ? t('Card') : t('Lao QR')} />
            <Row term={t('Package')} value={`${r.productName} · ${t(r.insurerName)}`} />
            <Row
              term={t('Per person')}
              value={`${money(r.perPersonMinor, r.currency)} × ${r.travellerCount}`}
            />
            <div className="gc-total">
              <dt>{t('Total paid (mock)')}</dt>
              <dd>{money(r.totalMinor, r.currency)}</dd>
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
                    : t('Insurer confirmation waits for the TeleTour approval of this group')}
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
              cover={`${product?.name ?? r.productName} · ${t(r.insurerName)}`}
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
