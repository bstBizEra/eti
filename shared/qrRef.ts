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
