import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blankRosterRow,
  genderRequired,
  parseRosterText,
  rosterGuidance,
  rowIssue,
} from '../shared/roster.js';
import { parseManifest } from '../server/domain.js';

// The shared roster model (data-input review M1/M2): one per-row check and one guidance
// text for every roster editor and the server's file import.

const ok = {
  name: 'Specimen One',
  nationality: 'LA',
  birthDate: '1990-01-01',
  documentNumber: 'TEST-1',
};

test('rowIssue names the first problem in column order', () => {
  assert.equal(rowIssue(ok), null);
  assert.deepEqual(rowIssue({ ...ok, name: 'A', birthDate: '1990-13-01' }), {
    field: 'name',
    message: rosterGuidance.name,
  });
  assert.deepEqual(rowIssue({ ...ok, birthDate: '' }), {
    field: 'birthDate',
    message: rosterGuidance.birthDate,
  });
  assert.deepEqual(rowIssue({ ...ok, nationality: '11', documentNumber: 'X' }), {
    field: 'nationality',
    message: rosterGuidance.nationality,
  });
  // Gender is optional on a draft, required for group payment, and comes before the date.
  assert.equal(rowIssue(ok, { requireGender: false }), null);
  assert.deepEqual(rowIssue({ ...ok, birthDate: '' }, { requireGender: true }), {
    field: 'gender',
    message: genderRequired,
  });
  assert.equal(rowIssue({ ...ok, gender: 'F' }, { requireGender: true }), null);
});

test('blank rows are told apart from started ones', () => {
  assert.equal(
    blankRosterRow({ name: ' ', nationality: 'LA', birthDate: '', documentNumber: '' }),
    true,
  );
  assert.equal(
    blankRosterRow({ name: '', nationality: 'LA', birthDate: '', documentNumber: '', gender: 'M' }),
    false,
  );
});

test('pasted rows and the file import give the same guidance for the same mistake', () => {
  const pasted = parseRosterText('Bad Row,11,1990-01-01,TEST-9');
  assert.deepEqual(pasted.errors, [
    { line: 1, field: 'nationality', message: rosterGuidance.nationality },
  ]);
  const file = parseManifest(
    'name,nationality,birthDate,documentNumber\nBad Row,11,1990-01-01,TEST-9\n',
  );
  assert.deepEqual(file.errors, [
    { path: 'row 2.nationality', message: rosterGuidance.nationality },
  ]);
  // Missing trailing cells read as empty, not as a crash.
  assert.equal(parseRosterText('Only A Name').errors[0].field, 'nationality');
});
