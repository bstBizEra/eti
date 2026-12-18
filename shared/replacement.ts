import type { Application } from './contracts.js';

/**
 * Replacing a paid ePolicy (ADR-103; owner decision, Vily, 18 December 2026).
 *
 * The premium the trip already holds is credit: the new version's payment charges only the
 * difference, or the difference is refunded. People removed before the trip starts are
 * therefore refunded in full (no cancellation band). Pure functions shared by the API and
 * the screens; amounts are minor units.
 */
export type ReplacementMoney = {
  /** Premium of the new version. */
  premiumMinor: number;
  /** Premium already held on the trip (earlier payments less approved refunds). */
  creditMinor: number;
  /** Still to pay: premium minus credit, never below zero. */
  chargeMinor: number;
  /** Returned to the payer: credit beyond the premium, never below zero. */
  refundMinor: number;
};

export function replacementMoney(premiumMinor: number, creditMinor: number): ReplacementMoney {
  const credit = Math.max(0, creditMinor);
  return {
    premiumMinor,
    creditMinor: credit,
    chargeMinor: Math.max(0, premiumMinor - credit),
    refundMinor: Math.max(0, credit - premiumMinor),
  };
}

/**
 * True when `next` differs from `paid` only in traveller names: the same people in the same
 * order, the same documents, dates, places and everything else. After a trip starts this is
 * the only change a paid ePolicy accepts.
 */
export function namesOnlyChange(paid: Application, next: Application) {
  const strip = (a: Application) =>
    JSON.stringify({
      ...a,
      travellers: a.travellers.map(({ name: _name, ...rest }) =>
        Object.fromEntries(Object.entries(rest).sort(([x], [y]) => x.localeCompare(y))),
      ),
    });
  const keyed = (a: Application) =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(JSON.parse(strip(a))).sort(([x], [y]) => x.localeCompare(y)),
      ),
    );
  return keyed(paid) === keyed(next);
}
