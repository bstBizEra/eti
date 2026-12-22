import { isEnabled } from './flags';
import type { Me } from './lib';

/** Shown in place of claims while `claims` is off, in the traveller app and on the desk. */
export const claimsUnavailable =
  'Claims cannot be submitted here yet. If you hold a real policy, follow the verified claims instructions from its insurer.';

export const supportOn = (me: Me) => isEnabled(me, 'support.desk');
