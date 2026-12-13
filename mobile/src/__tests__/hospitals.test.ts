import { memoryTokenStore, setTokenStore } from '../session';
import {
  hospitalHours,
  hospitalPlace,
  loadHospitals,
  parseHospitals,
  savedHospitals,
  setHospitalStore,
  sortHospitals,
} from '../hospitals';
import { walletDirectory } from '../walletCache';
import { Paths } from 'expo-file-system';
import config from '../../app.config';

// M2: hospitals and clinics on the phone. The directory comes from the same API as the web
// finder, is saved for offline use with its date, and only allow-listed fields are kept.
// Synthetic directory rows only.
const row = (over: Record<string, unknown> = {}) => ({
  id: 'f1',
  nameEn: 'Synthetic Capital Hospital (sample)',
  nameLo: 'ໂຮງໝໍນະຄອນຫຼວງ (ຕົວຢ່າງ)',
  kind: 'hospital',
  province: { id: '1', en: 'Vientiane capital', lo: 'ນະຄອນຫລວງວຽງຈັນ' },
  district: { id: '101', en: 'Chanthabuly', lo: 'ຈັນທະບູລີ' },
  address: 'Synthetic road 1',
  phone: '+856 21 000 000',
  openingHours: 'Open every day, 24 hours',
  openingHoursLo: '',
  emergency24h: true,
  latitude: 17.96,
  longitude: 102.61,
  insurerNetworks: ['x'],
  source: 'Synthetic',
  verifiedOn: null,
  active: true,
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

let reply: { status: number; body: unknown } | 'offline';
let saved: string | null;

beforeEach(() => {
  saved = null;
  setTokenStore(memoryTokenStore());
  setHospitalStore({
    read: async () => saved,
    write: async (text) => {
      saved = text;
    },
  });
  global.fetch = jest.fn(async (url: RequestInfo | URL) => {
    expect(String(url)).toBe('http://localhost:4180/api/v1/facilities');
    if (reply === 'offline') throw new TypeError('Network request failed');
    const { status, body } = reply;
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
  }) as typeof fetch;
});

describe('hospitals and clinics', () => {
  it('shows the current directory, saves it with its date and opens it offline', async () => {
    reply = { status: 200, body: { items: [row()] } };
    const live = await loadHospitals(() => new Date('2026-12-12T08:00:00.000Z'));
    expect(live.source).toBe('live');
    expect(live.list?.items).toHaveLength(1);
    // Only the fields the screen shows are kept.
    expect(Object.keys(JSON.parse(saved!).items[0]).sort()).toEqual(
      [
        'address',
        'districtEn',
        'districtLo',
        'emergency24h',
        'id',
        'kind',
        'nameEn',
        'nameLo',
        'openingHours',
        'openingHoursLo',
        'phone',
        'provinceEn',
        'provinceLo',
      ].sort(),
    );
    reply = 'offline';
    const offline = await loadHospitals();
    expect(offline.source).toBe('saved');
    expect(offline.list?.savedAt).toBe('2026-12-12T08:00:00.000Z');
    expect(await savedHospitals()).toEqual(offline.list);
  });

  it('says so when nothing was ever saved and the server cannot be reached', async () => {
    reply = 'offline';
    expect(await loadHospitals()).toEqual({ list: null, source: 'none' });
    reply = { status: 500, body: {} };
    expect((await loadHospitals()).source).toBe('none');
  });

  it('drops hidden, incomplete or odd rows and never passes a bad phone number on', () => {
    const items = parseHospitals({
      items: [
        row(),
        row({ id: 'f2', active: false }),
        row({ id: 'f3', nameLo: undefined }),
        row({ id: 'f4', kind: 'pharmacy' }),
        row({ id: 'f5', phone: 'javascript:alert(1)' }),
      ],
    });
    expect(items?.map((h) => h.id)).toEqual(['f1', 'f5']);
    expect(items?.[1].phone).toBeNull();
    expect(parseHospitals({ items: 'x' })).toBeNull();
    expect(parseHospitals(null)).toBeNull();
  });

  it('reads hours and places in the chosen language, with the other line standing in', () => {
    const [h] = parseHospitals({ items: [row()] })!;
    expect(hospitalHours(h, 'lo')).toBe('Open every day, 24 hours');
    const [lao] = parseHospitals({ items: [row({ openingHoursLo: 'ເປີດທຸກມື້' })] })!;
    expect(hospitalHours(lao, 'lo')).toBe('ເປີດທຸກມື້');
    expect(hospitalHours(lao, 'en')).toBe('Open every day, 24 hours');
    expect(hospitalPlace(h, 'lo')).toBe('ຈັນທະບູລີ, ນະຄອນຫລວງວຽງຈັນ');
  });

  it('lists 24-hour emergency first, then by province and name', () => {
    const items = parseHospitals({
      items: [
        row({ id: 'a', nameEn: 'B clinic', kind: 'clinic', emergency24h: false }),
        row({ id: 'b', nameEn: 'A clinic', kind: 'clinic', emergency24h: false }),
        row({ id: 'c', nameEn: 'Z hospital' }),
      ],
    })!;
    expect(sortHospitals(items, 'en').map((h) => h.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('wallet backup exclusion', () => {
  it('keeps the wallet in Caches on iOS (never backed up) and in Documents on Android', () => {
    expect(walletDirectory('ios').uri).toBe(Paths.cache.uri);
    expect(walletDirectory('android').uri).toBe(Paths.document.uri);
    expect(Paths.cache.uri).not.toBe(Paths.document.uri);
  });

  it('turns Android Auto Backup off for the whole app', () => {
    expect(config.android?.allowBackup).toBe(false);
  });
});
