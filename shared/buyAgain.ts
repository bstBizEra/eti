import type { Application } from './contracts.js';
import { addDays, defaultTripDays, tripEnd, tripLength } from './tripDates.js';

/**
 * "Buy again" (scenario gap G9): a new draft for an earlier individual trip. Destination,
 * entry and exit points and the travellers are copied; the dates move to tomorrow in
 * Vientiane with the same trip length. Nothing else carries over: no quote, payment,
 * ePolicy or QR, and each traveller's membership id is dropped so the new trip gets its own.
 */
export function buyAgainApplication(previous: Application, today: string): Application {
  const startDate = addDays(today, 1);
  const days = tripLength(previous.startDate, previous.endDate) ?? defaultTripDays;
  return {
    kind: 'individual',
    destination: previous.destination,
    ...(previous.destinationPlace ? { destinationPlace: previous.destinationPlace } : {}),
    ...(previous.entryPoint ? { entryPoint: previous.entryPoint } : {}),
    ...(previous.exitPoint ? { exitPoint: previous.exitPoint } : {}),
    ...(previous.entryBorder ? { entryBorder: previous.entryBorder } : {}),
    ...(previous.exitBorder ? { exitBorder: previous.exitBorder } : {}),
    startDate,
    endDate: tripEnd(startDate, days),
    travellers: previous.travellers.map(({ membershipId: _membershipId, ...person }) => person),
    itinerary: [],
  };
}
