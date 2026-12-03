import { test, expect, type Page } from '@playwright/test';
import type pg from 'pg';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Phase 1 pilot readiness (ADR-032): exit-criterion typography on the traveller home and the
// route-driven funnel events. Runs in both projects; the typography check sets a phone size.
const LAO = /[຀-໿]/;
// Running text: paragraphs, list items and status panels. Headings, the tab bar, buttons,
// badges, eyebrows and form labels are interface chrome with their own (≥ 12px) sizes.
const BODY = 'p, li, dd, td, blockquote, [role="status"]';
const CHROME = 'h1, h2, h3, h4, h5, h6, nav, button, label, .button, .badge, .eyebrow, header';

async function signInAsTraveller(page: Page) {
  await page.goto('/');
  // The account picker is labelled in the chosen language, so find it by role.
  await page.getByRole('combobox').selectOption({ label: 'Dao · unrelated traveller' });
  await expect(page.locator('.traveller-app')).toBeVisible();
}

/** Every visible own-text element: its size, whether it is Lao and whether it is body text. */
const measure = (page: Page) =>
  page.evaluate(
    ({ lao, body, chrome }) => {
      const pattern = new RegExp(lao);
      const out: { text: string; size: number; lao: boolean; body: boolean }[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        if (!el.getClientRects().length) continue;
        const s = getComputedStyle(el);
        if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) continue;
        // Visually hidden text (1px clip) is for screen readers only.
        if (el.clientWidth <= 1 || el.clientHeight <= 1) continue;
        const own = [...el.childNodes]
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent ?? '')
          .join('')
          .trim();
        if (!own) continue;
        const block = el.closest(body);
        out.push({
          text: own.slice(0, 50),
          size: parseFloat(s.fontSize),
          lao: pattern.test(own),
          body: !!block && !el.closest(chrome),
        });
      }
      return out;
    },
    { lao: LAO.source, body: BODY, chrome: CHROME },
  );

test('typography: no visible text under 12px and Lao body text at least 15px on a phone', async ({
  page,
}, info) => {
  await page.addInitScript(() => localStorage.setItem('etravel.lang', 'lo'));
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await signInAsTraveller(page);
      await expect(page).toHaveURL(/\/app#overview$/);
      await expect(page.locator('.traveller-app')).toHaveAttribute('lang', 'lo');
      // Measure the loaded home screen, not the loading panel.
      await expect(page.locator('.traveller-note')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const texts = await measure(page);
      expect(texts.filter((t) => t.lao).length, 'Lao text is shown').toBeGreaterThan(3);
      expect(texts.filter((t) => t.lao && t.body).length, 'Lao body text found').toBeGreaterThan(1);
      expect(
        texts.filter((t) => t.size < 12).map((t) => `${t.size}px "${t.text}"`),
        `${width}px: text under 12px`,
      ).toEqual([]);
      expect(
        texts.filter((t) => t.lao && t.body && t.size < 15).map((t) => `${t.size}px "${t.text}"`),
        `${width}px: Lao body text under 15px`,
      ).toEqual([]);
      await page.screenshot({
        path: info.outputPath(`traveller-home-lo-${width}.png`),
        fullPage: true,
      });
      await page.context().clearCookies();
    }
  });
});

const events = async (pool: pg.Pool) =>
  (
    await pool.query<{ event: string; props: Record<string, unknown> }>(
      'SELECT event,props FROM pilot_events WHERE tenant_id=$1 ORDER BY created_at',
      [travellerTenant],
    )
  ).rows;

test('funnel events: the traveller shell emits route events only while pilot.analytics is on', async ({
  page,
}) => {
  await withTenantFlag('traveller.app', travellerTenant, async (pool) => {
    await pool.query('DELETE FROM pilot_events WHERE tenant_id=$1', [travellerTenant]);
    // Flag off: the shell sends no events at all.
    let posted = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/api/v1/events')) posted++;
    });
    await signInAsTraveller(page);
    await page.goto('/app#sos');
    await page.goto('/app#home');
    await page.waitForTimeout(500);
    expect(posted).toBe(0);
    expect(await events(pool)).toEqual([]);
    await page.context().clearCookies();

    await withTenantFlag('pilot.analytics', travellerTenant, async () => {
      await signInAsTraveller(page);
      const nav = page.getByRole('navigation', { name: 'Traveller navigation' });
      await page.getByRole('main').getByRole('link', { name: 'Insure a trip' }).first().click();
      await expect(nav.getByRole('link', { name: 'Trips' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await nav.getByRole('link', { name: 'SOS', exact: true }).click();
      await page.getByRole('link', { name: 'Home', exact: true }).click();
      await page
        .getByRole('navigation', { name: 'Quick actions' })
        .getByRole('link', { name: 'Hospitals' })
        .click();
      await expect(
        page.getByRole('heading', { name: 'Hospitals and clinics', level: 1 }),
      ).toBeVisible();
      await page.evaluate(() => (location.hash = 'wallet'));
      // Hiding the page flushes the queue with sendBeacon.
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await expect
        .poll(async () => (await events(pool)).map((e) => e.event).sort(), { timeout: 10000 })
        .toEqual(
          // One batch shares a database timestamp, so compare as a set.
          ['app_opened', 'hospital_list_opened', 'sos_opened', 'trip_started', 'wallet_opened'],
        );
      const rows = await events(pool);
      const props = (name: string) => rows.find((e) => e.event === name)?.props;
      expect(props('app_opened')).toMatchObject({ lang: 'en', online: true });
      expect(props('trip_started')).toEqual({ tab: 'trips', lang: 'en' });
      expect(props('hospital_list_opened')).toEqual({ tab: 'sos', lang: 'en' });
      // Nothing personal is stored with the event.
      const text = JSON.stringify(rows);
      for (const secret of ['Dao', '00000000-0000-4000-8000-000000000006'])
        expect(text).not.toContain(secret);
    });
    await pool.query('DELETE FROM pilot_events WHERE tenant_id=$1', [travellerTenant]);
  });
});
