import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

test('traveller app shell: trip-phase home, five tabs, accessible and 320px-safe', async ({
  page,
}, info) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Dao · unrelated traveller' });
    const nav = page.getByRole('navigation', { name: 'Traveller navigation' });
    await expect(nav).toBeVisible();
    await expect(page).toHaveURL(/\/app#overview$/);
    for (const name of ['Home', 'Trips', 'SOS', 'Claims', 'Me'])
      await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Demonstration · synthetic data')).toBeVisible();
    await expect(page.getByText('not a monitored emergency service')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('traveller-home.png'), fullPage: true });

    await nav.getByRole('link', { name: 'Trips', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Trips', level: 1 })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Trips' })).toHaveAttribute('aria-current', 'page');

    // SOS v1 (ADR-030, tests/browser/sos.spec.ts) never implies a monitored service.
    await nav.getByRole('link', { name: 'SOS', exact: true }).click();
    await expect(page.getByText('This is not a monitored emergency service.')).toBeVisible();

    await nav.getByRole('link', { name: 'Me', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

    // The insurance form opens inside the shell with Trips still current.
    await page.goto('/app#new');
    await expect(nav.getByRole('link', { name: 'Trips' })).toHaveAttribute('aria-current', 'page');

    // Desktop (13 Dec retest U4): the column widens to 720px instead of staying phone-width.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/app#home');
    const main = page.locator('.traveller-main');
    await expect(main).toBeVisible();
    const mainWidth = (await main.boundingBox())?.width ?? 0;
    expect(mainWidth).toBeGreaterThan(700);
    expect(mainWidth).toBeLessThanOrEqual(720);
    const barWidth = (await nav.boundingBox())?.width ?? 0;
    expect(Math.abs(barWidth - mainWidth)).toBeLessThanOrEqual(2);
    await page.screenshot({ path: info.outputPath('traveller-home-desktop.png'), fullPage: true });

    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto('/app#home');
    await expect(nav).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(await axe(page)).toEqual([]);
  });
});

test('without the flag a traveller keeps the current travel desk', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toHaveCount(0);
});

test('pulling the trips list down reloads it; the Refresh button does the same', async ({
  page,
}, info) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Dao · unrelated traveller' });
    await page
      .getByRole('navigation', { name: 'Traveller navigation' })
      .getByRole('link', { name: 'Trips' })
      .click();
    await expect(page.getByRole('heading', { name: 'Trips', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible();

    // A real touch drag from the top of the page (ADR-069): 200px of finger is 96px of pull.
    const cdp = await page.context().newCDPSession(page);
    const box = (await page.locator('.ptr').boundingBox())!;
    const x = box.x + box.width / 2;
    const touch = (type: string, y: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      });
    const reloaded = page.waitForResponse((r) => r.url().endsWith('/api/v1/cases') && r.ok());
    await touch('touchStart', box.y + 10);
    for (let y = 40; y <= 200; y += 40) await touch('touchMove', box.y + 10 + y);
    await expect(page.locator('.ptr-hint')).toHaveText('Release to refresh');
    await page.screenshot({ path: info.outputPath('trips-pull.png') });
    await touch('touchEnd', 0);
    await reloaded;
    await expect(page.getByRole('status').filter({ hasText: /^Updated \d\d:\d\d$/ })).toBeVisible();

    const again = page.waitForResponse((r) => r.url().endsWith('/api/v1/cases') && r.ok());
    await page.getByRole('button', { name: 'Refresh' }).click();
    await again;
    expect(await axe(page)).toEqual([]);
  });
});
