import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const docs = readdirSync('docs')
  .filter((file) => file.endsWith('.md'))
  .map((file) => ({ file, text: readFileSync('docs/' + file, 'utf8') }));

test('maintained documents carry no unresolved merge markers', () => {
  for (const { file, text } of docs)
    assert.doesNotMatch(text, /^(<{7}|={7}|>{7})( |$)/m, `${file} has a merge marker`);
});

test('decision register lists each cited ADR exactly once', () => {
  // Merges from main have silently duplicated rows and dropped others without a conflict.
  const register = docs.find(({ file }) => file === 'Decision_Register.md')!.text.split('\n');
  const start = register.findIndex((line) => line.startsWith('| ID |'));
  assert.ok(start >= 0, 'decision table header is missing');
  const end = register.findIndex((line, index) => index > start && !line.startsWith('|'));
  const rows = register
    .slice(start, end < 0 ? undefined : end)
    .flatMap((line) => line.match(/^\| (ADR-\d{3}) \|/)?.[1] ?? []);
  assert.deepEqual(
    rows.filter((id, index) => rows.indexOf(id) !== index),
    [],
    'duplicate ADR rows',
  );
  const cited = new Set(docs.flatMap(({ text }) => text.match(/ADR-\d{3}/g) ?? []));
  assert.deepEqual(
    [...cited].filter((id) => !rows.includes(id)).sort(),
    [],
    'ADRs cited in docs without a register row',
  );
});
