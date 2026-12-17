import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tripBody } from '../buy';
import { addDays, clampDate, composeDate, dateParts, daysInMonth } from '../dates';
import {
  checkpointOptions,
  countryOptions,
  destinationPlace,
  destinationText,
  districtOptions,
  entryBorder,
  entryText,
  laoReference,
  provinceOptions,
} from '../places';

const web = (file: string) =>
  JSON.parse(readFileSync(join(__dirname, '../../../public/reference', file), 'utf8'));

describe('Lao place and checkpoint pickers (data-input review H2)', () => {
  it('matches the web catalogs, so the API accepts the references', () => {
    const places = web('lao-places.json');
    const borders = web('border-access.json');
    // Fails after a catalog update until `node mobile/scripts/lao-reference.mjs` is run.
    expect(laoReference.placesVersion).toBe(places.version);
    expect(laoReference.bordersVersion).toBe(borders.version);
    expect(laoReference.provinces.map((p) => p.id)).toEqual(
      places.provinces.map((p: { pid: number }) => p.pid),
    );
    expect(laoReference.districts.map((d) => [d.id, d.pid, d.en])).toEqual(
      places.districts.map((d: { did: number; pid: number; name_en: string }) => [
        d.did,
        d.pid,
        d.name_en,
      ]),
    );
    expect(laoReference.checkpoints.map((c) => c.id)).toEqual(
      borders.checkpoints.map((c: { id: number }) => c.id),
    );
  });

  it('builds the destination and entry the web stores', () => {
    expect(provinceOptions('en')).toHaveLength(laoReference.provinces.length);
    const capital = laoReference.provinces.find((p) => p.id === 1)!;
    const districts = districtOptions('1', 'en');
    expect(districts.length).toBeGreaterThan(0);
    const place = destinationPlace('1', districts[0].value)!;
    expect(place.catalogVersion).toBe(laoReference.placesVersion);
    expect(place.province).toEqual({ id: '1', lo: capital.lo, en: capital.en });
    expect(destinationText(place)).toContain(', ');
    // A district of another province is not a valid pair.
    expect(destinationPlace('2', districts[0].value)).toBeUndefined();

    const wattay = checkpointOptions('en').find((o) => o.value === '4')!;
    expect(wattay.label).toMatch(/Wattay/i);
    const border = entryBorder('4')!;
    expect(border).toMatchObject({ id: '4', catalogVersion: laoReference.bordersVersion });
    expect(entryText(border)).toBe(wattay.label);

    expect(
      tripBody({
        destination: destinationText(place),
        destinationPlace: place,
        entryPoint: entryText(border),
        entryBorder: border,
        startDate: '2026-12-20',
        endDate: '2026-12-21',
      }),
    ).toEqual({
      kind: 'individual',
      destination: destinationText(place),
      destinationPlace: place,
      entryPoint: entryText(border),
      entryBorder: border,
      startDate: '2026-12-20',
      endDate: '2026-12-21',
      travellers: [],
      itinerary: [],
    });
  });

  it('lists Laos and its neighbours first, named in both languages', () => {
    const en = countryOptions('en');
    expect(en.slice(0, 6).map((o) => o.value)).toEqual(['LA', 'TH', 'VN', 'CN', 'KH', 'MM']);
    expect(en[0].label).toBe('Laos (LA)');
    expect(countryOptions('lo')[1].label).toBe('ໄທ (TH)');
    expect(new Set(en.map((o) => o.value)).size).toBe(en.length);
  });

  it('lists the Settings nationalities first, once each (L7)', () => {
    const en = countryOptions('en', ['KR', 'LA', 'XX']);
    expect(en.slice(0, 2).map((o) => o.value)).toEqual(['KR', 'LA']);
    expect(en.filter((o) => o.value === 'LA')).toHaveLength(1);
    expect(en.some((o) => o.value === 'XX')).toBe(false);
  });
});

describe('date picker rules (H3)', () => {
  it('composes valid days and keeps them in range', () => {
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(composeDate(2027, 2, 31)).toBe('2027-02-28');
    expect(dateParts('2027-02-30')).toBeNull();
    expect(dateParts('2027-02-03')).toEqual({ year: 2027, month: 2, day: 3 });
    expect(clampDate('2026-12-01', '2026-12-13', '2027-01-01')).toBe('2026-12-13');
    expect(clampDate('2027-06-01', '2026-12-13', '2027-01-01')).toBe('2027-01-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});
