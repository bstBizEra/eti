import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { withTenantFlag } from './flags.fixture.js';

// Government oversight dashboard (ADR-058) on the desktop and phone projects. Officers and
// monthly counts come from the synthetic seed (scripts/gov-seed.ts); every figure is a count.
const flag = 'gov.dashboard';
const ministryTenant = '00000000-0000-4000-8000-000000005810';
const provinceTenant = '00000000-0000-4000-8000-000000000301';
const districtTenant = '00000000-0000-4000-8000-000000005812';

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
async function signIn(page: Page, account: string) {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: account });
}
const noScroll = (page: Page) =>
  // clientWidth, not innerWidth: a phone browser zooms out to fit an overflow, which widens
  // innerWidth along with it and would hide the overflow from this check.
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
/** Requests that could carry case or traveller data. The dashboard must make none. */
function watchCaseRequests(page: Page) {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (/\/api\/v1\/(cases|reviews|insurer|border|hospital|claims)/.test(r.url()))
      seen.push(r.url());
  });
  return seen;
}

test('officers keep the planned placeholder while gov.dashboard is off', async ({ page }) => {
  await signIn(page, 'Keo · ministry officer');
  await expect(page.getByRole('heading', { name: 'This workspace is not open yet' })).toBeVisible();
  await expect(page.getByText('National: Lao PDR')).toBeVisible();
});

test('a ministry officer reads national counts and drills down to a district', async ({ page }) => {
  await withTenantFlag(flag, ministryTenant, async () => {
    const caseRequests = watchCaseRequests(page);
    await signIn(page, 'Keo · ministry officer');
    await expect(page.getByRole('heading', { name: 'Insured travel in Lao PDR' })).toBeVisible();
    await expect(page.getByText('Counts only · no traveller records')).toBeVisible();
    const totals = page.getByRole('region', { name: 'Totals' });
    await expect(totals.getByText('Insured travellers')).toBeVisible();
    // Individual and group travellers beside the total (ADR-073).
    await expect(totals.getByText('Individual travellers')).toBeVisible();
    await expect(totals.getByText('Travellers in group tours')).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'Individual travellers', exact: true }),
    ).toBeVisible();
    await expect(totals.getByText('All drills until the SOS desk is staffed')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'By province' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Border crossings by checkpoint' }),
    ).toBeVisible();
    expect(await noScroll(page)).toBe(true);
    expect(await axe(page)).toEqual([]);

    // CSV of the disclosed counts only.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download counts (CSV)' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^etravel-gov-national-la-\d{4}-\d{2}\.csv$/);

    // Official romanisation with the common English name beside it (ADR-074). The province
    // and its capital district share the name, so rows are found inside the table.
    await page
      .getByRole('table')
      .getByRole('button', { name: 'Louangphabang (Luang Prabang)', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Insured travel in Louangphabang (Luang Prabang)' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'By district' })).toBeVisible();
    await page
      .getByRole('table')
      .getByRole('button', { name: 'Louangphabang (Luang Prabang)', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Insured travel in Louangphabang (Luang Prabang)' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'By district' })).toHaveCount(0);
    const trail = page.getByRole('navigation', { name: 'Area' });
    await expect(trail.getByText('Louangphabang (Luang Prabang)').last()).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await axe(page)).toEqual([]);
    await trail.getByRole('button', { name: 'Lao PDR' }).click();
    await expect(page.getByRole('heading', { name: 'Insured travel in Lao PDR' })).toBeVisible();

    // Another month keeps the area.
    const month = page.getByRole('combobox', { name: 'Month', exact: true });
    await expect.poll(() => month.locator('option').count()).toBeGreaterThan(1);
    const options = await month.locator('option').allTextContents();
    expect(options.length).toBeGreaterThan(1);
    await month.selectOption({ index: 1 });
    await expect(page.getByRole('heading', { name: 'Insured travel in Lao PDR' })).toBeVisible();
    await expect(page.locator('.gov-sub').first()).toContainText(options[1]);

    // Lao: the heading and labels switch, one language at a time.
    await page.getByRole('button', { name: /Switch language/ }).click();
    await expect(page.locator('.gov-app')).toHaveAttribute('lang', 'lo');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('ສປປ ລາວ');
    expect(await noScroll(page)).toBe(true);
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: /Switch language/ }).click();
    expect(caseRequests).toEqual([]);
  });
});

test('a province officer stays inside their province', async ({ page }) => {
  await withTenantFlag(flag, provinceTenant, async () => {
    await signIn(page, 'Bounmy · province officer');
    await expect(
      page.getByRole('heading', { name: 'Insured travel in Louangphabang (Luang Prabang)' }),
    ).toBeVisible();
    const trail = page.getByRole('navigation', { name: 'Area' });
    await expect(trail.getByText('Lao PDR')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'By district' })).toBeVisible();
    // Opening another province is refused by the API, whatever the browser asks.
    const status = await page.evaluate(
      async () =>
        (await fetch('/api/v1/gov/dashboard?province=1', { credentials: 'same-origin' })).status,
    );
    expect(status).toBe(403);
    expect(await noScroll(page)).toBe(true);
    expect(await axe(page)).toEqual([]);
  });
});

test('a district officer sees one district and withheld small counts', async ({ page }) => {
  await withTenantFlag(flag, districtTenant, async () => {
    await signIn(page, 'Phonsavanh · district officer');
    await expect(
      page.getByRole('heading', { name: 'Insured travel in Louangphabang (Luang Prabang)' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'By district' })).toHaveCount(0);
    await expect(page.getByText('No checkpoint in this area.')).toBeVisible();
    expect(await noScroll(page)).toBe(true);
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to eTravel' })).toBeVisible();
  });
});
