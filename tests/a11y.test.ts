import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Stepper, stepAnnouncement, stepState } from '../src/ui/a11y.js';

// ADR-066: accessibility building blocks adapted from Astryx.
const steps = ['Trip', 'Travellers', 'Cover & price'];

test('step states follow the current step', () => {
  assert.deepEqual(
    [0, 1, 2].map((i) => stepState(i, 1)),
    ['done', 'current', 'next'],
  );
  assert.equal(stepAnnouncement(steps, 1), 'Step 2 of 3: Travellers');
});

test('stepper says each state in words and marks one current step', () => {
  const html = renderToStaticMarkup(
    createElement(Stepper, { label: 'Checkout steps', steps, current: 1 }),
  );
  assert.match(html, /<ol class="stepper" aria-label="Checkout steps">/);
  assert.equal((html.match(/aria-current="step"/g) ?? []).length, 1);
  assert.match(html, /Trip<\/span><span class="visually-hidden">Completed<\/span>/);
  assert.match(html, /Travellers<\/span><span class="visually-hidden">Current step<\/span>/);
  assert.match(html, /data-state="active"/);
  const custom = renderToStaticMarkup(
    createElement(Stepper, {
      label: 'x',
      steps,
      current: 0,
      className: 'gc-steps',
      numClassName: 'gc-step-num',
    }),
  );
  assert.match(custom, /<ol class="gc-steps"/);
  assert.match(custom, /class="gc-step-num" aria-hidden="true">1</);
});

test('toasts keep a 44px close button, clear the tab bar and only move when allowed', () => {
  const css = readFileSync('src/ui/a11y.css', 'utf8');
  assert.match(
    css,
    /\.toast-close \{[^}]*min-width: var\(--control-min\);[^}]*min-height: var\(--control-min\)/,
  );
  assert.match(css, /calc\(var\(--tab-bar-height\)/);
  const motion = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  assert.ok(motion > 0 && css.indexOf('animation:') > motion);
  assert.match(readFileSync('src/styles.css', 'utf8'), /@import '\.\/ui\/a11y\.css';/);
});
