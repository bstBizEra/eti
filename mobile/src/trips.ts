// My trips (M1, read-only): maps `GET /api/v1/cases` rows to what the Trips tab shows. Status
// words use the web's status dictionary keys (src/status.ts) so the Lao drafts in
// src/i18n.lo.ts apply; demonstration outcomes are never shown as "done" (no coverage).
import type { TripSummary } from './api';

export type StepState = 'done' | 'demo' | 'current' | 'todo' | 'blocked';
export type TripStep = { label: string; state: StepState };
export type Trip = TripSummary & { statusCode: string; steps: TripStep[] };

const STAGES = [
  'NOT_STARTED',
  'QUOTE_ACCEPTED',
  'PAID_AWAITING_INSURER',
  'DELEGATED_REVIEW_PENDING',
  'INSURER_CONFIRMED_DEMO',
];
// Cancelled after a delegated issue (D1): shown as blocked, never as a step reached.
const DECLINED_STAGE = 'DELEGATED_DECLINED';

/** English status words, as on the web (src/status.ts); translated through i18n. */
const STATUS_WORDS: Record<string, string> = {
  DRAFT: 'Draft',
  TOURISM_REVIEW: 'Tourism review',
  SECURITY_REVIEW: 'Security review',
  CORRECTION_REQUIRED: 'Needs correction',
  RETURNED: 'Correction requested',
  READY_FOR_QUOTE: 'Ready for a quote',
  DEMO_APPROVED: 'Demo approved',
  REJECTED: 'Rejected',
  QUOTE_ACCEPTED: 'Quote accepted',
  PAID_AWAITING_INSURER: 'Paid · awaiting insurer',
  INSURER_CONFIRMED_DEMO: 'Insurer confirmed (demo)',
  DELEGATED_REVIEW_PENDING: 'Issued (demo) · insurer review pending',
  DELEGATED_DECLINED: 'Cancelled · refund under review',
  EPOLICY_ISSUED_DEMO: 'Issued (demo)',
  EPOLICY_CANCELLED_DEMO: 'Cancelled · refund under review',
  SIMULATED_CONFIRMED: 'Insurer confirmed (demo)',
  SIMULATED_DECLINED: 'Insurer declined (demo)',
  SIMULATED_UNKNOWN: 'Insurer outcome unknown',
  SIMULATED_SUCCEEDED: 'Payment simulated',
  DEMO_COMPLETE: 'Demo complete',
  NOT_ISSUED: 'Not issued',
};

/** The English word for a status code (the code itself when the app has no word for it). */
export const statusWord = (code: string) => STATUS_WORDS[code] ?? code;

/** As the web's `shownStatus`: a quoted or paid trip shows its insurance stage. */
export const shownStatus = (trip: Pick<TripSummary, 'status' | 'insuranceStage'>) =>
  trip.status === 'READY_FOR_QUOTE' && trip.insuranceStage !== 'NOT_STARTED'
    ? trip.insuranceStage
    : trip.status;

const REVIEW = ['TOURISM_REVIEW', 'SECURITY_REVIEW'];
const BLOCKED = ['REJECTED'];
const ACTION = ['CORRECTION_REQUIRED', 'RETURNED'];

/** The progress steps a trip detail shows, oldest first. */
export function tripSteps(trip: Pick<TripSummary, 'kind' | 'status' | 'insuranceStage'>) {
  const stage = Math.max(0, STAGES.indexOf(trip.insuranceStage));
  const submitted = trip.status !== 'DRAFT';
  const steps: TripStep[] = [
    { label: 'Application submitted', state: submitted ? 'done' : 'current' },
  ];
  let reviewed = submitted;
  if (trip.kind === 'group') {
    const state: StepState = !submitted
      ? 'todo'
      : BLOCKED.includes(trip.status)
        ? 'blocked'
        : REVIEW.includes(trip.status) || ACTION.includes(trip.status)
          ? 'current'
          : 'done';
    reviewed = state === 'done';
    steps.push({ label: 'Ministry review', state });
  }
  const next = (reached: boolean, previousDone: boolean): StepState =>
    reached ? 'demo' : previousDone ? 'current' : 'todo';
  const quoteState = reviewed && stage >= 1 ? 'done' : next(false, reviewed);
  steps.push({ label: 'Quote accepted', state: quoteState });
  // Payment and the insurer's answer are simulated: "demo", never "done".
  const declined = trip.insuranceStage === DECLINED_STAGE;
  const paid = stage >= 2 || declined;
  steps.push({ label: 'Payment simulated', state: next(paid, quoteState === 'done') });
  if (declined) {
    steps.push({ label: 'Cancelled · refund under review', state: 'blocked' });
  } else if (trip.insuranceStage === 'DELEGATED_REVIEW_PENDING') {
    // Issued under delegated authority; the insurer has not reviewed it yet (D1).
    steps.push({ label: 'Issued (demo) · insurer review pending', state: 'demo' });
    steps.push({ label: 'Insurer confirmed (demo)', state: 'current' });
  } else {
    steps.push({ label: 'Insurer confirmed (demo)', state: next(stage >= 4, paid) });
  }
  return steps;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * Validates and maps the `GET /cases` body. Rows that are not trips are dropped; the list is
 * newest first by last update, as the server sends it.
 */
export function toTrips(body: unknown): Trip[] {
  if (!Array.isArray(body)) return [];
  const trips: Trip[] = [];
  for (const row of body as Record<string, unknown>[]) {
    if (!row || typeof row.id !== 'string' || typeof row.reference !== 'string') continue;
    const stage = [...STAGES, DECLINED_STAGE].includes(text(row.insuranceStage))
      ? (row.insuranceStage as TripSummary['insuranceStage'])
      : 'NOT_STARTED';
    const summary: TripSummary = {
      id: row.id,
      reference: row.reference,
      kind: row.kind === 'group' ? 'group' : 'individual',
      status: text(row.status) || 'DRAFT',
      destination: text(row.destination),
      startDate: text(row.startDate),
      endDate: text(row.endDate),
      travellerCount: typeof row.travellerCount === 'number' ? row.travellerCount : 0,
      updatedAt: text(row.updatedAt),
      insuranceStage: stage,
    };
    trips.push({ ...summary, statusCode: shownStatus(summary), steps: tripSteps(summary) });
  }
  return trips;
}

// The last list loaded, so a trip detail opens without another request (and its data is
// never written to the device).
let lastTrips: Trip[] = [];
export const rememberTrips = (trips: Trip[]) => {
  lastTrips = trips;
};
/** Every trip of the last list loaded (memory only), for SOS's current-trip note. */
export const rememberedTrips = (): readonly Trip[] => lastTrips;
export const rememberedTrip = (id: string) => lastTrips.find((trip) => trip.id === id) ?? null;
export const forgetTrips = () => {
  lastTrips = [];
};

/**
 * An individual trip not yet paid can be continued in the app's buy flow (ADR-099): a draft,
 * or a submitted version waiting for a quote, acceptance or the demonstration payment.
 */
export const canContinueBuying = (trip: Pick<TripSummary, 'kind' | 'status' | 'insuranceStage'>) =>
  trip.kind === 'individual' &&
  (trip.status === 'DRAFT' || trip.status === 'READY_FOR_QUOTE') &&
  (trip.insuranceStage === 'NOT_STARTED' || trip.insuranceStage === 'QUOTE_ACCEPTED');
