import test from 'node:test';
import assert from 'node:assert/strict';
import { borders, referenceErrors } from '../server/references.js';
import { checkpointLabel, checkpointNames, pointLabel } from '../shared/checkpointNames.js';
import type { Application } from '../shared/contracts.js';

// Owner decision D3 (12 December 2026, ADR-082): checkpoint names in English are the official
// Lao romanisation in title case with the common English name beside it. Display only.

test('D3: every catalog checkpoint has a title-case name; ids and the catalog are unchanged', () => {
  const ids = borders.checkpoints.map((row) => String(row.id)).sort();
  assert.deepEqual(Object.keys(checkpointNames).sort(), ids, 'one name per catalog id, no extras');
  for (const row of borders.checkpoints) {
    const label = checkpointLabel(row.id, row.name_en);
    assert.notEqual(label, label.toUpperCase(), `${row.id} is not all capitals`);
    assert.ok(!/\bBODER\b/i.test(label), `${row.id} has no BODER typo`);
    for (const word of checkpointNames[String(row.id)].official.split(/[\s-]+/))
      assert.match(word, /^[A-Z0-9]/, `${row.id}: "${word}" starts with a capital`);
  }
  assert.equal(checkpointLabel(4, 'x'), 'Vattai International Airport (Wattay)');
  assert.equal(checkpointLabel(27, 'x'), 'Pangmon International Checkpoint');
  assert.equal(checkpointLabel(11, 'x'), 'Savannakhet International Airport');
  assert.equal(checkpointLabel('999', 'Unknown'), 'Unknown');
  assert.equal(pointLabel('Typed by hand', undefined), 'Typed by hand');
});

test('D3: a stored checkpoint reference stays valid with the old and the new text', () => {
  const row = borders.checkpoints.find((item) => item.id === 27)!;
  const border = {
    catalogVersion: borders.version,
    id: '27',
    lo: row.name_lo,
    en: row.name_en,
    crossingType: row.crossing_type,
    province: row.province_en,
  };
  const base = {
    kind: 'individual',
    startDate: '2026-11-01',
    endDate: '2026-11-01',
    destination: 'Synthetic location',
    travellers: [],
    itinerary: [],
    entryBorder: border,
  } as Application;
  for (const entryPoint of [row.name_en, checkpointLabel(27, row.name_en)])
    assert.deepEqual(referenceErrors({ ...base, entryPoint }, false), []);
  assert.deepEqual(
    referenceErrors({ ...base, entryPoint: 'Something else' }, false).map((e) => e.path),
    ['entryBorder'],
  );
  assert.equal(pointLabel(row.name_en, border), 'Pangmon International Checkpoint');
});
