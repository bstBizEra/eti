// Romanises a Lao place name with the BGN/PCGN 1966 system for Lao, the system behind the
// official romanised Lao administrative names in ISO 3166-2:LA (for example ຫຼວງພະບາງ →
// Louangphabang, ຊຽງຂວາງ → Xiangkhouang). Used only by scripts/place-names.ts to generate
// shared/laoPlaceNames.ts (ADR-074); tests/place-names.test.ts checks it against the ISO
// province names. Tone marks are not written. Returns the name with the system's
// diacritics (é è ô); callers may fold them to plain letters.

const initials: Record<string, string> = {
  ກ: 'k',
  ຂ: 'kh',
  ຄ: 'kh',
  ງ: 'ng',
  ຈ: 'ch',
  ສ: 's',
  ຊ: 'x',
  ຍ: 'gn',
  ດ: 'd',
  ຕ: 't',
  ຖ: 'th',
  ທ: 'th',
  ນ: 'n',
  ບ: 'b',
  ປ: 'p',
  ຜ: 'ph',
  ຝ: 'f',
  ພ: 'ph',
  ຟ: 'f',
  ມ: 'm',
  ຢ: 'y',
  ຣ: 'r',
  ລ: 'l',
  ວ: 'v',
  ຫ: 'h',
  ອ: '',
  ຮ: 'h',
  ໜ: 'n',
  ໝ: 'm',
};
const finals: Record<string, string> = {
  ກ: 'k',
  ງ: 'ng',
  ດ: 't',
  ນ: 'n',
  ບ: 'p',
  ມ: 'm',
  ຍ: 'y',
  ວ: 'o',
};
/** After ຫ, these consonants form one sound (ຫ only marks the tone). */
const sonorants = new Set(['ງ', 'ຍ', 'ນ', 'ມ', 'ລ', 'ວ', 'ຣ']);
const preVowels = new Set(['ເ', 'ແ', 'ໂ', 'ໄ', 'ໃ']);
const signs = new Set(['ະ', 'ັ', 'າ', 'ຳ', 'ິ', 'ີ', 'ຶ', 'ື', 'ຸ', 'ູ', 'ົ', 'ໍ', 'ຽ']);
const tones = new Set(['່', '້', '໊', '໋', '໌']);
const isConsonant = (c: string | undefined) => !!c && c in initials;

const laoDigits = '໐໑໒໓໔໕໖໗໘໙';

export function romanizeLao(text: string): string {
  const s = [
    ...text
      .normalize('NFC')
      // ບ. abbreviates ບ້ານ (village) in village names; a doubled vowel sign is a typing slip.
      .replace(/(^|[\s(])ບ\.\s*/g, '$1ບ້ານ ')
      .replace(/([\u0eb1\u0eb4-\u0ebc])\1+/g, '$1')
      .replace(/[່້໊໋໌]/g, '')
      .replace(/ໆ/g, ''),
  ];
  let out = '';
  let i = 0;
  const at = (k: number) => s[k];
  while (i < s.length) {
    const c = at(i);
    if (c === ' ' || c === '-') {
      out += ' ';
      i++;
      continue;
    }
    if (!isConsonant(c) && !preVowels.has(c)) {
      // Village names (ADR-076) carry numbers, letters and brackets: ຫຼັກ 40 → Lak 40,
      // ໂພນງາມ1 → Phonngam 1, ພຽງໂຮມ A. Lao digits become Arabic digits. Anything else is a
      // stray mark or an invisible character and is dropped.
      const kept = laoDigits.indexOf(c) >= 0 ? String(laoDigits.indexOf(c)) : c;
      if (/^[0-9A-Za-z(),./+]$/.test(kept)) {
        const last = out.slice(-1);
        const word = /[0-9A-Za-z]/.test(kept);
        if (
          (word && /\p{L}/u.test(last) && /[0-9]/.test(kept) !== /[0-9]/.test(last)) ||
          (kept === '(' && last && last !== ' ')
        )
          out += ' ';
        out += kept;
      }
      i++;
      continue;
    }
    // 1. Leading vowel.
    let pre = '';
    if (preVowels.has(c)) {
      pre = c;
      i++;
    }
    // 2. Initial consonant (ຫ + sonorant is one sound; subscript ຼ adds l).
    let initial = '';
    // ຫວ is one sound only when a vowel sign follows (ສະຫວັນ Savan); in ຫ້ວຍ the ວ is the
    // vowel (Houay).
    if (at(i) === 'ຫ' && sonorants.has(at(i + 1)) && (at(i + 1) !== 'ວ' || signs.has(at(i + 2)))) {
      initial = initials[at(i + 1)];
      i += 2;
    } else if (isConsonant(at(i))) {
      initial = initials[at(i)];
      i++;
    }
    if (at(i) === 'ຼ') {
      initial = initial === 'h' ? 'l' : initial + 'l';
      i++;
    }
    while (tones.has(at(i))) i++;
    // 3. Vowel.
    let vowel = '';
    const take = (n = 1) => (i += n);
    const next = at(i);
    if (pre === 'ເ') {
      if (next === 'ື' && at(i + 1) === 'ອ') ((vowel = 'ua'), take(2));
      else if ((next === 'ິ' || next === 'ີ' || next === 'ຶ' || next === 'ື') && at(i + 1))
        ((vowel = 'eu'), take());
      else if (next === 'ິ' || next === 'ີ' || next === 'ຶ' || next === 'ື')
        ((vowel = 'eu'), take());
      else if (next === 'ັ' && at(i + 1) === 'ຍ') ((vowel = 'ia'), take(2));
      else if (next === 'ຍ' && !signs.has(at(i + 1))) ((vowel = 'ia'), take());
      else if (next === 'ົ' && at(i + 1) === 'າ') ((vowel = 'ao'), take(2));
      else if (next === 'າ' && at(i + 1) === 'ະ') ((vowel = 'o'), take(2));
      else if (next === 'າ') ((vowel = 'ao'), take());
      else if (next === 'ະ' || next === 'ັ') ((vowel = 'é'), take());
      else vowel = 'é';
    } else if (pre === 'ແ') {
      vowel = 'è';
      if (next === 'ະ' || next === 'ັ') take();
    } else if (pre === 'ໂ') {
      vowel = 'ô';
      if (next === 'ະ') take();
    } else if (pre === 'ໄ' || pre === 'ໃ') {
      vowel = 'ai';
    } else if (next === 'ົ' && at(i + 1) === 'ວ') {
      vowel = 'oua';
      take(2);
      if (at(i) === 'ະ') take();
    } else if (next === 'ື' && at(i + 1) === 'ອ') {
      vowel = 'ua';
      take(2);
    } else if (next === 'ັ' && at(i + 1) === 'ວ') {
      vowel = 'oua';
      take(2);
    } else if (signs.has(next)) {
      vowel =
        {
          ະ: 'a',
          'ັ': 'a',
          າ: 'a',
          ຳ: 'am',
          'ິ': 'i',
          'ີ': 'i',
          'ຶ': 'u',
          'ື': 'u',
          'ຸ': 'ou',
          'ູ': 'ou',
          'ົ': 'ô',
          'ໍ': 'o',
          ຽ: 'ia',
        }[next] ?? '';
      take();
      // ະ ends an open short syllable; ັ and ົ always close on the next consonant.
      if (next === 'ະ') {
        out += initial + vowel;
        continue;
      }
    } else if (next === 'ວ' && (at(i + 1) === 'າ' || at(i + 1) === 'ັ' || at(i + 1) === 'ະ')) {
      vowel = 'oua';
      take(2);
    } else if (next === 'ວ' && isConsonant(at(i + 1)) && at(i + 1) in finals) {
      vowel = 'oua';
      take();
    } else if (next === 'ອ' && !signs.has(at(i + 1))) {
      vowel = 'o';
      take();
    } else if (next === 'ຽ') {
      vowel = 'ia';
      take();
    } else {
      vowel = 'ô'; // inherent vowel of a closed syllable written without a sign
    }
    while (tones.has(at(i))) i++;
    if (vowel === 'am' || vowel === 'ai' || (vowel === 'o' && at(i - 1) === 'ໍ')) {
      out += initial + vowel;
      continue;
    }
    // 4. Final consonant: a final-capable consonant that does not start the next syllable.
    let final = '';
    const f = at(i);
    if (f && f in finals) {
      const after = at(i + 1);
      const startsNext =
        signs.has(after) ||
        tones.has(after) ||
        after === 'ຼ' ||
        // A following ອ or ວ is the vowel of a syllable this consonant starts (ກອງ, ຂວາງ) when a
        // final consonant, the end or (for ວ) າ ັ ະ comes after it; otherwise the ອ/ວ starts the
        // next syllable itself (ວຽງ, ອູ) and this consonant is a final.
        ((after === 'ອ' || after === 'ວ') &&
          f !== 'ວ' &&
          f !== 'ຍ' &&
          (at(i + 2) === undefined ||
            at(i + 2) === ' ' ||
            at(i + 2) in finals ||
            (after === 'ວ' && ['າ', 'ັ', 'ະ'].includes(at(i + 2)))));
      if (!startsNext) {
        final = finals[f];
        i++;
      }
    }
    if (final === 'y') {
      if (vowel === 'a') ((vowel = 'ai'), (final = ''));
      else if (vowel === 'ia') final = '';
    } else if (final === 'o') {
      if (vowel === 'a') ((vowel = 'ao'), (final = ''));
      else if (vowel === 'i') ((vowel = 'iou'), (final = ''));
      else if (vowel === 'ia') ((vowel = 'iao'), (final = ''));
    }
    if (vowel === 'ô' && !final && !pre) vowel = 'o';
    out += initial + vowel + final;
  }
  const words = out.trim().replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
  return words.replace(
    /(^|[\s(])(\p{L})/gu,
    (_, space: string, ch: string) => space + ch.toUpperCase(),
  );
}

/** é è ô → e e o, for display where the plain spelling is used. */
export const foldDiacritics = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '');
