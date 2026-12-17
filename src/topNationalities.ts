// Nationalities listed first in country pickers (ADR-102, L7), apart from the other reference
// lists so the first page load carries no bank or reason defaults.
import { COMMON_COUNTRIES } from '../shared/countries';
import { shared } from './sharedFetch';

/**
 * Only the nationalities listed first, for country pickers that are part of the first page
 * load: no bank or reason defaults in that bundle, and the request waits for the page load.
 */
export const useTopNationalities: () => readonly string[] = shared<readonly string[]>(
  '/settings/reference-lists',
  (b) => {
    const codes = (b as { topNationalities?: unknown }).topNationalities;
    return Array.isArray(codes) && codes.length ? (codes as string[]) : COMMON_COUNTRIES;
  },
  COMMON_COUNTRIES,
  'etravel.topNationalities',
  true,
);
