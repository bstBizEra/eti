import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('compiled officer benchmark server refuses an unguarded database', () => {
  const result = spawnSync(process.execPath, ['scripts/officer-candidate-server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: 'postgresql://example@remote.invalid/live' },
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /disposable local synthetic database/);
});
