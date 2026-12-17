// Payout banks, nationalities listed first and claim reasons (ADR-102): Settings, else the
// defaults. Kept on the device so pickers still show the last approved list offline.
import { defaultReferenceLists, type ReferenceLists } from '../shared/referenceLists';
import { shared } from './sharedFetch';

export const useReferenceLists: () => ReferenceLists = shared<ReferenceLists>(
  '/settings/reference-lists',
  (b) => b as ReferenceLists,
  defaultReferenceLists,
  'etravel.referenceLists',
);
