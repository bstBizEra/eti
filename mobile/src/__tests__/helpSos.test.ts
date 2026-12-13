import {
  hasContacts,
  hoursText,
  loadContacts,
  mailLink,
  parseContacts,
  savedContacts,
  setContactsStore,
  telLink,
} from '../contacts';
import { groupByTopic, helpEntries, pick, searchHelp } from '../faq';
import { helpEntries as webEntries } from '../../../src/traveller/helpContent';
import {
  buildSosMessage,
  currentTrip,
  liveAlertOffered,
  readLocation,
  sosMessage,
  type Locator,
} from '../sos';
import { setTokenStore, memoryTokenStore } from '../session';
import type { Trip } from '../trips';

// Help and SOS (ADR-099, ADR-030, ADR-043). Synthetic values only.
let replies: { status: number; body: unknown }[] = [];
let calls: string[] = [];
beforeEach(() => {
  replies = [];
  calls = [];
  setTokenStore(memoryTokenStore());
  global.fetch = jest.fn(async (url: RequestInfo | URL) => {
    calls.push(String(url));
    const reply = replies.shift();
    if (!reply) throw new TypeError('Network request failed');
    return {
      ok: reply.status < 300,
      status: reply.status,
      json: async () => reply.body,
    } as Response;
  }) as typeof fetch;
});

const memoryStore = () => {
  let value: string | null = null;
  return {
    read: async () => value,
    write: async (text: string) => {
      value = text;
    },
  };
};

describe('support contacts', () => {
  const answer = {
    supportHotline: '+856 21 000 000',
    hotlineHours: { en: '24 hours, 7 days', lo: null },
    supportEmail: 'help@example.test',
    messagingNumber: 'call me <b>',
    website: 'http://plain.example.test',
    officeAddress: { en: 'Not shown', lo: null },
    version: 2,
    approvedAt: '2026-12-01T00:00:00Z',
  };

  it('keeps only usable values; unsafe ones become null', () => {
    const c = parseContacts(answer);
    expect(c).toEqual({
      supportHotline: '+856 21 000 000',
      hotlineHours: { en: '24 hours, 7 days', lo: null },
      supportEmail: 'help@example.test',
      messagingNumber: null,
      website: null,
    });
    expect(hoursText(c, 'lo')).toBe('24 hours, 7 days');
    expect(telLink(c.supportHotline!)).toBe('tel:+85621000000');
    expect(mailLink(c.supportEmail!)).toBe('mailto:help@example.test');
    expect(parseContacts({ supportEmail: 'a@b.test?cc=x@y.test' }).supportEmail).toBeNull();
  });

  it('shows nothing until Settings sets a contact', () => {
    const empty = parseContacts({
      supportHotline: null,
      hotlineHours: { en: null, lo: null },
      supportEmail: null,
      messagingNumber: null,
      website: null,
      version: null,
    });
    expect(hasContacts(empty)).toBe(false);
  });

  it('reads the signed-out Settings endpoint, saves it, and falls back offline', async () => {
    const store = memoryStore();
    setContactsStore(store);
    replies.push({ status: 200, body: answer });
    const live = await loadContacts();
    expect(calls[0]).toMatch(/\/api\/v1\/settings\/contacts$/);
    expect(live.source).toBe('live');
    const offline = await loadContacts();
    expect(offline.source).toBe('saved');
    expect(offline.contacts.supportHotline).toBe('+856 21 000 000');
    setContactsStore(memoryStore());
    expect((await savedContacts()).source).toBe('none');
  });
});

describe('help centre', () => {
  it('is the web content itself, not a copy', () => {
    expect(helpEntries).toBe(webEntries);
    expect(helpEntries.length).toBeGreaterThan(5);
  });

  it('searches both languages and groups by topic in order', () => {
    expect(searchHelp('SOS').map((e) => e.id)).toContain('sos-monitored');
    expect(searchHelp('ໂຮງໝໍ').map((e) => e.id)).toContain('hospitals-coverage');
    const groups = groupByTopic(searchHelp(''), 'lo');
    expect(groups[0].topic).toBe(pick(helpEntries[0].topic, 'lo'));
    expect(groups.flatMap((g) => g.entries)).toHaveLength(helpEntries.length);
  });
});

describe('SOS', () => {
  const locator = (over: Partial<Locator> = {}): Locator => ({
    requestPermission: async () => true,
    currentPosition: async () => ({ latitude: 17.9757, longitude: 102.6331, accuracy: 12 }),
    ...over,
  });

  it('never offers a live alert while sos.live_alert is off', () => {
    expect(liveAlertOffered(null)).toBe(false);
    expect(liveAlertOffered({ 'sos.live_alert': false, 'sos.desk': true })).toBe(false);
  });

  it('reads the location once and prepares the web SMS text', async () => {
    const ready = await readLocation(locator());
    expect(ready.problem).toBeNull();
    const msg = sosMessage(ready, 'ET-2026-ABCD1234', 'en')!;
    expect(msg.body).toBe(
      buildSosMessage({ location: ready.location, reference: 'ET-2026-ABCD1234', lang: 'en' }),
    );
    expect(msg.body).toContain('17.97570,102.63310');
    expect(msg.body).toContain('eTravel does not receive or watch this message.');
    expect(msg.href.startsWith('sms:?&body=')).toBe(true);
    expect(sosMessage({ step: 'idle' }, null, 'en')).toBeNull();
  });

  it('still prepares a message without a location when it cannot be read', async () => {
    const denied = await readLocation(locator({ requestPermission: async () => false }));
    expect(denied).toEqual({ step: 'ready', location: null, problem: 'denied' });
    expect(sosMessage(denied, null, 'lo')!.body).toContain(
      'ໂທລະສັບຂອງຂ້ອຍບໍ່ສາມາດແບ່ງປັນທີ່ຢູ່ໄດ້.',
    );
    const slow = await readLocation(
      locator({ currentPosition: () => new Promise(() => undefined) }),
      10,
    );
    expect(slow.problem).toBe('timeout');
    const broken = await readLocation(
      locator({ currentPosition: async () => Promise.reject(new Error('off')) }),
    );
    expect(broken.problem).toBe('unavailable');
    const none = await readLocation(
      locator({ requestPermission: async () => Promise.reject(new Error('no module')) }),
    );
    expect(none.problem).toBe('unsupported');
  });

  it('picks the trip under way, else the next one, never an ended one', () => {
    const trip = (id: string, startDate: string, endDate: string, kind: Trip['kind'] = 'group') =>
      ({ id, reference: id, kind, startDate, endDate }) as Trip;
    const trips = [
      trip('ended', '2026-11-01', '2026-11-05'),
      trip('next', '2026-12-20', '2026-12-24'),
      trip('now', '2026-12-10', '2026-12-15', 'individual'),
    ];
    expect(currentTrip(trips, '2026-12-13')?.id).toBe('now');
    expect(currentTrip(trips, '2026-12-16')?.id).toBe('next');
    expect(currentTrip(trips, '2027-01-01')).toBeNull();
  });
});
