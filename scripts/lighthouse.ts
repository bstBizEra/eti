// Phase 0 quality gate: Lighthouse on the production build of the public pages.
// Serves dist/web with `vite preview` (API requests proxied to a local synthetic API on
// $PORT), audits each page with Lighthouse's default mobile emulation and simulated slow-4G
// throttling, and fails when the median run misses a category or metric budget.
// Run through `npm run lighthouse` (scripts/check.ts creates the disposable database).
// Thresholds are fixed here; change them only by a recorded decision, never to pass a run.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

export const budgets = {
  categories: { performance: 0.85, accessibility: 0.95, 'best-practices': 0.9 },
  // Core Web Vitals "good" limits; TBT stands in for INP in a lab run.
  metrics: {
    'largest-contentful-paint': 2500, // ms
    'total-blocking-time': 200, // ms
    'cumulative-layout-shift': 0.1, // unitless
  },
} as const;

export const pages = ['/', '/offline.html'];
const runs = Number(process.env.LIGHTHOUSE_RUNS ?? 3);
const previewPort = 4174;
const debugPort = 9223;
const origin = `http://127.0.0.1:${previewPort}`;
const outDir = 'lighthouse-report';

type Summary = {
  page: string;
  scores: Record<string, number | null>;
  metrics: Record<string, number>;
  failures: string[];
  allPerformance: number[];
};

/** Compare one Lighthouse result with the budgets. Categories absent from this Lighthouse
 *  version (for example the PWA category, removed in Lighthouse 12) are reported as null. */
export function check(lhr: {
  categories: Record<string, { score: number | null } | undefined>;
  audits: Record<string, { numericValue?: number } | undefined>;
}) {
  const failures: string[] = [];
  const scores: Record<string, number | null> = {};
  for (const [id, min] of Object.entries(budgets.categories)) {
    const score = lhr.categories[id]?.score ?? null;
    scores[id] = score;
    if (score === null || score < min) failures.push(`${id} ${score ?? 'missing'} < ${min}`);
  }
  scores.pwa = lhr.categories.pwa?.score ?? null;
  const metrics: Record<string, number> = {};
  for (const [id, max] of Object.entries(budgets.metrics)) {
    const value = lhr.audits[id]?.numericValue;
    if (value === undefined) {
      failures.push(`${id} missing`);
      continue;
    }
    metrics[id] = value;
    if (value > max) failures.push(`${id} ${round(value)} > ${max}`);
  }
  return { scores, metrics, failures };
}

const round = (n: number) => (n < 1 ? Math.round(n * 1000) / 1000 : Math.round(n));

function start(args: string[]) {
  return spawn(process.execPath, args, { env: process.env, stdio: 'inherit', windowsHide: true });
}

async function waitFor(url: string, seconds = 30) {
  for (let i = 0; i < seconds * 4; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!existsSync('dist/web/index.html')) throw new Error('Run `npm run build` first.');
  if (!process.env.PORT) throw new Error('Run through `npm run lighthouse`.');
  // Loaded here so tests can import the budget check without starting a browser.
  const { chromium } = await import('@playwright/test');
  const { default: lighthouse } = await import('lighthouse');
  const children: ChildProcess[] = [];
  const browser = await chromium.launch({
    channel: 'chromium',
    args: [`--remote-debugging-port=${debugPort}`],
  });
  let failed = false;
  try {
    children.push(start(['--import', 'tsx', 'server/main.ts']));
    children.push(
      start([
        'node_modules/vite/bin/vite.js',
        'preview',
        '--host',
        '127.0.0.1',
        '--port',
        String(previewPort),
        '--strictPort',
      ]),
    );
    await waitFor(`http://127.0.0.1:${process.env.PORT}/api/v1/health/ready`);
    await waitFor(origin);
    mkdirSync(outDir, { recursive: true });
    const summaries: Summary[] = [];
    for (const page of pages) {
      const results = [];
      for (let i = 0; i < runs; i++) {
        const result = await lighthouse(origin + page, {
          port: debugPort,
          output: 'html',
          logLevel: 'error',
        });
        if (!result) throw new Error(`Lighthouse returned no result for ${page}`);
        results.push(result);
      }
      // Median run by performance score, as Lighthouse recommends for variable lab metrics.
      const sorted = [...results].sort(
        (a, b) =>
          (a.lhr.categories.performance?.score ?? 0) - (b.lhr.categories.performance?.score ?? 0),
      );
      const median = sorted[Math.floor(sorted.length / 2)];
      const name = page === '/' ? 'welcome' : page.replace(/^\/|\.html$/g, '');
      writeFileSync(`${outDir}/${name}.report.html`, median.report as string);
      const summary = {
        page,
        ...check(median.lhr),
        allPerformance: results.map((r) => r.lhr.categories.performance?.score ?? 0),
      };
      summaries.push(summary);
      const metrics = Object.entries(summary.metrics)
        .map(([id, v]) => `${id} ${round(v)}`)
        .join(', ');
      console.log(
        `${page}: ${Object.entries(summary.scores)
          .map(([id, s]) => `${id} ${s ?? 'n/a'}`)
          .join(', ')}; ${metrics}; performance runs ${summary.allPerformance.join('/')}`,
      );
      for (const failure of summary.failures) console.error(`  FAIL ${page}: ${failure}`);
      if (summary.failures.length) failed = true;
    }
    writeFileSync(`${outDir}/summary.json`, JSON.stringify({ budgets, summaries }, null, 2));
  } finally {
    await browser.close();
    for (const child of children) child.kill();
  }
  if (failed) {
    console.error('Lighthouse budget missed. Fix the regression or change the budget by ADR.');
    process.exitCode = 1;
  }
}
