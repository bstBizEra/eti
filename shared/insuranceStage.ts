/**
 * One ordered stage for a group's insurance progress, shown to the operator and frozen into each
 * TeleTour version for ministry reviewers. Advisory only: the planned rule that TeleTour approval
 * needs insurance is not enforced, and no stage here is coverage.
 */
export type InsuranceStage =
  'NOT_STARTED' | 'QUOTE_ACCEPTED' | 'PAID_AWAITING_INSURER' | 'INSURER_CONFIRMED_DEMO';
export const insuranceStage = (facts: {
  quoteAccepted: boolean;
  paid: boolean;
  bound: boolean;
}): InsuranceStage =>
  facts.bound
    ? 'INSURER_CONFIRMED_DEMO'
    : facts.paid
      ? 'PAID_AWAITING_INSURER'
      : facts.quoteAccepted
        ? 'QUOTE_ACCEPTED'
        : 'NOT_STARTED';
