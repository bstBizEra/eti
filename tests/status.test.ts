import test from 'node:test';
import assert from 'node:assert/strict';
import { KIND_TONE, statusKind, statusTone, statusWord } from '../src/status.js';
import { label } from '../src/lib.js';

test('one status word for a code in every portal', () => {
  // The same insurer answer reads the same in the agency, hospital and border portals.
  for (const code of ['SIMULATED_CONFIRMED', 'INSURER_CONFIRMED_DEMO', 'DEMO_CONFIRMED'])
    assert.equal(statusWord(code), 'Insurer confirmed (demo)');
  for (const code of ['SIMULATED_DECLINED', 'DEMO_DECLINED', 'DECLINED_DEMO'])
    assert.equal(statusWord(code), 'Insurer declined (demo)');
  assert.equal(statusWord('EPOLICY_NOT_ISSUED'), statusWord('NOT_ISSUED'));
  assert.equal(label('TOURISM_REVIEW'), statusWord('TOURISM_REVIEW'));
  assert.equal(statusWord('SOME_NEW_CODE'), 'some new code');
});

test('chip colour follows the state, and a demonstration never looks done', () => {
  assert.equal(statusTone('TOURISM_REVIEW'), KIND_TONE.waiting);
  assert.equal(statusTone('AWAITING_INSURER'), KIND_TONE.waiting);
  assert.equal(statusTone('CORRECTION_REQUIRED'), KIND_TONE.action);
  assert.equal(statusTone('AWAITING_DECISION'), KIND_TONE.action);
  assert.equal(statusTone('REJECTED'), KIND_TONE.blocked);
  assert.equal(statusTone('CANNOT_CONFIRM'), KIND_TONE.blocked);
  assert.equal(statusTone('DRAFT'), KIND_TONE.idle);
  // Every synthetic finish is the outlined demo chip, never the green done chip.
  for (const code of [
    'DEMO_COMPLETE',
    'DEMO_APPROVED',
    'SIMULATED_CONFIRMED',
    'SIMULATED_SUCCEEDED',
    'ACCEPTED_DEMO',
    'INSURER_CONFIRMED_DEMO',
    'DEMO_RECORD_ONLY',
  ])
    assert.equal(statusKind(code), 'demo', code);
  // An unknown code waits; it is never shown as done.
  assert.equal(statusKind('SOME_NEW_CODE'), 'waiting');
  // Waiting, action, done, demo, blocked and idle are six different chips.
  assert.equal(new Set(Object.values(KIND_TONE)).size, 6);
});
