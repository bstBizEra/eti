import { isIP } from 'node:net';
import type { Request } from 'express';

/**
 * The address a per-client rate limit counts (ADR-093, S1 of the 13 December retest).
 *
 * - `header`: a client-IP header that the trusted edge sets and overwrites, such as
 *   DigitalOcean App Platform's `do-connecting-ip`. It is read only when the operator names it
 *   (CLIENT_IP_HEADER, which also needs TRUST_PROXY_HOPS above 0), because a visitor can send
 *   any header to an API that is not behind that edge. A missing or malformed value falls
 *   back to `req.ip` (Express `trust proxy`).
 * - IPv4-mapped IPv6 (`::ffff:203.0.113.7`) counts as the IPv4 address.
 * - IPv6 counts per /64: one subscriber line usually holds a whole /64, so a bucket per
 *   /128 would let a single client rotate addresses past the limit.
 */
export function clientAddress(req: Request, header?: string): string {
  let raw: string | undefined;
  if (header) {
    const value = req.headers[header];
    const first = (Array.isArray(value) ? value[0] : value)?.split(',')[0]?.trim();
    if (first && isIP(first)) raw = first;
  }
  return limitKey(raw ?? req.ip ?? '');
}

/** Normalises an address to the key a limit counts; '' or junk becomes 'unknown'. */
export function limitKey(address: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];
  const kind = isIP(address);
  if (kind === 4) return address;
  if (kind !== 6) return 'unknown';
  const groups = expandIpv6(address.split('%')[0]);
  return groups ? `${groups.slice(0, 4).join(':')}::/64` : 'unknown';
}

/** Eight lower-case, unpadded hex groups, or undefined when the text is not plain IPv6. */
function expandIpv6(address: string): string[] | undefined {
  let text = address.toLowerCase();
  // A trailing dotted IPv4 part (for example ::1.2.3.4) becomes two hex groups.
  const dotted = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted[1].split('.').map(Number);
    text =
      text.slice(0, -dotted[1].length) +
      `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return undefined;
  return groups.map((g) => parseInt(g, 16).toString(16));
}
