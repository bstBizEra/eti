import { test } from 'node:test';
import assert from 'node:assert/strict';
import { e164, phoneToE164 } from '../shared/phone.js';
import { endAfterStartMove, lastTripEnd, tripEnd, tripLengthErrors } from '../shared/tripDates.js';

// M5 / M7 (ADR-101): sign-in phone numbers as people type them, and the default trip length.
test('M5: local Lao forms and other dial codes become E.164', () => {
  assert.equal(phoneToE164('020 5555 1234'), '+8562055551234');
  assert.equal(phoneToE164('030-555-1234'), '+856305551234');
  assert.equal(phoneToE164('20 5555 1234'), '+8562055551234');
  assert.equal(phoneToE164('85620 5555 1234'), '+8562055551234');
  assert.equal(phoneToE164('+66 81 234 5678'), '+66812345678');
  assert.equal(phoneToE164('0066812345678'), '+66812345678');
  assert.equal(phoneToE164('081 234 5678', '+66'), '+66812345678');
  assert.equal(phoneToE164('66812345678', '+66'), '+66812345678');
  assert.equal(phoneToE164('  '), '');
  // A bad dial code falls back to +856 rather than sending text through.
  assert.equal(phoneToE164('020 5555 1234', 'abc'), '+8562055551234');
  assert.equal(e164('020 5555 1234'), '+8562055551234');
  assert.equal(e164('0205555'), null);
});

test('M7: a trip of n days, and an end date that follows a moved start', () => {
  assert.equal(tripEnd('2027-01-30', 5), '2027-02-03');
  assert.equal(tripEnd('2027-01-30', 1), '2027-01-30');
  assert.equal(tripEnd('2027-01-30', 0), '2027-01-30');
  assert.equal(endAfterStartMove('2027-02-10', '2027-02-03', 5), '2027-02-14');
  assert.equal(endAfterStartMove('2027-01-31', '2027-02-03', 5), '2027-02-03');
  assert.equal(endAfterStartMove('', '2027-02-03', 5), '2027-02-03');
});

test('trip length: the end date stops at day 60', () => {
  assert.equal(lastTripEnd('2027-03-01'), '2027-04-29');
  assert.equal(tripEnd('2027-03-01', 90), '2027-04-29');
  assert.deepEqual(tripLengthErrors('2027-03-01', '2027-04-29'), []);
  assert.equal(tripLengthErrors('2027-03-01', '2027-04-30')[0].path, 'endDate');
});
