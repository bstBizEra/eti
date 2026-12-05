import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Application } from '../shared/contracts.js';
import { stageClocks, stageOpen, teletourReadiness } from '../shared/teletour.js';

// TeleTour contract upgrade (ADR-036): pure readiness and stage-order rules. The API and
// database flows live in tests/teletour.flows.ts, run from tests/api.test.ts.
const groupDraft = (): Application => ({
  kind: 'group',
  destination: 'Luang Prabang',
  startDate: '2027-01-10',
  endDate: '2027-01-11',
  travellers: [
    {
      name: 'Specimen Traveller One',
      nationality: 'LA',
      birthDate: '1990-01-01',
      documentNumber: 'TT-' + randomUUID().slice(0, 8),
    },
  ],
  itinerary: [],
});

test('readiness checklist maps submission checks to items; insurance gate follows policy', () => {
  const payload = { ...groupDraft(), startDate: '2026-01-01', endDate: '2026-01-01' };
  const items = teletourReadiness({
    payload,
    errors: [
      { path: 'travellers.0.birthDate', message: 'Birth date must be before travel.' },
      { path: 'guideLicence', message: 'Licence must be valid through the trip.' },
      { path: 'itinerary', message: 'Provide one complete itinerary day per travel date.' },
    ],
    today: '2026-12-05',
    insurancePaid: false,
    passportValidityDeclared: false,
    policy: { passportMarginDays: 180, insuranceGate: 'advisory' },
  });
  const state = Object.fromEntries(items.map((item) => [item.id, item.state]));
  assert.deepEqual(state, {
    roster: 'blocked',
    tripDates: 'blocked',
    route: 'ready',
    licences: 'blocked',
    vehicles: 'ready',
    itinerary: 'blocked',
    passportValidity: 'blocked',
    insurance: 'advisory',
  });
  const gated = teletourReadiness({
    payload: groupDraft(),
    errors: [],
    today: '2026-12-05',
    insurancePaid: false,
    passportValidityDeclared: true,
    policy: { passportMarginDays: 180, insuranceGate: 'paid_before_submit' },
  });
  assert.equal(gated.find((item) => item.id === 'insurance')!.state, 'blocked');
  assert.ok(gated.filter((item) => item.id !== 'insurance').every((i) => i.state === 'ready'));
});

test('stage order and SLA clocks follow the frozen order', () => {
  const approved = [{ stage: 'tourism', outcome: 'DEMO_APPROVED' }];
  assert.equal(stageOpen('tourism_then_security', 'security', []), false);
  assert.equal(stageOpen('tourism_then_security', 'security', approved), true);
  assert.equal(stageOpen('security_then_tourism', 'tourism', []), false);
  assert.equal(stageOpen('security_then_tourism', 'security', []), true);
  assert.equal(stageOpen('parallel', 'security', []), true);
  const clocks = stageClocks({
    order: 'tourism_then_security',
    submittedAt: '2026-12-01T00:00:00.000Z',
    tourismSlaHours: 72,
    securitySlaHours: 24,
    decisions: [],
  });
  assert.equal(clocks[0].dueAt, '2026-12-04T00:00:00.000Z');
  assert.equal(clocks[1].openedAt, null, 'security waits for tourism');
  const parallel = stageClocks({
    order: 'parallel',
    submittedAt: '2026-12-01T00:00:00.000Z',
    tourismSlaHours: 72,
    securitySlaHours: 24,
    decisions: [],
  });
  assert.equal(parallel[1].dueAt, '2026-12-02T00:00:00.000Z');
});
