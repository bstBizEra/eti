import type { Me } from './lib';

/**
 * True only when the server resolved this flag on for the signed-in actor (ADR-021).
 * Unknown keys, a missing flag map and a signed-out user all read as off.
 */
export function isEnabled(me: Pick<Me, 'flags'> | null | undefined, key: string): boolean {
  const flags = me?.flags;
  return !!flags && Object.hasOwn(flags, key) && flags[key] === true;
}
