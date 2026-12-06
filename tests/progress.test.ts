import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  countTarget,
  countUpValue,
  CountUp,
  ringRatio,
  ProgressRing,
  Timeline,
  tripDay,
  TripDayRing,
} from '../src/ui/progress';

// ADR-068: progress kit. Final values are always in the text; motion is optional and short.

test('count-up targets only plain whole numbers', () => {
  assert.equal(countTarget('42'), 42);
  assert.equal(countTarget('1,284'), 1284);
  for (const value of ['12.5%', '₭1,000', '3 days', '1,23', '', '—'])
    assert.equal(countTarget(value), null);
});

test('count-up eases out, never overshoots and ends exactly on the target', () => {
  let previous = -1;
  for (let ms = 0; ms <= 600; ms += 20) {
    const n = countUpValue(1284, ms);
    assert.ok(n >= previous && n <= 1284, `${ms}ms → ${n}`);
    previous = n;
  }
  assert.equal(countUpValue(1284, 0), 0);
  assert.equal(countUpValue(1284, 600), 1284);
  assert.equal(countUpValue(1284, 5000), 1284);
});

test('count-up renders the final value first, so a page without effects is right', () => {
  assert.equal(renderToStaticMarkup(createElement(CountUp, { value: '1,284' })), '1,284');
  assert.equal(renderToStaticMarkup(createElement(CountUp, { value: '12.5%' })), '12.5%');
});

test('trip day counts calendar days with both ends included', () => {
  assert.deepEqual(tripDay('2026-12-01', '2026-12-10', '2026-12-01'), { day: 1, total: 10 });
  assert.deepEqual(tripDay('2026-12-01', '2026-12-10', '2026-12-10'), { day: 10, total: 10 });
  assert.deepEqual(tripDay('2026-12-06', '2026-12-06', '2026-12-06'), { day: 1, total: 1 });
  assert.equal(tripDay('2026-12-01', '2026-12-10', '2026-11-30'), null);
  assert.equal(tripDay('2026-12-01', '2026-12-10', '2026-12-11'), null);
  assert.equal(tripDay('2026-12-10', '2026-12-01', '2026-12-05'), null);
  assert.equal(tripDay('bad', '2026-12-01', '2026-12-05'), null);
});

test('the ring is a progressbar named by visible words', () => {
  assert.equal(ringRatio(3, 10), 0.3);
  assert.equal(ringRatio(12, 10), 1);
  assert.equal(ringRatio(1, 0), 0);
  const html = renderToStaticMarkup(
    createElement(TripDayRing, {
      startDate: '2026-12-01',
      endDate: '2026-12-10',
      today: '2026-12-03',
    }),
  );
  assert.match(html, /role="progressbar"/);
  assert.match(html, /aria-valuenow="3"/);
  assert.match(html, /aria-valuemax="10"/);
  const id = /aria-labelledby="([^"]+)"/.exec(html)![1];
  assert.match(html, new RegExp(`id="${id}">Day 3 of 10<`));
  assert.match(html, /stroke-dasharray="30 100"/);
  assert.equal(
    renderToStaticMarkup(
      createElement(TripDayRing, {
        startDate: '2026-12-01',
        endDate: '2026-12-10',
        today: '2026-12-20',
      }),
    ),
    '',
  );
  assert.match(
    renderToStaticMarkup(createElement(ProgressRing, { value: 1, max: 4, labelledBy: 'x' })),
    /stroke-dasharray="25 100"/,
  );
});

test('the timeline names the newest event in words, not by colour alone', () => {
  const html = renderToStaticMarkup(
    createElement(Timeline, {
      entries: [
        { key: 'a', title: 'Claim sent', time: '2026-12-01T10:00:00Z' },
        { key: 'b', title: 'Approved (demo)', time: '2026-12-02T10:00:00Z', tone: 'success' },
      ],
      formatTime: (iso: string) => iso.slice(0, 10),
    }),
  );
  assert.match(html, /^<ol class="timeline">/);
  assert.equal(html.match(/<li/g)!.length, 2);
  assert.match(html, /tone-success latest/);
  assert.match(html, /Approved \(demo\)<span class="visually-hidden"> \(Latest\)<\/span>/);
  assert.match(
    html,
    /<time class="timeline-time" dateTime="2026-12-02T10:00:00Z">2026-12-02<\/time>/,
  );
  assert.equal(renderToStaticMarkup(createElement(Timeline, { entries: [] })), '');
});

const css = readFileSync('src/ui/progress.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('progress motion sits behind no-preference, never loops and stays short', () => {
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  assert.ok(start >= 0);
  let depth = 0,
    end = -1;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  for (const m of css.matchAll(/animation(-name)?\s*:/g))
    assert.ok(m.index! > start && m.index! < end, `animation at ${m.index}`);
  assert.doesNotMatch(css, /infinite/);
  for (const [, ms] of css.matchAll(/(\d+)ms/g)) assert.ok(Number(ms) <= 600, `${ms}ms`);
  assert.match(readFileSync('src/styles.css', 'utf8'), /@import '\.\/ui\/progress\.css';/);
});
