// Phase 0 quality gate: Lighthouse on the production build of the public pages, plus (Phase 1
// pilot, ADR-032) the signed-in traveller app `/app` for a synthetic traveller with
// `traveller.app` on, under the same budgets, a Chrome installability check (the PWA
// category is gone from Lighthouse 12+) and an informational slow-3G first-load measurement.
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

export const pages = ['/', '/offline.html', '/app'];
/** Pages audited signed in as the synthetic traveller Dao with `traveller.app` on. */
const signedInPages = new Set(['/app']);
const traveller = { userId: '00000000-0000-4000-8000-000000000006' };

/** Pilot exit criterion: first load under 5 s on slow 3G (docs/ENGINEERING.md, Phase 1 pilot).
 *  Measured with Lighthouse's simulated throttling at WebPageTest's "3G Slow" profile. It is
 *  reported, not a gate: the gate thresholds above are an open owner decision. */
export const slow3g = {
  limitMs: 5000,
  throttling: {
    rttMs: 400,
    throughputKbps: 400,
    uploadThroughputKbps: 400,
    cpuSlowdownMultiplier: 4,
  },
} as const;

/** Chrome's installability errors (`Page.getInstallabilityErrors`) as failure strings. An
 *  incognito-only error is the audit context, not the app, and is ignored. */
export function installabilityFailures(errors: { errorId: string }[]) {
  return errors.map((e) => e.errorId).filter((id) => id !== 'in-incognito');
}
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

/** Signs the synthetic traveller in through the local development login and returns the
 *  session cookie value. Only the disposable check API (DEV_LOGIN, loopback) accepts it. */
async function travellerSession(apiPort: string) {
  const response = await fetch(`http://127.0.0.1:${apiPort}/api/v1/auth/dev`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify(traveller),
  });
  const cookie = /etravel_session=([^;]+)/.exec(response.headers.get('set-cookie') ?? '')?.[1];
  if (!response.ok || !cookie) throw new Error(`Traveller sign-in failed (${response.status}).`);
  return cookie;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!existsSync('dist/web/index.html')) throw new Error('Run `npm run build` first.');
  if (!process.env.PORT) throw new Error('Run through `npm run lighthouse`.');
  // Loaded here so tests can import the budget check without starting a browser.
  const { chromium } = await import('@playwright/test');
  const { default: lighthouse } = await import('lighthouse');
  const { withTenantFlag, travellerTenant } = await import('../tests/browser/flags.fixture.js');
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
    // withTenantFlag refuses anything but the disposable check database.
    await withTenantFlag('traveller.app', travellerTenant, async () => {
      const session = await travellerSession(process.env.PORT!);
      const cookie = {
        name: 'etravel_session',
        value: session,
        domain: '127.0.0.1',
        path: '/',
        httpOnly: true,
        sameSite: 'Lax' as const,
      };
      // Lighthouse opens its tab in the browser's default context; its storage reset leaves
      // cookies alone, so set the session there before the signed-in page.
      const cdp = await browser.newBrowserCDPSession();
      const summaries: Summary[] = [];
      for (const page of pages) {
        // A host-only cookie (an IP address cannot carry a Domain attribute) with an expiry:
        // Chromium drops session cookies when Lighthouse closes the context's last tab.
        if (signedInPages.has(page))
          await cdp.send('Storage.setCookies', {
            cookies: [
              { ...cookie, domain: undefined, url: origin, expires: Date.now() / 1000 + 3600 },
            ],
          });
        else await cdp.send('Storage.clearCookies');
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
        // Every signed-in run must have stayed on the traveller app, or it audited the welcome page.
        for (const r of results)
          if (signedInPages.has(page) && new URL(r.lhr.finalDisplayedUrl).pathname !== '/app')
            throw new Error(`${page} was not audited signed in (${r.lhr.finalDisplayedUrl}).`);
        const name = page === '/' ? 'welcome' : page === '/app' ? 'traveller-app' : 'offline';
        writeFileSync(`${outDir}/${name}.report.html`, median.report as string);
        // One informational slow-3G run (pilot exit criterion: first load < 5 s).
        const slow = await lighthouse(
          origin + page,
          { port: debugPort, output: 'json', logLevel: 'error' },
          {
            extends: 'lighthouse:default',
            settings: {
              onlyCategories: ['performance'],
              throttlingMethod: 'simulate',
              throttling: slow3g.throttling,
            },
          },
        );
        const slowFcp = slow?.lhr.audits['first-contentful-paint']?.numericValue ?? NaN;
        const slowLcp = slow?.lhr.audits['largest-contentful-paint']?.numericValue ?? NaN;
        const summary = {
          page,
          ...check(median.lhr),
          allPerformance: results.map((r) => r.lhr.categories.performance?.score ?? 0),
          slow3g: { fcp: round(slowFcp), lcp: round(slowLcp), limit: slow3g.limitMs },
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
        console.log(
          `  slow 3G (informational, limit ${slow3g.limitMs} ms): FCP ${round(slowFcp)} ms, LCP ${round(slowLcp)} ms${slowLcp > slow3g.limitMs ? ' — OVER the pilot exit criterion' : ''}`,
        );
        for (const failure of summary.failures) console.error(`  FAIL ${page}: ${failure}`);
        if (summary.failures.length) failed = true;
      }
      await cdp.detach();

      // Installability: Chrome's verdict on the traveller app once its worker is active.
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await context.addCookies([cookie]);
      const tab = await context.newPage();
      await tab.goto(origin + '/app');
      await tab.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
      await tab.reload();
      await tab.locator('.traveller-app').waitFor({ timeout: 15000 });
      const devtools = await context.newCDPSession(tab);
      const { installabilityErrors } = (await devtools.send(
        'Page.getInstallabilityErrors' as never,
      )) as { installabilityErrors: { errorId: string }[] };
      const installFailures = installabilityFailures(installabilityErrors);
      const controlled = await tab.evaluate(() => !!navigator.serviceWorker.controller);
      // Offline: the worker answers a traveller-app navigation from its cached shell.
      await context.setOffline(true);
      const offline = await tab
        .reload()
        .then((r) => r?.ok() ?? true)
        .catch(() => false);
      const offlineTitle = offline ? await tab.title() : '';
      await context.close();
      const install = {
        errors: installabilityErrors.map((e) => e.errorId),
        failures: installFailures,
        serviceWorkerControls: controlled,
        offlineNavigation: offline,
        offlineTitle,
      };
      console.log(
        `/app installability: ${installFailures.length ? 'FAIL ' + installFailures.join(', ') : 'installable'}` +
          ` (Chrome errors: ${install.errors.join(', ') || 'none'}); worker controls page ${controlled};` +
          ` offline navigation ${offline ? `served ("${offlineTitle}")` : 'FAILED'}`,
      );
      if (installFailures.length || !controlled || !offline) failed = true;
      writeFileSync(
        `${outDir}/summary.json`,
        JSON.stringify({ budgets, slow3g, summaries, install }, null, 2),
      );
    });
  } finally {
    await browser.close();
    for (const child of children) child.kill();
  }
  if (failed) {
    console.error('Lighthouse budget missed. Fix the regression or change the budget by ADR.');
    process.exitCode = 1;
  }
}
