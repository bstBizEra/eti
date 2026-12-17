// Phone numbers for one-time-code sign-in (data-input review M5, ADR-101). People in Laos dial
// 020 or 030 numbers; the server sends to E.164. These helpers turn what a person types into
// E.164 with the country code chosen beside the field (default from Admin Settings, +856).

/** Dial codes offered first: Laos and its neighbours, then common visitor countries. */
export const dialCodes = [
  { code: '+856', country: 'Laos' },
  { code: '+66', country: 'Thailand' },
  { code: '+84', country: 'Vietnam' },
  { code: '+86', country: 'China' },
  { code: '+855', country: 'Cambodia' },
  { code: '+95', country: 'Myanmar' },
  { code: '+82', country: 'South Korea' },
  { code: '+81', country: 'Japan' },
  { code: '+65', country: 'Singapore' },
  { code: '+60', country: 'Malaysia' },
  { code: '+61', country: 'Australia' },
  { code: '+44', country: 'United Kingdom' },
  { code: '+33', country: 'France' },
  { code: '+49', country: 'Germany' },
  { code: '+1', country: 'United States / Canada' },
] as const;

export const defaultDialCode = '+856';
export const dialCodePattern = /^\+[1-9]\d{0,3}$/;

const compact = (value: string) => value.replace(/[\s().-]/g, '');

/**
 * E.164 for a Lao number in any common local form (`020 5555 1234`, `85620…`, `+85620…`),
 * or the number itself when it already starts with + and has 8 to 15 digits; else null.
 */
export function e164(value: string): string | null {
  const c = compact(value);
  if (/^\+[1-9]\d{7,14}$/.test(c)) return c;
  if (/^0(20\d{8}|30\d{7})$/.test(c)) return '+856' + c.slice(1);
  if (/^856(20\d{8}|30\d{7})$/.test(c)) return '+' + c;
  return null;
}

/**
 * What a person typed, with the dial code chosen beside the field, as E.164 to send. A number
 * typed with + or 00 keeps its own country code; a leading trunk 0 is dropped; a number that
 * already starts with the dial code's digits is not given them twice. The server still checks
 * the result.
 */
export function phoneToE164(value: string, dialCode: string = defaultDialCode): string {
  const c = compact(value);
  if (!c) return '';
  if (c.startsWith('+')) return c;
  if (c.startsWith('00')) return '+' + c.slice(2);
  const cc = dialCodePattern.test(dialCode) ? dialCode.slice(1) : defaultDialCode.slice(1);
  const lao = cc === '856' ? e164(c) : null;
  if (lao) return lao;
  if (c.startsWith(cc) && c.length >= cc.length + 8) return '+' + c;
  return '+' + cc + c.replace(/^0+/, '');
}
