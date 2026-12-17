// Trip-date rules shared by the API, the web and the phone app. No imports, so the
// phone app can use it without bundling zod.

/** Today's date in Vientiane (UTC+7, no daylight saving), as YYYY-MM-DD. */
export const vientianeToday = (now = new Date()) =>
  new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

/** A YYYY-MM-DD date moved by whole days. */
export const addDays = (day: string, days: number) =>
  new Date(Date.parse(day + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);

export const pastStartMessage = 'Cover cannot start in the past. Choose today or a later date.';

/**
 * Requested cover may start today (Vientiane date) but never earlier. An insurance
 * application is checked against this before it is submitted, so cover is never bought
 * for a trip that has already begun. TeleTour and review checks do not use it, because a
 * running tour can still be amended.
 */
export const startDateErrors = (startDate: string, today: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(startDate) && startDate < today
    ? [{ path: 'startDate', message: pastStartMessage }]
    : [];

/**
 * Days a new trip covers until the person changes the end date (M7, ADR-101). Admin Settings
 * (service times, `defaultTripDays`) holds the live value; this is the default until approved.
 */
export const defaultTripDays = 5;

/** The last day of a trip of `days` days that starts on `start`. */
export const tripEnd = (start: string, days: number) =>
  addDays(start, Math.max(1, Math.round(days)) - 1);

/** The end date after the start moved: kept, unless it would fall before the new start. */
export const endAfterStartMove = (start: string, end: string, days: number) =>
  start && (!end || end < start) ? tripEnd(start, days) : end;
