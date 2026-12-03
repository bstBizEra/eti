import test from 'node:test';
import assert from 'node:assert/strict';
import { alpha3ToAlpha2, checkDigit, normaliseMrz, parseMrz } from '../shared/mrz.js';
import { COUNTRY_CODES } from '../src/countries.js';

// ICAO Doc 9303 Part 4 specimen (Utopia is a fictional state). No real passport data.
const L1 = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<';
const L2 = 'L898902C36UTO7408122F1204159ZE184226B<<<<<10';
const today = new Date('2026-12-03T00:00:00Z');

/** Builds a synthetic line 2 with correct check digits, for variants of the specimen. */
function line2(doc: string, nat: string, birth: string, sex: string, expiry: string, opt: string) {
  const d = doc.padEnd(9, '<'),
    o = opt.padEnd(14, '<');
  const body =
    d +
    checkDigit(d) +
    nat.padEnd(3, '<') +
    birth +
    checkDigit(birth) +
    sex +
    expiry +
    checkDigit(expiry) +
    o +
    checkDigit(o);
  const composite = body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43);
  return body + checkDigit(composite);
}

test('the ICAO specimen parses with every check digit valid', () => {
  assert.equal(L1.length, 44);
  assert.equal(L2.length, 44);
  const result = parseMrz(`${L1}\n${L2}`, today);
  assert.ok(result.ok, JSON.stringify(result));
  assert.deepEqual(result.passport, {
    documentType: 'P',
    issuingState: 'UTO',
    surname: 'ERIKSSON',
    givenNames: 'ANNA MARIA',
    name: 'Anna Maria Eriksson',
    documentNumber: 'L898902C3',
    nationalityCode: 'UTO',
    // Utopia has no ISO code, so the form must ask the user.
    nationality: null,
    birthDate: '1974-08-12',
    expiryDate: '2012-04-15',
    sex: 'F',
    expired: true,
  });
});

test('check digits follow the 7-3-1 rule with filler as zero', () => {
  assert.equal(checkDigit('L898902C3'), '6');
  assert.equal(checkDigit('740812'), '2');
  assert.equal(checkDigit('120415'), '9');
  assert.equal(checkDigit('ZE184226B<<<<<'), '1');
  assert.equal(checkDigit('<<<<<<<<<<<<<<'), '0');
});

test('each bad check digit is reported by name', () => {
  const swap = (at: number, digit: string) => L2.slice(0, at) + digit + L2.slice(at + 1);
  const errors = (l2: string) => {
    const r = parseMrz([L1, l2], today);
    assert.equal(r.ok, false);
    return r.ok ? [] : r.errors;
  };
  assert.ok(errors(swap(9, '5')).includes('DOCUMENT_CHECK'));
  assert.ok(errors(swap(19, '3')).includes('BIRTH_CHECK'));
  assert.ok(errors(swap(27, '1')).includes('EXPIRY_CHECK'));
  assert.ok(errors(swap(42, '2')).includes('OPTIONAL_CHECK'));
  assert.deepEqual(errors(swap(43, '1')), ['COMPOSITE_CHECK']);
  // A changed document number with its own digit fixed still breaks the composite.
  const tampered = 'L898902C4' + checkDigit('L898902C4') + L2.slice(10);
  assert.deepEqual(errors(tampered), ['COMPOSITE_CHECK']);
});

test('wrong length, wrong characters and non-passport documents are refused', () => {
  assert.deepEqual(parseMrz([L1.slice(1), L2], today), { ok: false, errors: ['LENGTH'] });
  assert.deepEqual(parseMrz([L1, L2 + '<'], today), { ok: false, errors: ['LENGTH'] });
  assert.deepEqual(parseMrz(L1, today), { ok: false, errors: ['LENGTH'] });
  assert.deepEqual(parseMrz('', today), { ok: false, errors: ['LENGTH'] });
  assert.deepEqual(parseMrz([L1.replace('<<ANNA', '<-ANNA'), L2], today), {
    ok: false,
    errors: ['CHARACTERS'],
  });
  assert.deepEqual(parseMrz(['I' + L1.slice(1), L2], today), {
    ok: false,
    errors: ['NOT_PASSPORT'],
  });
});

test('typed input is normalised: spaces, lower case, one 88-character line', () => {
  const spaced = `  ${L1.toLowerCase().replace(/(.{11})/g, '$1 ')}\r\n${L2.replace(/(.{4})/g, '$1 ')} `;
  assert.ok(parseMrz(spaced, today).ok);
  assert.ok(parseMrz(L1 + L2, today).ok);
  assert.deepEqual(normaliseMrz(['', '']), null);
});

test('filler handling: all-filler optional data, single names and name padding', () => {
  const l1 = 'P<UTOSPECIMEN<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<';
  const l2 = line2('TEST12345', 'UTO', '900101', 'X', '300101', '');
  const result = parseMrz([l1, l2], today);
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(result.passport.surname, 'SPECIMEN');
  assert.equal(result.passport.givenNames, '');
  assert.equal(result.passport.name, 'Specimen');
  assert.equal(result.passport.sex, 'X');
  assert.equal(result.passport.expired, false);
  assert.equal(result.passport.birthDate, '1990-01-01');
  // '<' is also accepted as the check digit of an all-filler optional field.
  const lt = l2.slice(0, 42) + '<' + l2[43];
  assert.ok(parseMrz([l1, lt], today).ok);
  // A short document number is padded with filler and returned without it.
  const short = line2('AB123', 'UTO', '900101', 'M', '300101', '');
  const r2 = parseMrz([l1, short], today);
  assert.ok(r2.ok);
  assert.equal(r2.passport.documentNumber, 'AB123');
});

test('dates: impossible calendar dates and future births fail; centuries are windowed', () => {
  const l1 = 'P<UTOSPECIMEN<<TEST<<<<<<<<<<<<<<<<<<<<<<<<<';
  const bad = parseMrz([l1, line2('TEST12345', 'UTO', '900231', 'F', '300101', '')], today);
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok && bad.errors.includes('BIRTH_DATE'));
  const child = parseMrz([l1, line2('TEST12345', 'UTO', '200101', 'F', '300101', '')], today);
  assert.ok(child.ok && child.passport.birthDate === '2020-01-01');
  const elder = parseMrz([l1, line2('TEST12345', 'UTO', '400101', 'F', '300101', '')], today);
  assert.ok(elder.ok && elder.passport.birthDate === '1940-01-01');
});

test('nationality maps ICAO codes to the app country list, otherwise null', () => {
  const l1 = 'P<UTOSPECIMEN<<TEST<<<<<<<<<<<<<<<<<<<<<<<<<';
  const nat = (code: string) => {
    const r = parseMrz([l1, line2('TEST12345', code, '900101', 'F', '300101', '')], today);
    assert.ok(r.ok, code);
    return r.passport.nationality;
  };
  assert.equal(nat('LAO'), 'LA');
  assert.equal(nat('THA'), 'TH');
  assert.equal(nat('D'), 'DE');
  assert.equal(nat('GBN'), 'GB');
  assert.equal(nat('UTO'), null);
  assert.equal(nat('XXA'), null);
  // Every app country has exactly one ISO alpha-3 code in the table, and nothing else.
  const icaoOnly = new Set(['D', 'GBD', 'GBN', 'GBO', 'GBP', 'GBS']);
  const iso = [...alpha3ToAlpha2.entries()].filter(([a3]) => !icaoOnly.has(a3));
  assert.deepEqual(iso.map(([, a2]) => a2).sort(), [...COUNTRY_CODES].sort());
});
