import { useState, type ReactNode } from 'react';
import { bandFor, defaultProductId, travelDays } from '../../shared/products';
import { productText, useCatalog } from '../catalog';
import { ShieldCheck, Check } from 'lucide-react';
import type { Application, CaseDetail } from '../../shared/contracts';
import { api, money, shownStatus, type Me } from '../lib';
import { Badge } from '../components';
import { t } from '../i18n';
import { placeRefEn } from '../../shared/placeNames';
import { insurerStatusCode } from '../../shared/insurerStatus';
// Official romanisation with the common English name beside it (ADR-074).
export const destinationText = (place: {
  province: { id: string; en: string };
  district: { id: string; en: string };
}) => `${placeRefEn('district', place.district)}, ${placeRefEn('province', place.province)}`;

const nextFor: Record<string, string> = {
  TOURISM_REVIEW: 'Wait for officer review.',
  SECURITY_REVIEW: 'Wait for officer review.',
  CORRECTION_REQUIRED: 'Correct the application and submit again.',
  RETURNED: 'Correct the TeleTour plan and submit again.',
  REJECTED: 'This version cannot continue.',
  READY_FOR_QUOTE: 'Accept a quote, then pay.',
  QUOTE_ACCEPTED: 'Complete the payment.',
  PAID_AWAITING_INSURER: 'Wait for the insurer outcome.',
  DEMO_APPROVED: 'Nothing needed.',
  DEMO_COMPLETE: 'Nothing needed. Demonstration only: no coverage.',
  DEMO_DECLINED: 'No cover in this demonstration.',
  CANCELLED: 'Nothing needed. The refund page shows the money status.',
  BIND_UNKNOWN: 'Wait for the insurer outcome.',
  NOT_SUBMITTED: 'Submit the TeleTour plan.',
  PENDING: 'Complete the payment.',
  SIMULATED_FAILED: 'Try the payment again.',
  SIMULATED_SUCCEEDED: 'Nothing needed.',
  PRE_REVIEW_DEMO: 'Wait for insurer pre-review.',
  ACCEPTED_DEMO: 'The insurer accepted (demo). Record its answer on the case.',
  DECLINED_DEMO: 'The insurer declined (demo). Record its answer on the case.',
  REFERRED_DEMO: 'The insurer needs more information before it decides.',
  SIMULATED_CONFIRMED: 'Nothing needed. Demonstration only: no coverage.',
  SIMULATED_DECLINED: 'No cover in this demonstration.',
  SIMULATED_UNKNOWN: 'Wait for the insurer outcome.',
  DELEGATED_REVIEW_PENDING: 'Nothing needed. The insurer reviews the demo ePolicy after issue.',
  DELEGATED_DECLINED: 'Cancel the trip insurance. A refund is assessed.',
};

const when = (value: string) =>
  new Date(value).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Vientiane',
  });
/** Full proposed rate card for Gold and Platinum, with the trip's cover-days band highlighted. */
export function RateCard({ startDate, endDate }: { startDate: string; endDate: string }) {
  const days = travelDays(startDate, endDate);
  const products = useCatalog();
  const bands = [
    ...new Map(products.flatMap((p) => p.bands).map((b) => [b.minDays, b] as const)).values(),
  ].sort((a, b) => a.minDays - b.minDays);
  const prices = days
    ? products
        .map((p) => {
          const band = bandFor(p.id, startDate, endDate, products);
          return band ? `${productText(p, 'name')} ${money(band.amountMinor, p.currency)}` : null;
        })
        .filter(Boolean)
        .join(' · ')
    : '';
  return (
    // N9 (12 Dec test): in Lao the table can scroll sideways, so keyboard users can reach it.
    <aside className="rate-card" tabIndex={0} aria-label={t('Proposed packages by cover days')}>
      <p className="rate-card-status" role="status">
        <strong>
          {days
            ? `${days} ${t(days === 1 ? 'travel day' : 'travel days')}`
            : t('Check travel dates')}
        </strong>
        <span>
          {days
            ? prices || 'No proposed package for this duration.'
            : t('The end date must be on or after the start date.')}
        </span>
      </p>
      <table>
        <caption>{t('Cover days and price per person')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('Cover days')}</th>
            {products.map((p) => (
              <th scope="col" className="num" key={p.id}>
                {productText(p, 'name')}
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
                  {current && <span className="here">{t('Your trip')}</span>}
                </th>
                {products.map((p) => {
                  const pb = p.bands.find((x) => x.minDays === b.minDays);
                  return (
                    <td className={pb ? 'num' : 'num unavailable'} key={p.id}>
                      {pb ? money(pb.amountMinor, p.currency) : t('Not offered')}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="rate-card-note">{t('Proposed demonstration rates only.')}</p>
    </aside>
  );
}
// Placeholder insurer names are 'Placeholder insurer X'; translate the words, keep the letter.
export const insurerName = (name?: string) =>
  name?.replace(/^Placeholder insurer/, t('Placeholder insurer'));
const JOURNEY_STEPS = ['Trip details', 'Cover & travellers', 'Review & payment', 'ePolicy'];
export type StepState = 'done' | 'active' | 'locked';
/** One step of the single insurance form. A finished step folds to its summary; locked steps wait. */
export function JourneyStep({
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
      {/* Name the heading by its step title alone: the summary repeats the page title. */}
      <h2 className="journey-head" aria-labelledby={`${id}-title`}>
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
            <span id={`${id}-title`}>
              {t('Step')} {index + 1} · {t(JOURNEY_STEPS[index])}
            </span>
            {summary && <small>{summary}</small>}
          </span>
          <span className="journey-state">
            {state === 'locked'
              ? t('Locked')
              : state === 'active'
                ? t('In progress')
                : shown
                  ? t('Hide')
                  : editable
                    ? t('Edit')
                    : t('View')}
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
export function StatusBoard({ detail: d }: { detail: CaseDetail }) {
  const payment = d.payments[0];
  // A delegated issue reads "insurer review pending" until the insurer accepts (D1).
  const insurerCode = insurerStatusCode(d.bind?.status, d.bind?.authority, d.bind?.review);
  const latestTourDecision = d.tour?.decisions.reduce<string | null>(
    (latest, decision) => (!latest || decision.createdAt > latest ? decision.createdAt : latest),
    null,
  );
  const rows: { name: string; status: string; source: string; at?: string | null; next: string }[] =
    [
      {
        name: 'Insurance application',
        status: shownStatus(d),
        source: 'eTravel case record',
        at: d.updatedAt,
        next: nextFor[shownStatus(d)] ?? 'Nothing needed now.',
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
        status: insurerCode ?? d.insurerTask?.status ?? 'NOT_STARTED',
        source:
          d.bind?.authority === 'delegated_demo'
            ? 'Delegated issue, reviewed by the insurer after (demonstration)'
            : d.insurerTask?.insurerDecides
              ? 'Insurer workspace (demonstration)'
              : 'Insurer simulator (demonstration)',
        at: d.bind ? undefined : d.insurerTask?.decidedAt,
        next:
          (!d.bind && d.insurerTask?.status === 'PRE_REVIEW_DEMO' && d.insurerTask.insurerDecides
            ? 'Wait for the insurer to decide in its workspace.'
            : undefined) ??
          nextFor[insurerCode ?? d.insurerTask?.status ?? ''] ??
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
        {t('Where each part stands')}
      </h2>
      <p className="muted">
        {t(
          'Each part has its own status and source. Only the selected insurer can confirm a real policy.',
        )}
      </p>
      <dl>
        {rows.map((row) => (
          <div className="status-row" key={row.name}>
            <dt>{t(row.name)}</dt>
            <dd>
              <Badge value={row.status} />
              <small>
                {t(row.source)}
                {row.at ? ` · updated ${when(row.at)}` : ''}
              </small>
              <span className="status-next">
                <strong>{t('Next:')}</strong> {t(row.next)}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
export const caseInsuranceStage = (d: CaseDetail) => d.insuranceStage;

export function sharedDraftPayload(detail: CaseDetail): Application {
  if (!detail.tour) return detail.payload;
  const returned = ['RETURNED', 'REJECTED'].includes(detail.tour.status);
  const entry = returned ? detail.payload : detail.tour.payload;
  return {
    ...detail.payload,
    entryPoint: entry.entryPoint,
    entryBorder: entry.entryBorder,
  };
}

/**
 * The insurer and package the user picked for one case, kept for this browser tab so the
 * choice made while editing the draft is still selected when the cover step opens, even if
 * the page re-renders or the user moves between the TeleTour and insurance pages of the same
 * case (UX test finding 5). Only ids are stored; nothing is pre-selected for a new case, so
 * the platform still does not steer business to one insurer.
 */
export function useCoverChoice(detail: CaseDetail, me: Pick<Me, 'csrf' | 'tenantId'>) {
  const caseId = detail.id;
  const key = 'eti.cover.' + caseId;
  const read = (): { insurerId: string; productId: string } => {
    try {
      const raw = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      // This tab's pick first, else the one saved on the case from any browser (finding 4).
      const saved = detail.coverChoice;
      return {
        insurerId: typeof raw?.insurerId === 'string' ? raw.insurerId : (saved?.insurerId ?? ''),
        // Empty until chosen: the package Settings suggests stands in (ADR-085).
        productId: typeof raw?.productId === 'string' ? raw.productId : (saved?.productId ?? ''),
      };
    } catch {
      return { insurerId: '', productId: '' };
    }
  };
  const [choice, setChoice] = useState(read);
  const [shownFor, setShownFor] = useState(caseId);
  // Another case: load its own choice (state is kept between cases by the same component).
  if (shownFor !== caseId) {
    setShownFor(caseId);
    setChoice(read());
  }
  const update = (next: Partial<{ insurerId: string; productId: string }>) => {
    // Stored at once, not inside a state updater: a case refresh can remount the step before
    // React runs the updater, and the pick would then be lost (flaky payment.spec, Wave 1).
    const merged = { ...read(), ...next };
    try {
      sessionStorage.setItem(key, JSON.stringify(merged));
    } catch {
      // Storage may be unavailable (private mode): the choice then lasts for this view only.
    }
    setChoice((current) => ({ ...current, ...next }));
    // Also kept on the case, so it follows the traveller to another browser (finding 4). A
    // failed save leaves this tab's choice in place; the quote re-checks it either way.
    void api(`/cases/${caseId}/cover-choice`, me, 'PUT', merged).catch(() => undefined);
  };
  const products = useCatalog();
  return {
    insurerId: choice.insurerId,
    productId: products.some((p) => p.id === choice.productId)
      ? choice.productId
      : defaultProductId(products),
    setInsurerId: (insurerId: string) => update({ insurerId }),
    setProductId: (productId: string) => update({ productId }),
  };
}
