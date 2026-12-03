import test from 'node:test';
import assert from 'node:assert/strict';
import { api, ApiError } from '../src/lib.js';

test('api() turns a non-JSON error response (dev proxy 502) into an ApiError', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 502 }));
  await assert.rejects(api('/me', null), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.status, 502);
    assert.deepEqual(e.fields, []);
    return true;
  });
});
