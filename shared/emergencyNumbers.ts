/**
 * Lao emergency numbers shown by the traveller app (offline wallet, ADR-028; SOS v1, ADR-030).
 *
 * This is the ONE place these numbers live. Every number stays `unconfirmed` until the
 * Ministry of Public Security (MoPS) confirms it in writing; screens must then say
 * "Pending Ministry confirmation" next to it (see `needsConfirmation`). Changing a number or
 * its status is a reviewed code change that names the confirming source.
 *
 * The app is not a monitored emergency service: these are public numbers the traveller
 * dials directly from the phone (`tel:` links), and no call or location is sent to eTravel.
 */
export type EmergencyNumberStatus = 'unconfirmed' | 'confirmed';

export type EmergencyNumber = {
  /** Stable identifier for screens and tests. */
  id: 'police' | 'fire' | 'ambulance';
  /** The digits to dial, exactly as used in a `tel:` link. */
  number: string;
  label: { en: string; lo: string };
  status: EmergencyNumberStatus;
  /** Where the number comes from; for `confirmed`, the Ministry letter or notice reference. */
  source: string;
};

const PLACEHOLDER_SOURCE =
  'Commonly published Lao public numbers; placeholder pending Ministry of Public Security confirmation.';

/** DRAFT Lao labels, pending native review like the rest of src/i18n.ts. */
export const emergencyNumbers: readonly EmergencyNumber[] = Object.freeze([
  {
    id: 'police',
    number: '1191',
    label: { en: 'Police', lo: 'ຕຳຫຼວດ' },
    status: 'unconfirmed',
    source: PLACEHOLDER_SOURCE,
  },
  {
    id: 'fire',
    number: '1190',
    label: { en: 'Fire', lo: 'ດັບເພີງ' },
    status: 'unconfirmed',
    source: PLACEHOLDER_SOURCE,
  },
  {
    id: 'ambulance',
    number: '1195',
    label: { en: 'Ambulance', lo: 'ລົດສຸກເສີນ' },
    status: 'unconfirmed',
    source: PLACEHOLDER_SOURCE,
  },
]);

/** True while a number still needs the "Pending Ministry confirmation" note. */
export const needsConfirmation = (entry: EmergencyNumber) => entry.status !== 'confirmed';

/** `tel:` link for a number; only digits, `+`, `*` and `#` are kept. */
export const telHref = (entry: EmergencyNumber) => 'tel:' + entry.number.replace(/[^\d+*#]/g, '');
