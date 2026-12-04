// Phase 1 pilot funnel analytics (ADR-032). One list of event names and small, enumerated
// properties shared by the browser helper and the API, so a typo or a new free-text field
// cannot reach the database. Migration 026 repeats the same lists in CHECK constraints.

/** Funnel events a traveller screen may emit. Add a name here and in migration 026 together. */
export const pilotEventNames = [
  'app_opened',
  'trip_started',
  'quote_viewed',
  'payment_started',
  'payment_succeeded_demo',
  'wallet_opened',
  'wallet_opened_offline',
  'sos_opened',
  'hospital_list_opened',
  'help_opened',
] as const;
export type PilotEventName = (typeof pilotEventNames)[number];

/**
 * Allowed properties. Every value is an enum, a boolean or a small bounded integer: no free
 * text, names, document numbers, phone numbers, coordinates or precise timestamps.
 */
export type PilotEventProps = {
  /** Interface language. */
  lang?: 'en' | 'lo';
  /** navigator.onLine when the event happened. */
  online?: boolean;
  /** The app runs as an installed PWA (display-mode: standalone). */
  standalone?: boolean;
  /** Coarse viewport class, never the exact size. */
  viewport?: 'phone' | 'tablet' | 'desktop';
  /** Bottom tab the screen belongs to. */
  tab?: 'home' | 'trips' | 'sos' | 'claims' | 'me';
  /** Number of travellers in a quote or purchase, 1 to 50. */
  travellers?: number;
  /** Whole seconds since app_opened in this page load, 0 to 86400 (task-time measurement). */
  elapsed_s?: number;
};

export const pilotPropKeys = [
  'lang',
  'online',
  'standalone',
  'viewport',
  'tab',
  'travellers',
  'elapsed_s',
] as const;

/** At most this many events in one POST; the client flushes earlier. */
export const pilotBatchMax = 20;
