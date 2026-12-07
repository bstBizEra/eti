import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Hospital finder (ADR-029) inside the traveller app, at phone width. Directory rows are
// the synthetic samples from the dev seed (scripts/database.ts).

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

async function signIn(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page
    .getByLabel('Demonstration account')
    .selectOption({ label: 'Dao · unrelated traveller' });
  await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
}

const cards = (page: Page) => page.getByRole('list', { name: 'Facilities' }).getByRole('listitem');

test('hospital finder: list, province filter, cover note and no map provider', async ({
  page,
}, info) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await signIn(page);
    // Reached from the SOS tab.
    const nav = page.getByRole('navigation', { name: 'Traveller navigation' });
    await nav.getByRole('link', { name: 'SOS', exact: true }).click();
    await page.getByRole('link', { name: 'Find a hospital or clinic' }).click();
    await expect(
      page.getByRole('heading', { name: 'Hospitals and clinics', level: 1 }),
    ).toBeVisible();
    await expect(nav.getByRole('link', { name: 'SOS' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('not a monitored emergency service')).toBeVisible();
    await expect(page.getByText('Map view is not available yet')).toBeVisible();

    // No trip in focus: no province chosen, every active sample facility listed.
    await expect(page.getByLabel('Province')).toHaveValue('');
    await expect(cards(page)).toHaveCount(5);
    await expect(page.getByText('Synthetic Retired Clinic (sample)')).toHaveCount(0);

    const capital = cards(page).filter({ hasText: 'Synthetic Capital Hospital (sample)' });
    await expect(capital.getByText('24-hour emergency', { exact: true })).toBeVisible();
    await expect(capital.getByRole('link', { name: /Call \+856 00 000 0101/ })).toHaveAttribute(
      'href',
      'tel:+856000000101',
    );
    await expect(capital.getByText('Verified 20 Nov 2026')).toBeVisible();
    await expect(capital.getByText('Synthetic sample data (development seed)')).toBeVisible();
    await expect(capital.getByText('Confirm cover with your insurer')).toBeVisible();
    const riverside = cards(page).filter({ hasText: 'Synthetic Riverside Clinic (sample)' });
    await expect(riverside.getByText('Unverified listing')).toBeVisible();
    await expect(riverside.getByText('No 24-hour emergency listed')).toBeVisible();
    // Never a coverage claim.
    await expect(page.getByText(/^(covered|in network|insurer network)$/i)).toHaveCount(0);

    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('hospitals-list.png'), fullPage: true });

    await page.getByLabel('Province').selectOption({ label: 'Louangphabang (Luang Prabang)' });
    await expect(cards(page)).toHaveCount(2);
    await expect(cards(page).first()).toContainText('Synthetic Provincial Hospital (sample)');
    await expect(cards(page).nth(1)).toContainText('Synthetic Old Town Clinic (sample)');
    await expect(cards(page).nth(1).getByText('No phone number listed.')).toBeVisible();

    await page.getByLabel('Province').selectOption({ label: 'Xaisomboun (Xaysomboun)' });
    await expect(
      page.getByText('No facilities are listed in Xaisomboun (Xaysomboun) yet.'),
    ).toBeVisible();

    // Lao names, still readable at 320px with no sideways scroll.
    await page.getByLabel('Province').selectOption('');
    await page.getByRole('button', { name: /Switch language/ }).click();
    await expect(page.getByText('ໂຮງໝໍແຂວງ ຈຳລອງ (ຕົວຢ່າງ)')).toBeVisible();
    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('hospitals-lao-320.png'), fullPage: true });
    await page.getByRole('button', { name: /Switch language/ }).click();
  });
});

test('near me: denied location falls back to the province filter', async ({ page, context }) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await context.clearPermissions();
    await signIn(page);
    await page.goto('/app#hospitals');
    await expect(cards(page)).toHaveCount(5);
    // Location is asked for only after the tap, with the reason shown beside the button.
    await expect(page.getByText('It is not sent to eTravel.')).toBeVisible();
    await page.getByRole('button', { name: 'Sort by distance (near me)' }).click();
    await expect(page.getByText('Location permission was not given.')).toBeVisible();
    await expect(page.getByText('Choose a province to see facilities there.')).toBeVisible();
    await expect(page.getByLabel('Province')).toBeFocused();
    await expect(page.getByText(/away$/)).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
  });
});

test('near me: a granted position sorts by distance on the phone', async ({ page, context }) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await signIn(page);
    await context.grantPermissions(['geolocation']);
    // Close to the synthetic Luang Prabang sample.
    await context.setGeolocation({ latitude: 19.89, longitude: 102.14 });
    await page.goto('/app#hospitals');
    await page.getByLabel('Province').selectOption({ label: 'Champasak' });
    await expect(cards(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'Sort by distance (near me)' }).click();
    await expect(page.getByText('Sorted by straight-line distance')).toBeVisible();
    await expect(page.getByLabel('Province')).toHaveValue('');
    await expect(cards(page)).toHaveCount(5);
    await expect(cards(page).first()).toContainText('Synthetic Provincial Hospital (sample)');
    await expect(cards(page).first()).toContainText(/About \d+ m away/);
    // The clinic without a map position is listed last.
    await expect(cards(page).last()).toContainText('Synthetic Old Town Clinic (sample)');
  });
});

test('offline: the last fetched list opens from the phone with its date', async ({
  page,
  context,
}, info) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await signIn(page);
    await page.goto('/app#hospitals');
    await expect(cards(page)).toHaveCount(5);
    await page.getByLabel('Province').selectOption({ label: 'Louangphabang (Luang Prabang)' });
    await expect(cards(page)).toHaveCount(2);

    await context.setOffline(true);
    try {
      const nav = page.getByRole('navigation', { name: 'Traveller navigation' });
      await nav.getByRole('link', { name: 'Home', exact: true }).click();
      await page.getByRole('link', { name: 'Hospitals', exact: true }).click();
      await expect(page.getByText(/Saved list from \d+ \w+ \d{4}/)).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(cards(page)).toHaveCount(5);
      await page.getByLabel('Province').selectOption({ label: 'Louangphabang (Luang Prabang)' });
      await expect(cards(page)).toHaveCount(2);
      await expect(page.getByText(/Saved list from/)).toBeVisible();
      // A province never fetched has no saved copy, and says so.
      await page.getByLabel('Province').selectOption({ label: 'Bokeo' });
      await expect(page.getByText('no saved copy exists for this choice')).toBeVisible();
      await page.getByLabel('Province').selectOption({ label: 'Louangphabang (Luang Prabang)' });
      await expect(cards(page)).toHaveCount(2);
      expect(await axe(page)).toEqual([]);
      await page.screenshot({ path: info.outputPath('hospitals-offline.png'), fullPage: true });
    } finally {
      await context.setOffline(false);
    }
  });
});
