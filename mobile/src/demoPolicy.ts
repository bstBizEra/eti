// A synthetic sample ePolicy card, kept as a test fixture and the ADR-079 sharing proof (the
// M1 wallet shows the traveller's own demonstration cards instead). Synthetic only (ADR-011):
// no real traveller, insurer or coverage. Formatting comes from ../shared, the same helpers the web and API use
// (ADR-079 sharing proof): kip amounts via shared/money.ts, the printed short reference via
// shared/qrRef.ts.
import { formatLak, kipToMinor } from '../../shared/money';
import { formatShortRef, parseShortRef } from '../../shared/qrRef';

export type DemoPolicyCard = {
  /** Always true: the card must show the "Demonstration · no coverage" label. */
  demonstration: true;
  traveller: string;
  insurer: string;
  destination: string;
  validFrom: string;
  validUntil: string;
  premiumText: string;
  shortRefText: string;
};

/** Synthetic sample card. Names are obviously fictional; the reference matches no token. */
export function sampleDemoPolicy(): DemoPolicyCard {
  const ref = parseShortRef('demo-0000');
  return {
    demonstration: true,
    traveller: 'Sample Traveller',
    insurer: 'Demonstration Insurer',
    destination: 'Luang Prabang',
    validFrom: '2027-01-05',
    validUntil: '2027-01-12',
    premiumText: formatLak(kipToMinor(69_500)),
    shortRefText: ref ? formatShortRef(ref) : '—',
  };
}
