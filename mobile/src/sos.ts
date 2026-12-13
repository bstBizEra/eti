// SOS for the app (ADR-030, ADR-043), as the web traveller SOS does it: no 24/7 desk exists,
// so nothing here alerts anyone. The live alert (`sos.live_alert`) and the desk (`sos.desk`)
// stay off; while the live alert is off the web offers no alert button and neither does the
// app. The screen puts the emergency numbers one tap away, and on request reads the phone's
// location once and prepares a text message that the traveller sends themselves from their
// messages app. eTravel never sends, receives or stores that message or the location.
//
// The message text and the sms: link are the web's own (src/traveller/sosDevice.ts).
import { buildSosMessage, smsHref, type SosLocation } from '../../src/traveller/sosDevice';
import type { Lang } from './i18n';
import type { Trip } from './trips';

export { buildSosMessage, smsHref, type SosLocation };

/** The web's press-and-hold time (src/traveller/Sos.tsx HOLD_MS). */
export const HOLD_MS = 1500;

/** The live alert is not offered while its flag is off, which it is (ADR-043 PENDING). */
export const liveAlertOffered = (flags: Record<string, boolean> | null | undefined) =>
  flags?.['sos.live_alert'] === true;

export type LocationProblem = 'unsupported' | 'denied' | 'timeout' | 'unavailable';

/** The web's wording for each reason the location could not be read. */
export const locationProblemText: Record<LocationProblem, string> = {
  unsupported: 'This phone or browser cannot share a location.',
  denied: 'Location permission was denied.',
  timeout: 'Finding your location took too long.',
  unavailable: 'Your location is not available right now.',
};

export type ShareState =
  | { step: 'idle' }
  | { step: 'confirm' }
  | { step: 'locating' }
  | { step: 'ready'; location: SosLocation | null; problem: LocationProblem | null };

/** What the phone's location service is asked; swappable so tests run without it. */
export type Locator = {
  requestPermission(): Promise<boolean>;
  currentPosition(): Promise<{ latitude: number; longitude: number; accuracy: number | null }>;
};

/**
 * One location read, only after the traveller asked for it (hold or confirm). Permission is
 * asked here, never at start-up. A failure still leads to a message without a location.
 */
export async function readLocation(
  locator: Locator,
  timeoutMs = 15_000,
): Promise<Extract<ShareState, { step: 'ready' }>> {
  try {
    if (!(await locator.requestPermission()))
      return { step: 'ready', location: null, problem: 'denied' };
  } catch {
    return { step: 'ready', location: null, problem: 'unsupported' };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const position = await Promise.race([
      locator.currentPosition(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
    return {
      step: 'ready',
      location: {
        latitude: position.latitude,
        longitude: position.longitude,
        accuracy: position.accuracy ?? Number.NaN,
      },
      problem: null,
    };
  } catch (error) {
    return {
      step: 'ready',
      location: null,
      problem: error instanceof Error && error.message === 'timeout' ? 'timeout' : 'unavailable',
    };
  } finally {
    clearTimeout(timer);
  }
}

/** The SMS body and link for a ready share. */
export function sosMessage(state: ShareState, reference: string | null, lang: Lang) {
  if (state.step !== 'ready') return null;
  const body = buildSosMessage({ location: state.location, reference, lang });
  return { body, href: smsHref(body) };
}

/**
 * The trip SOS is about: one under way, else the next to start (Vientiane calendar dates),
 * as the web's trip focus does for its SOS screen. Ended trips are not shown.
 */
export function currentTrip(trips: readonly Trip[], today: string): Trip | null {
  const dated = trips.filter(
    (t) => /^\d{4}-\d{2}-\d{2}$/.test(t.startDate) && /^\d{4}-\d{2}-\d{2}$/.test(t.endDate),
  );
  const during = dated
    .filter((t) => t.startDate <= today && today <= t.endDate)
    .sort((a, b) => a.endDate.localeCompare(b.endDate))[0];
  if (during) return during;
  return (
    dated
      .filter((t) => t.startDate > today)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))[0] ?? null
  );
}
