// One insurer status after a delegated demo issue (ADR-034 amendment, decision D1 of the
// 12 Dec 2026 UX test plan). With `bind.delegated` on, the demo ePolicy is issued at payment
// (a group at its last TeleTour approval) and the insurer reviews afterwards. Until the
// insurer accepts, no screen may say "Insurer confirmed": every portal shows "Issued (demo) ·
// insurer review pending". An accept shows "Insurer confirmed (demo)"; a decline shows
// "Cancelled · refund under review". Pure: used by the API, the web and the native app.
// Synthetic only: no state here is coverage (ADR-011).
// No imports: the native app type-checks this file without the web's dependencies.
type InsurerDecisionOutcome = 'ACCEPTED_DEMO' | 'DECLINED_DEMO' | 'REFERRED_DEMO';

/** The insurer's own review of a delegated issue; null when the bind was not delegated. */
export type DelegatedReview = 'PENDING' | 'ACCEPTED' | 'DECLINED';

/** eTravel ePolicy status as every portal shows it. */
export type EPolicyStatus = 'NOT_ISSUED' | 'EPOLICY_ISSUED_DEMO' | 'EPOLICY_CANCELLED_DEMO';

/** Status codes added by D1 (words in src/status.ts and mobile/src/trips.ts). */
export const DELEGATED_REVIEW_PENDING = 'DELEGATED_REVIEW_PENDING';
export const DELEGATED_DECLINED = 'DELEGATED_DECLINED';

/**
 * The review state of a delegated issue from the insurer's final answer on the first insured
 * set. A referral is not an answer, so it stays pending. An individual trip has no insurer
 * task in the demonstration, so its review stays pending.
 */
export function delegatedReview(
  bind: { status: string; authority?: string | null } | null | undefined,
  decision: InsurerDecisionOutcome | null | undefined,
): DelegatedReview | null {
  if (bind?.status !== 'SIMULATED_CONFIRMED' || bind.authority !== 'delegated_demo') return null;
  return decision === 'ACCEPTED_DEMO'
    ? 'ACCEPTED'
    : decision === 'DECLINED_DEMO'
      ? 'DECLINED'
      : 'PENDING';
}

/**
 * The insurer status code a screen shows for a bind: the raw bind status unless the demo
 * ePolicy was issued under delegated authority, then the review state. `review` may be
 * missing on an older cached card; that reads as pending, never as confirmed.
 */
export function insurerStatusCode(
  bindStatus: string | null | undefined,
  authority: string | null | undefined,
  review?: DelegatedReview | null,
): string | null {
  if (!bindStatus) return null;
  if (bindStatus !== 'SIMULATED_CONFIRMED' || authority !== 'delegated_demo') return bindStatus;
  return review === 'ACCEPTED'
    ? 'SIMULATED_CONFIRMED'
    : review === 'DECLINED'
      ? DELEGATED_DECLINED
      : DELEGATED_REVIEW_PENDING;
}

/** The ePolicy status: issued (demo) under delegated authority, cancelled on a decline. */
export function ePolicyStatus(
  bindStatus: string | null | undefined,
  authority: string | null | undefined,
  review?: DelegatedReview | null,
): EPolicyStatus {
  if (bindStatus !== 'SIMULATED_CONFIRMED' || authority !== 'delegated_demo') return 'NOT_ISSUED';
  return review === 'DECLINED' ? 'EPOLICY_CANCELLED_DEMO' : 'EPOLICY_ISSUED_DEMO';
}
