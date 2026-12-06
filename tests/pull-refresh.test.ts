import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PULL_THRESHOLD, litDots, pullDistance } from '../src/traveller/PullToRefresh.js';

// ADR-069: pull-to-refresh after bencho's block, with a button for everyone else.
test('the pull is weighted, capped and fills the dots at the threshold', () => {
  assert.equal(pullDistance(-40), 0);
  assert.equal(pullDistance(60), 30);
  assert.equal(pullDistance(1000), 96);
  assert.equal(litDots(0), 0);
  assert.equal(litDots(PULL_THRESHOLD / 2), 3);
  assert.equal(litDots(PULL_THRESHOLD), 6);
  assert.equal(litDots(96), 6);
  assert.equal(pullDistance(PULL_THRESHOLD * 2), PULL_THRESHOLD);
});

test('spinning and snapping back only move when motion is allowed', () => {
  const css = readFileSync('src/traveller/traveller.css', 'utf8');
  const block = css.slice(css.indexOf('/* Pull-to-refresh (ADR-069'));
  const media = block.indexOf('@media (prefers-reduced-motion: no-preference)');
  assert.ok(media > 0);
  for (const m of block.matchAll(/(animation|transition):/g)) assert.ok(m.index! > media);
  assert.match(block, /\.ptr-page \{\s*overscroll-behavior-y: contain;/);
});
