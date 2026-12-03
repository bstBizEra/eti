import test from 'node:test';
import assert from 'node:assert/strict';
import { api, ApiError } from '../src/lib.js';
import { auditLabel, auditGroupLabel } from '../src/audit.js';
import { setLang } from '../src/i18n.js';
import { auditGroups, auditGroupIds } from '../shared/audit.js';

test('api() turns a non-JSON error response (dev proxy 502) into an ApiError', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 502 }));
  await assert.rejects(api('/me', null), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.status, 502);
    assert.deepEqual(e.fields, []);
    return true;
  });
});

test('audit labels read as words in both languages and every filter group is named', () => {
  assert.equal(auditLabel('application.created'), 'Application · created');
  assert.equal(auditLabel('quote.offered.demo'), 'Quote · offered · demonstration');
  assert.equal(auditLabel('teletour.submitted.demo'), 'TeleTour · submitted · demonstration');
  assert.equal(
    auditLabel('insurer.pre_review.queued.demo'),
    'Insurer · pre review · queued · demonstration',
  );
  for (const group of ['', ...auditGroupIds] as const) {
    setLang('en');
    const en = auditGroupLabel(group);
    setLang('lo');
    const lo = auditGroupLabel(group);
    setLang('en');
    assert.ok(en.length > 0);
    assert.notEqual(lo, en, `${group || 'all'} has a Lao draft`);
  }
  const prefixes = Object.values(auditGroups).flat();
  assert.equal(new Set(prefixes).size, prefixes.length, 'an action belongs to one group');
});
