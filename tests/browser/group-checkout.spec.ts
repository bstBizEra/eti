import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { withTenantFlag } from './flags.fixture.js';

// Group tour insurance checkout (ADR-056) on the desktop and phone projects. The operator is
// the seeded Sone (submitter) and Phet (preparer) agency; every traveller and payment is
// synthetic, and the mock payment always succeeds.
const flag = 'group.checkout';
const operatorTenant = '00000000-0000-4000-8000-000000000102';

async function axe(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

async function signIn(page: Page, account: string) {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: account });
  await expect(page.getByRole('heading', { name: 'Your journeys, in view.' })).toBeVisible();
}

async function chooseDestination(page: Page) {
  const places = await (await page.request.get('/reference/lao-places.json')).json();
  const province = places.provinces[0];
  const district = places.districts.find((row: { pid: number }) => row.pid === province.pid);
  const picker = page.locator('.group-checkout .place-picker');
  await picker.getByLabel('Province').selectOption(String(province.pid));
  await picker.getByLabel('District').selectOption(String(district.did));
}

const noScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('the group checkout stays hidden while its flag is off', async ({ page }) => {
  await signIn(page, 'Sone · tour operator');
  await expect(page.getByRole('link', { name: 'Group tour insurance' })).toHaveCount(0);
  await page.goto('/#group-insurance');
  await expect(page.getByRole('heading', { name: 'Insure your tour group' })).toHaveCount(0);
});

test('a tour operator insures a group: roster, price, mock payment and certificates', async ({
  page,
}, info) => {
  await withTenantFlag(flag, operatorTenant, async () => {
    await signIn(page, 'Sone · tour operator');
    await page.goto('/#group-insurance');
    await expect(page.getByRole('heading', { name: 'Insure your tour group' })).toBeVisible();
    await expect(page.locator('.gc-steps [aria-current="step"]')).toContainText('Trip');
    await chooseDestination(page);
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Continue to travellers' }).click();

    // One row typed, three pasted from a spreadsheet (one with a bad date is reported).
    await page.getByLabel('Full name 1').fill('Specimen Group Browser One');
    await page.getByLabel('Date of birth 1').fill('1988-04-12');
    await page.getByLabel('Travel document number 1').fill('TEST-GCB-001');
    await page.getByRole('button', { name: 'Paste from a spreadsheet' }).click();
    await page
      .getByLabel('Rows to add')
      .fill(
        'Specimen Group Browser Two\tTH\t1990-02-03\tTEST-GCB-002\nSpecimen Group Browser Three,VN,1979-11-30,TEST-GCB-003\nSpecimen Bad Date,LA,1990-13-01,TEST-GCB-X',
      );
    await page.getByRole('button', { name: 'Add pasted rows' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Line 3' })).toBeVisible();
    await page
      .getByLabel('Rows to add')
      .fill('Specimen Group Browser Four,LA,2001-06-15,TEST-GCB-004');
    await page.getByRole('button', { name: 'Add pasted rows' }).click();
    await expect(page.getByText('4 travellers', { exact: true })).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('roster.png'), fullPage: true });
    await page.getByRole('button', { name: 'Save roster and continue' }).click();

    // Price: per person x travellers = total; no insurer is pre-selected.
    await expect(page.getByRole('heading', { name: 'Choose cover for the group' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Choose an insurer to continue' }),
    ).toBeDisabled();
    const price = page.locator('.gc-price');
    await expect(price).toContainText('LAK 185,000');
    await expect(price).toContainText('× 4');
    await expect(price).toContainText('LAK 740,000');
    await page.getByRole('radio', { name: /Platinum/ }).check();
    await expect(price).toContainText('LAK 850,000');
    await page.getByRole('radio', { name: /Gold/ }).check();
    await page.getByRole('radio', { name: 'Placeholder insurer B' }).check();
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Continue to review' }).click();

    // Pay waits for both confirmations; the mock always succeeds.
    const pay = page.getByRole('button', { name: 'Pay LAK 740,000 (mock)' });
    await expect(pay).toBeDisabled();
    await page.getByLabel('I checked every traveller against their travel document').check();
    await page.getByLabel('I accept the demonstration terms of this package').check();
    expect(await axe(page)).toEqual([]);
    await pay.click();

    await expect(page.getByRole('heading', { name: 'Payment successful (mock)' })).toBeVisible();
    await expect(page.getByText(/^DEMO-[0-9A-F]{8}-01$/)).toBeVisible();
    const certificates = page.locator('.gc-cert');
    await expect(certificates).toHaveCount(4);
    await expect(certificates.first()).toContainText('Specimen Group Browser One');
    await expect(certificates.first()).toContainText(/ET-\d{4}-[0-9A-F]{8}-T001/);
    await expect(certificates.first().getByRole('img')).toBeVisible();
    await expect(
      page.getByText('Insurer confirmation waits for the TeleTour approval of this group'),
    ).toBeVisible();
    expect(await noScroll(page)).toBe(true);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('certificates.png'), fullPage: true });

    // Reload returns to the certificates; the case page shows the paid stage.
    const id = page.url().split('#group-insurance/')[1];
    expect(id).toBeTruthy();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Payment successful (mock)' })).toBeVisible();
    await page.getByRole('link', { name: 'Open in Insure Application' }).click();
    await expect(
      page.locator('.page-heading').getByText('Paid · awaiting insurer', { exact: true }),
    ).toBeVisible();

    // A certificate QR opens the dual-status verification, which never claims cover.
    await page.goto('/#group-insurance/' + id);
    await page.locator('.gc-cert').first().getByRole('link', { name: 'Open verification' }).click();
    await expect(page).toHaveURL(/#verify\//);

    // Lao: the checkout heading and success copy are translated.
    await page.goto('/#group-insurance/' + id);
    await page.getByRole('button', { name: 'ພາສາລາວ' }).first().click();
    await expect(page.getByRole('heading', { name: 'ເຮັດປະກັນໄພໃຫ້ກຸ່ມທົວຂອງທ່ານ' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'ຊຳລະສຳເລັດ (ຈຳລອງ)' })).toBeVisible();
    expect(await noScroll(page)).toBe(true);
  });
});

test('a preparer builds the group but cannot pay', async ({ page }) => {
  await withTenantFlag(flag, operatorTenant, async () => {
    await signIn(page, 'Phet · tour preparer');
    await page.goto('/#group-insurance');
    await chooseDestination(page);
    await page.getByRole('button', { name: 'Continue to travellers' }).click();
    await page.getByLabel('Full name 1').fill('Specimen Preparer Traveller');
    await page.getByLabel('Date of birth 1').fill('1992-03-04');
    await page.getByLabel('Travel document number 1').fill('TEST-GCP-001');
    await page.getByRole('button', { name: 'Save roster and continue' }).click();
    await page.getByRole('radio', { name: 'Placeholder insurer A' }).check();
    await page.getByRole('button', { name: 'Continue to review' }).click();
    await page.getByLabel('I checked every traveller against their travel document').check();
    await page.getByLabel('I accept the demonstration terms of this package').check();
    await expect(
      page.getByText('Only a submitter in your agency can pay. Your roster and choices are saved.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pay / })).toBeDisabled();
  });
});
