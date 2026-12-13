import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BottomTabBar, KpiTile, RankedBars, SlaTimer, slaState } from '../src/ui/kit.js';
import {
  ChartCard,
  DataTable,
  Skeleton,
  fadeOpacity,
  pageOf,
  sortRows,
} from '../src/ui/dashboardKit.js';

const css = readFileSync('src/tokens.css', 'utf8');
const block = (selector: string) => {
  const start = css.indexOf(selector + ' {');
  assert.ok(start >= 0, selector);
  const body = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{3,6});/gi)].map((m) => [m[1], m[2]]),
  );
};
const light = block(':root');
const dark = { ...light, ...block("[data-theme='dark']") };
const luminance = (hex: string) => {
  const h = hex.length === 4 ? hex.replace(/\w/g, (c) => c + c).slice(1) : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test('v1 core colours are unchanged in tokens v2', () => {
  assert.deepEqual(
    [light.brand, light.dark, light.mint, light.ink, light.muted, light.canvas, light.danger],
    ['#086b58', '#073e3b', '#d7f1e8', '#223a3a', '#455a50', '#f5f7f6', '#a52b28'],
  );
});

test('status text meets 4.5:1 on its tint and on the surface, light and dark', () => {
  for (const [name, palette] of [
    ['light', light],
    ['dark', dark],
  ] as const) {
    for (const status of ['success', 'pending', 'danger', 'neutral', 'demo', 'info']) {
      const fg = palette[`status-${status}-fg`],
        bg = palette[`status-${status}-bg`];
      assert.ok(contrast(fg, bg) >= 4.5, `${name} ${status} ${contrast(fg, bg)}`);
    }
    for (const text of ['ink', 'muted', 'brand', 'danger'])
      assert.ok(contrast(palette[text], palette.surface) >= 4.5, `${name} ${text} on surface`);
  }
});

test('portal accents and chart colours stay legible on the surface', () => {
  for (const portal of ['app', 'agency', 'insurer', 'hospital', 'gov', 'border', 'admin'])
    assert.ok(contrast(light[`portal-${portal}`], light.surface) >= 4.5, portal);
  for (const palette of [light, dark])
    for (let i = 1; i <= 6; i++)
      assert.ok(contrast(palette[`viz-${i}`], palette.surface) >= 4.5, `viz-${i}`);
});

test('SLA states are worded and change at the warning window', () => {
  const now = new Date('2026-12-03T08:00:00Z');
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60000);
  assert.equal(slaState(at(90), now).state, 'on-track');
  assert.equal(slaState(at(30), now).state, 'due-soon');
  assert.equal(slaState(at(-5), now).state, 'breached');
  assert.match(
    renderToStaticMarkup(createElement(SlaTimer, { dueAt: at(-75), now })),
    /Overdue by 1 h 15 min/,
  );
});

test('kit components carry text for what colour shows', () => {
  const tile = renderToStaticMarkup(
    createElement(KpiTile, {
      label: 'Insured arrivals',
      value: '1,204',
      change: -9,
      sourceTime: '2026-12-03T07:00:00Z',
    }),
  );
  assert.match(tile, /▼ -9%/);
  assert.match(tile, /Updated <time datetime="2026-12-03T07:00:00Z">3 Dec 2026, 14:00<\/time>/i);
  const bars = renderToStaticMarkup(
    createElement(RankedBars, {
      label: 'Entries by checkpoint',
      rows: [
        { name: 'Wattay', value: 40 },
        { name: 'Boten', value: 120 },
      ],
    }),
  );
  assert.ok(bars.indexOf('Boten') < bars.indexOf('Wattay'), 'largest first');
  assert.match(bars, /120/);
  const items = Array.from({ length: 6 }, (_, i) => ({
    id: String(i),
    name: String(i),
    href: '#' + i,
    icon: null,
  }));
  assert.throws(
    () => renderToStaticMarkup(createElement(BottomTabBar, { label: 'App', items, current: '0' })),
    /at most five/,
  );
  const nav = renderToStaticMarkup(
    createElement(BottomTabBar, { label: 'App', items: items.slice(0, 5), current: '2' }),
  );
  assert.equal((nav.match(/aria-current="page"/g) ?? []).length, 1);
});

// Dashboard kit (ADR-064): Board UI patterns rebuilt on eTravel tokens.
test('dashboard kit text on the canvas band meets 4.5:1, light and dark', () => {
  for (const palette of [light, dark])
    for (const text of ['ink', 'muted'])
      assert.ok(contrast(palette[text], palette.canvas) >= 4.5, `${text} on canvas`);
});

test('KPI footer names the baseline next to a worded change', () => {
  const tile = renderToStaticMarkup(
    createElement(KpiTile, {
      label: 'Insured arrivals',
      value: '1,204',
      change: 12,
      comparison: 'vs November',
      sourceTime: '2026-12-03T07:00:00Z',
    }),
  );
  assert.match(tile, /class="kpi-tile with-footer"/);
  assert.match(
    tile,
    /<footer class="kpi-footer"><span>vs November<\/span><span class="kpi-change up">▲ \+12%/,
  );
  assert.match(tile, /Updated <time/);
});

test('table rows sort stably in both directions and pages clamp', () => {
  const rows = [
    { id: 'a', n: 2, name: 'Boten' },
    { id: 'b', n: 1, name: 'Wattay' },
    { id: 'c', n: 2, name: 'Attapeu' },
  ];
  assert.deepEqual(
    sortRows(rows, (r) => r.n, 'ascending').map((r) => r.id),
    ['b', 'a', 'c'],
  );
  assert.deepEqual(
    sortRows(rows, (r) => r.n, 'descending').map((r) => r.id),
    ['a', 'c', 'b'],
  );
  assert.deepEqual(
    sortRows(rows, (r) => r.name, 'ascending').map((r) => r.id),
    ['c', 'a', 'b'],
  );
  assert.deepEqual(pageOf(rows, 9, 2), { pages: 2, page: 2, rows: [rows[2]] });
  assert.deepEqual(pageOf([], 1, 10), { pages: 1, page: 1, rows: [] });
});

test('data table announces sort state and pages', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ id: String(i), cases: i }));
  const html = renderToStaticMarkup(
    createElement(DataTable<{ id: string; cases: number }>, {
      caption: 'Cases by province',
      rows,
      rowKey: (r) => r.id,
      pageSize: 5,
      initialSort: { column: 'cases', direction: 'descending' },
      empty: 'No cases',
      columns: [
        { id: 'id', header: 'Province', cell: (r) => r.id },
        {
          id: 'cases',
          header: 'Cases',
          cell: (r) => String(r.cases),
          sortValue: (r) => r.cases,
          align: 'end',
        },
      ],
    }),
  );
  assert.match(html, /<caption class="visually-hidden">Cases by province<\/caption>/);
  assert.match(html, /aria-sort="descending"/);
  assert.match(html, /<th scope="col">Province<\/th>/, 'unsortable column has no aria-sort');
  assert.match(html, /role="region" aria-label="Cases by province" tabindex="0"/);
  assert.match(html, /Page 1 of 3/);
  assert.ok(html.indexOf('>11<') < html.indexOf('>10<'), 'largest first');
  assert.doesNotMatch(html, />6</, 'only the first page renders');
  const none = renderToStaticMarkup(
    createElement(DataTable<{ id: string }>, {
      caption: 'Empty',
      rows: [],
      rowKey: (r) => r.id,
      empty: 'No cases',
      columns: [{ id: 'id', header: 'ID', cell: (r) => r.id }],
    }),
  );
  assert.match(none, /colSpan="1"|colspan="1"/i);
  assert.match(none, /No cases/);
  assert.doesNotMatch(none, /Page 1 of/);
});

test('chart card names every colour and keeps a table alternative', () => {
  const html = renderToStaticMarkup(
    createElement(
      ChartCard,
      {
        title: 'Arrivals',
        legend: [
          { label: 'Insured', slot: 1 },
          { label: 'Not insured', slot: 2 },
        ],
        ranges: [
          { id: '7d', label: '7 days' },
          { id: '30d', label: '30 days' },
        ],
        range: '30d',
        table: createElement('table', null),
        sourceTime: '2026-12-03T07:00:00Z',
      },
      createElement('svg', { role: 'img', 'aria-label': 'Arrivals chart' }),
    ),
  );
  assert.match(html, /var\(--viz-1\)[^<]*<\/span>Insured/);
  assert.match(html, /<summary>Show as table<\/summary><table>/);
  assert.match(html, /type="radio"[^>]*checked=""[^>]*value="30d"/);
  assert.match(html, /<legend class="visually-hidden">Period<\/legend>/);
});

test('skeleton names what loads and fade ramps over 24px', () => {
  const html = renderToStaticMarkup(createElement(Skeleton, { label: 'Loading…', lines: 2 }));
  assert.match(html, /role="status"><span class="visually-hidden">Loading…<\/span>/);
  assert.equal((html.match(/aria-hidden="true"/g) ?? []).length, 2);
  assert.deepEqual([0, 12, 24, 400, -5].map(fadeOpacity), [0, 0.5, 1, 1, 0]);
});
