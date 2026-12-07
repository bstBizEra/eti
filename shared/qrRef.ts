// The short reference printed under every traveller QR (UX test finding 7). It is the
// first 40 bits of SHA-256(token) in Crockford base32: 8 characters, no I, L, O or U, so it
// can be read aloud or typed at a checkpoint. It is derived from the token hash the server
// already stores, carries no personal data, and alone proves nothing: it only finds a row
// on an officer's downloaded list (border_arrivals.qr_ref uses the same derivation).
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Short reference from the token's SHA-256 hex digest. */
export function shortRefFromHash(hashHex: string): string {
  let bits = BigInt('0x' + hashHex.slice(0, 10));
  let out = '';
  for (let i = 0; i < 8; i++) {
    out = ALPHABET[Number(bits & 31n)] + out;
    bits >>= 5n;
  }
  return out;
}

/** Short reference from a QR token (Web Crypto: browser and Node 24). */
export async function shortRefFromToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return shortRefFromHash(hex);
}

/** As printed: two groups of four, e.g. 7K2M-9QXA. */
export const formatShortRef = (ref: string) => `${ref.slice(0, 4)}-${ref.slice(4)}`;

/**
 * A typed short reference, forgiving of case, spaces and the hyphen as printed, and of the
 * look-alike letters Crockford base32 maps (O to 0; I and L to 1). Null when it is not one.
 */
export function parseShortRef(input: string): string | null {
  const text = input
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(text) ? text : null;
}

/** The token-hash prefix (10 lowercase hex digits, 40 bits) a short reference stands for. */
export function hashPrefixFromShortRef(ref: string): string {
  let bits = 0n;
  for (const ch of ref) bits = (bits << 5n) | BigInt(ALPHABET.indexOf(ch));
  return bits.toString(16).padStart(10, '0');
}
