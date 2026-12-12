import { emergencyNumbers as bundled } from '../../../shared/emergencyNumbers';
import { memoryTokenStore, setTokenStore } from '../session';
import { loadNumbers, parseNumbers, savedNumbers, setNumbersStore } from '../emergencyNumbers';

// N5 (12 Dec 2026 UX test): Help & SOS reads the numbers from admin Settings through the
// public API, keeps the last good list for offline use, and uses the bundled list only when
// it has nothing else. Synthetic values only.
const settingsList = {
  version: 3,
  numbers: [
    {
      id: 'police',
      number: '1191',
      label: { en: 'Police', lo: 'ຕຳຫຼວດ' },
      status: 'unconfirmed',
      source: 'x',
    },
    {
      id: 'fire',
      number: '1190',
      label: { en: 'Fire', lo: 'ດັບເພີງ' },
      status: 'unconfirmed',
      source: 'x',
    },
    {
      id: 'ambulance',
      number: '1999',
      label: { en: 'Ambulance', lo: 'ລົດໂຮງໝໍ' },
      status: 'confirmed',
      source: 'MoPS notice (synthetic)',
    },
  ],
};
let reply: { status: number; body: unknown } | 'offline';
let saved: string | null;

beforeEach(() => {
  saved = null;
  setTokenStore(memoryTokenStore());
  setNumbersStore({
    read: async () => saved,
    write: async (text) => {
      saved = text;
    },
  });
  global.fetch = jest.fn(async (url: RequestInfo | URL) => {
    expect(String(url)).toBe('http://localhost:4180/api/v1/settings/emergency-numbers');
    if (reply === 'offline') throw new TypeError('Network request failed');
    const { status, body } = reply;
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
  }) as typeof fetch;
});

describe('emergency numbers from Settings', () => {
  it('shows the Settings list and saves it for offline use', async () => {
    reply = { status: 200, body: settingsList };
    const live = await loadNumbers();
    expect(live.source).toBe('live');
    expect(live.numbers.find((n) => n.id === 'ambulance')?.number).toBe('1999');
    expect(live.numbers.find((n) => n.id === 'ambulance')?.status).toBe('confirmed');
    // Offline later: the saved list, not the bundled one.
    reply = 'offline';
    const offline = await loadNumbers();
    expect(offline.source).toBe('saved');
    expect(offline.numbers.find((n) => n.id === 'ambulance')?.number).toBe('1999');
  });

  it('uses the bundled list only on a first run with no network or a bad answer', async () => {
    reply = 'offline';
    expect(await loadNumbers()).toEqual({ numbers: bundled, source: 'bundled' });
    reply = { status: 500, body: {} };
    expect((await loadNumbers()).source).toBe('bundled');
    expect(await savedNumbers()).toEqual({ numbers: bundled, source: 'bundled' });
  });

  it('a malformed answer never replaces a good saved list', async () => {
    reply = { status: 200, body: settingsList };
    await loadNumbers();
    const good = saved;
    reply = { status: 200, body: { numbers: [settingsList.numbers[0]] } };
    const after = await loadNumbers();
    expect(after.source).toBe('saved');
    expect(saved).toBe(good);
  });

  it('rejects lists missing a core service, duplicates, bad digits or unknown services', () => {
    const [police, fire, ambulance] = settingsList.numbers;
    expect(parseNumbers({ numbers: [police, fire] })).toBeNull();
    expect(parseNumbers({ numbers: [police, fire, fire] })).toBeNull();
    expect(
      parseNumbers({ numbers: [police, fire, { ...ambulance, number: 'javascript:1' }] }),
    ).toBeNull();
    expect(parseNumbers({ numbers: [police, fire, { ...ambulance, id: 'other' }] })).toBeNull();
    expect(parseNumbers({ numbers: [police, fire, { ...ambulance, status: 'maybe' }] })).toBeNull();
    expect(parseNumbers(null)).toBeNull();
    expect(parseNumbers({ numbers: [police, fire, ambulance] })).toHaveLength(3);
  });
});
