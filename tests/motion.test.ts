import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// ADR-067: feedback motion runs only when the reader allows motion, once, and briefly.
const css = readFileSync('src/ui/motion.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const mediaBlock = (source: string, query: string) => {
  const start = source.indexOf(`@media (${query})`);
  assert.ok(start >= 0, query);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return { start, end: i };
  }
  throw new Error('unclosed block');
};

test('every animation sits behind prefers-reduced-motion: no-preference', () => {
  const block = mediaBlock(css, 'prefers-reduced-motion: no-preference');
  const uses = [...css.matchAll(/animation(-name)?\s*:/g)].map((m) => m.index!);
  assert.ok(uses.length > 0);
  for (const at of uses) assert.ok(at > block.start && at < block.end, `animation at ${at}`);
  assert.ok(css.indexOf('@keyframes') > block.start && css.lastIndexOf('@keyframes') < block.end);
});

test('feedback motion never loops and stays short', () => {
  assert.doesNotMatch(css, /infinite/);
  for (const [, ms] of css.matchAll(/animation:[^;]*?(\d+)ms/g))
    assert.ok(Number(ms) <= 600, `${ms}ms`);
});

test('the current tab is marked without motion too', () => {
  const block = mediaBlock(css, 'prefers-reduced-motion: no-preference');
  const outside = css.slice(0, block.start) + css.slice(block.end);
  assert.match(outside, /\.bottom-tab-bar a\.active::before\s*\{[^}]*content: ''/);
  assert.match(readFileSync('src/styles.css', 'utf8'), /@import '\.\/ui\/motion\.css';/);
});
