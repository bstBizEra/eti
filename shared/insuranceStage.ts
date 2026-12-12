/**
 * One ordered stage for a group's insurance progress, shown to the operator and frozen into each
 * TeleTour version for ministry reviewers. Advisory only: the planned rule that TeleTour approval
 * needs insurance is not enforced, and no stage here is coverage.
 */
export type InsuranceStage =
  | 'NOT_STARTED'
  | 'QUOTE_ACCEPTED'
  | 'PAID_AWAITING_INSURER'
  | 'DELEGATED_REVIEW_PENDING'
  | 'DELEGATED_DECLINED'
  | 'INSURER_CONFIRMED_DEMO';
/**
 * `review` is the insurer's review of a delegated issue (D1, 12 Dec 2026): a delegated bind is
 * "issued, insurer review pending" until the insurer accepts, and cancelled on a decline.
 */
export const insuranceStage = (facts: {
  quoteAccepted: boolean;
  paid: boolean;
  bound: boolean;
  review?: 'PENDING' | 'ACCEPTED' | 'DECLINED' | null;
}): InsuranceStage =>
  facts.bound
    ? facts.review === 'PENDING'
      ? 'DELEGATED_REVIEW_PENDING'
      : facts.review === 'DECLINED'
        ? 'DELEGATED_DECLINED'
        : 'INSURER_CONFIRMED_DEMO'
    : facts.paid
      ? 'PAID_AWAITING_INSURER'
      : facts.quoteAccepted
        ? 'QUOTE_ACCEPTED'
        : 'NOT_STARTED';
