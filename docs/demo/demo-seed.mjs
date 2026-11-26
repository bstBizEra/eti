// Creates a clean set of synthetic demonstration cases on the local dev stack (http://127.0.0.1:5180).
// Synthetic only: no real payment, insurer, ministry or coverage record is created.
// Usage: node docs/demo/demo-seed.mjs   (dev servers must be running)
import { request } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const BASE = process.env.DEMO_BASE ?? 'http://127.0.0.1:5180';
const USERS = {
  mali: '00000000-0000-4000-8000-000000000001',
  sone: '00000000-0000-4000-8000-000000000002',
  noy: '00000000-0000-4000-8000-000000000003',
  kham: '00000000-0000-4000-8000-000000000004',
};

async function login(userId) {
  const ctx = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const r = await ctx.post('/api/v1/auth/dev', { data: { userId } });
  if (!r.ok()) throw new Error(`login ${userId}: ${r.status()} ${await r.text()}`);
  const me = await (await ctx.get('/api/v1/me')).json();
  const call = async (method, path, data) => {
    const res = await ctx.fetch('/api/v1' + path, {
      method,
      data,
      headers: { 'X-CSRF-Token': me.csrf },
    });
    const text = await res.text();
    if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  return { ctx, call };
}

const days = (start, n) =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10),
  );

function groupDraft(destination, start, n, travellers) {
  const dates = days(start, n);
  return {
    kind: 'group',
    destination,
    startDate: dates[0],
    endDate: dates.at(-1),
    entryPoint: 'Wattay International Airport',
    travellers,
    itinerary: dates.map((date, i) => ({
      date,
      route: ['Vientiane city tour', 'Vientiane to Vang Vieng', 'Vang Vieng to Luang Prabang', 'Luang Prabang heritage walk'][i % 4],
      meals: 'Breakfast, lunch',
      stay: 'Synthetic Riverside Guesthouse',
      shopping: 'None',
    })),
    companyLicence: { number: 'DEMO-COMPANY-001', expiresOn: '2027-12-31' },
    guideLicence: { number: 'DEMO-GUIDE-001', expiresOn: '2027-12-31' },
    vehicleLicence: { number: 'DEMO-VAN-001', expiresOn: '2027-12-31', capacity: 15 },
  };
}

const roster = (prefix, names) =>
  names.map((name, i) => ({
    name,
    nationality: ['TH', 'VN', 'FR', 'JP', 'KR', 'AU'][i % 6],
    birthDate: `19${70 + i * 3}-0${(i % 9) + 1}-15`,
    documentNumber: `DEMO-${prefix}-${String(i + 1).padStart(3, '0')}`,
  }));

async function buy(call, c, method = 'lao_qr') {
  const quoted = await call('POST', `/cases/${c.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-a' });
  const q = quoted.quotes[0];
  await call('POST', `/quotes/${q.id}/accept`, { termsVersion: q.termsVersion, accepted: true });
  const payment = await call('POST', `/quotes/${q.id}/payment`, { idempotencyKey: randomUUID(), method });
  await call('POST', `/payments/${payment.id}/simulate`, { outcome: 'success' });
  return q;
}

async function submitTour(call, c) {
  const fresh = await call('GET', `/cases/${c.id}`);
  const p = fresh.payload;
  const res = await call('POST', `/cases/${c.id}/teletour`, {
    expectedVersion: 0,
    idempotencyKey: randomUUID(),
    attested: true,
    payload: {
      ...p,
      entryPoint: 'Wattay International Airport',
      exitPoint: 'Thai-Lao Friendship Bridge I',
      vehicleLicence: undefined,
      vehicles: [{ ...p.vehicleLicence, travellerIds: p.travellers.map((t) => t.membershipId) }],
    },
  });
  return res.tour;
}

async function decide(user, tour, outcome, reason) {
  const r = await login(user);
  try {
    await r.call('POST', `/reviews/${tour.snapshotId}/decisions`, { snapshotHash: tour.snapshotHash, outcome, reason });
  } finally {
    await r.ctx.dispose();
  }
}

const out = [];
// 1. Individual traveller: completed demonstration purchase (traveller QR cards are group-only).
{
  const { ctx, call } = await login(USERS.mali);
  const c = await call('POST', '/cases', {
    kind: 'individual',
    destination: 'Luang Prabang',
    startDate: '2026-12-10',
    endDate: '2026-12-14',
    entryPoint: 'Wattay International Airport',
    travellers: roster('IND', ['Mali Demo Traveller']),
    itinerary: [],
  });
  await call('POST', `/cases/${c.id}/submit`, { expectedVersion: c.version, idempotencyKey: randomUUID(), attested: true });
  const q = await buy(call, c);
  await call('POST', `/cases/${c.id}/simulate-bind`, { quoteId: q.id, idempotencyKey: randomUUID(), outcome: 'confirm' });
  out.push(['Mali', 'Individual · Luang Prabang', c.reference, 'Demo complete · workflow record (QR is group-only)']);
  await ctx.dispose();
}
// 2-4. Tour operator groups.
{
  const { ctx, call } = await login(USERS.sone);
  // 2. Group awaiting tourism (officer) review: insurance paid, TeleTour submitted.
  const a = await call('POST', '/cases', groupDraft('Vientiane – Vang Vieng tour', '2026-12-12', 3,
    roster('GRA', ['Somchai Demo', 'Nguyen Demo', 'Claire Demo', 'Kenji Demo'])));
  await call('POST', `/cases/${a.id}/submit`, { expectedVersion: a.version, idempotencyKey: randomUUID(), attested: true });
  await buy(call, a, 'card');
  await submitTour(call, a);
  out.push(['Sone', 'Group · Vientiane – Vang Vieng', a.reference, 'Paid · TeleTour awaiting tourism review (Noy)']);

  // 3. Group fully approved and bound with QR per traveller.
  const b = await call('POST', '/cases', groupDraft('Luang Prabang heritage tour', '2026-12-15', 4,
    roster('GRB', ['Anong Demo', 'Minh Demo', 'Pierre Demo', 'Yuki Demo', 'Jisoo Demo', 'Olivia Demo'])));
  await call('POST', `/cases/${b.id}/submit`, { expectedVersion: b.version, idempotencyKey: randomUUID(), attested: true });
  const qb = await buy(call, b);
  const tb = await submitTour(call, b);
  await decide(USERS.noy, tb, 'DEMO_APPROVED', 'Synthetic tourism review: itinerary and licences checked.');
  await decide(USERS.kham, tb, 'DEMO_APPROVED', 'Synthetic security review: roster checked.');
  await call('POST', `/cases/${b.id}/simulate-bind`, { quoteId: qb.id, idempotencyKey: randomUUID(), outcome: 'confirm' });
  out.push(['Sone', 'Group · Luang Prabang heritage', b.reference, 'Approved by tourism + security · demo bound · QR per traveller']);

  // 4. Group with tourism approval, awaiting security review (Kham).
  const d = await call('POST', '/cases', groupDraft('Southern Laos – Champasak tour', '2026-12-20', 3,
    roster('GRD', ['Kanya Demo', 'Linh Demo', 'Marc Demo'])));
  await call('POST', `/cases/${d.id}/submit`, { expectedVersion: d.version, idempotencyKey: randomUUID(), attested: true });
  await buy(call, d, 'card');
  const td = await submitTour(call, d);
  await decide(USERS.noy, td, 'DEMO_APPROVED', 'Synthetic tourism review: itinerary and licences checked.');
  out.push(['Sone', 'Group · Champasak', d.reference, 'Tourism approved · awaiting security review (Kham)']);
  await ctx.dispose();
}
console.table(out.map(([account, trip, reference, state]) => ({ account, trip, reference, state })));
console.log('Synthetic demonstration cases created. No real coverage, payment or permit exists.');