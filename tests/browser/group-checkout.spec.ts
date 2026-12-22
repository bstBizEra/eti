import { test, expect, type Page } from '@playwright/test';
import { formatShortRef, shortRefFromToken } from '../../shared/qrRef.js';
import { axe } from './page.fixture.js';
import { withTenantFlag } from './flags.fixture.js';

// Group tour insurance checkout (ADR-056) on the desktop and phone projects. The operator is
// the seeded Sone (submitter) and Phet (preparer) agency; every traveller and payment is
// synthetic, and the mock payment succeeds unless a decline is simulated (audit G6).
const flag = 'group.checkout';
const operatorTenant = '00000000-0000-4000-8000-000000000102';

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
    await page.getByLabel('Gender 1').selectOption('F');
    await page.getByLabel('Date of birth 1').fill('1988-04-12');
    await page.getByLabel('Travel document number 1').fill('TEST-GCB-001');
    await page.getByRole('button', { name: 'Paste from a spreadsheet' }).click();
    await page
      .getByLabel('Rows to add')
      .fill(
        'Specimen Group Browser Two\tTH\t1990-02-03\tTEST-GCB-002\tM\nSpecimen Group Browser Three,VN,1979-11-30,TEST-GCB-003,female\nSpecimen Bad Date,LA,1990-13-01,TEST-GCB-X,M',
      );
    await page.getByRole('button', { name: 'Add pasted rows' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Line 3' })).toBeVisible();
    await page
      .getByLabel('Rows to add')
      .fill('Specimen Group Browser Four,LA,2001-06-15,TEST-GCB-004,X');
    await page.getByRole('button', { name: 'Add pasted rows' }).click();
    await expect(page.getByText('4 travellers', { exact: true })).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('roster.png'), fullPage: true });
    await page.getByRole('button', { name: 'Save roster and continue' }).click();

    // Price: per person x travellers = total; no insurer is pre-selected.
    await expect(page.getByRole('heading', { name: 'Choose cover for the group' })).toBeVisible();
    // ADR-066: the step change is announced, past steps say so in words, and the save shows
    // a dismissible toast with a 44px close button.
    await expect(page.locator('[data-announcer]')).toHaveText('Step 3 of 5: Cover & price');
    await expect(page.locator('.gc-steps li').first()).toContainText('Completed');
    const toast = page.locator('.toast-region .toast');
    await expect(toast).toContainText('Travellers saved.');
    // Measure after the entry animation: a box read mid-translate can come back a few
    // millionths of a pixel short (43.99994), so compare whole CSS pixels.
    await toast.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    expect(
      Math.round((await toast.getByRole('button', { name: 'Dismiss' }).boundingBox())!.height),
    ).toBeGreaterThanOrEqual(44);
    await toast.getByRole('button', { name: 'Dismiss' }).click();
    await expect(toast).toHaveCount(0);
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

    // Pay waits for both confirmations.
    const pay = page.getByRole('button', { name: 'Pay LAK 740,000 (mock)' });
    await expect(pay).toBeDisabled();
    await page.getByLabel('I checked every traveller against their travel document').check();
    await page.getByLabel('I accept the demonstration terms of this package').check();
    expect(await axe(page)).toEqual([]);
    // Audit G6: a simulated decline keeps the operator here to retry; no certificate yet.
    await page.getByRole('button', { name: 'Simulate a declined payment (mock)' }).click();
    await expect(page.getByTestId('gc-payment-declined')).toBeVisible();
    await expect(page.locator('.gc-cert')).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await pay.click();

    await expect(page.getByRole('heading', { name: 'Payment successful (mock)' })).toBeVisible();
    await expect(page.getByText(/^DEMO-[0-9A-F]{8}-02$/)).toBeVisible();
    const certificates = page.locator('.gc-cert');
    await expect(certificates).toHaveCount(4);
    await expect(certificates.first()).toContainText('Specimen Group Browser One');
    await expect(certificates.first()).toContainText(/ET-\d{4}-[0-9A-F]{8}-T001/);
    await expect(certificates.first().getByRole('img')).toBeVisible();
    // Finding 7: the 8-character reference printed under the QR derives from its token.
    const href = await certificates
      .first()
      .getByRole('link', { name: 'Open verification' })
      .getAttribute('href');
    const expectedRef = formatShortRef(await shortRefFromToken(href!.split('/').pop()!));
    await expect(certificates.first().locator('.qr-reference')).toHaveText(
      `Reference ${expectedRef}`,
    );
    await expect(
      page.getByText('Insurer confirmation waits for the TeleTour approval of this group'),
    ).toBeVisible();
    expect(await noScroll(page)).toBe(true);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('certificates.png'), fullPage: true });

    // Reload returns to the certificates; the case page shows the paid stage.
    const id = page.url().split('#group-insurance/')[1];
    expect(id).toBeTruthy();

    // Per-traveller ePolicy: one A4 sheet with the demonstration watermark, printed to PDF.
    await certificates.nth(1).getByRole('link', { name: 'ePolicy PDF' }).click();
    const sheet = page.locator('.epolicy-sheet');
    await expect(sheet).toContainText('Specimen Group Browser Two');
    await expect(sheet).toContainText(/ET-\d{4}-[0-9A-F]{8}-T002/);
    await expect(sheet.locator('.epolicy-watermark')).toHaveAttribute(
      'data-text',
      'DEMONSTRATION · NOT VALID COVER',
    );
    // Audit M2: a printed warning in both languages, and the watermark above the tables.
    await expect(sheet.locator('.ep-warning')).toHaveText(
      /ບໍ່ແມ່ນຄວາມຄຸ້ມຄອງທີ່ໃຊ້ໄດ້.*DEMONSTRATION · NOT VALID COVER/,
    );
    await expect(sheet.locator('.epolicy-watermark')).toHaveCSS('z-index', '2');
    await expect(sheet).not.toContainText('TEST-GCB-002');
    await expect(sheet.locator('.ep-insured tbody td').nth(2)).toHaveText('ຊາຍ / M');
    // Bilingual policy schedule layout (20260325 template), Lao loaded even in English.
    await expect(sheet.getByRole('heading', { name: /ລາຍຊື່ຜູ້ຖືກປະກັນ.*Insured List/ })).toBeVisible();
    await expect(sheet.getByRole('img', { name: 'Ministry of Public Security' })).toBeVisible();
    await expect(sheet.getByRole('img', { name: /^Verification QR/ })).toBeVisible();
    await expect(page).toHaveTitle(/^ePolicy-ET-\d{4}-[0-9A-F]{8}-T002$/);
    expect(await axe(page)).toEqual([]);
    expect(await noScroll(page)).toBe(true);
    if (info.project.name === 'desktop') {
      const pdf = await page.pdf({ format: 'A4', printBackground: true });
      // One page: the count of page objects in the generated PDF.
      expect(pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)?.length).toBe(1);
      await info.attach('epolicy.pdf', { body: pdf, contentType: 'application/pdf' });
    }
    await page.getByRole('link', { name: 'Back to certificates' }).click();
    await expect(page.getByRole('heading', { name: 'Payment successful (mock)' })).toBeVisible();

    // The whole group's schedule lists every insured traveller on one document.
    await page.getByRole('link', { name: 'Group policy schedule (PDF)' }).click();
    const group = page.locator('.epolicy-sheet');
    await expect(group.locator('.ep-insured tbody tr')).toHaveCount(4);
    await expect(page).toHaveTitle(/^ePolicy-ET-\d{4}-[0-9A-F]{8}$/);
    expect(await axe(page)).toEqual([]);
    expect(await noScroll(page)).toBe(true);
    if (info.project.name === 'desktop') {
      const pdf = await page.pdf({ format: 'A4', printBackground: true });
      await info.attach('group-schedule.pdf', { body: pdf, contentType: 'application/pdf' });
    }
    await page.getByRole('link', { name: 'Back to certificates' }).click();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Payment successful (mock)' })).toBeVisible();
    await page.getByRole('link', { name: 'Open in Insurance application' }).click();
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
    await page.getByLabel('Gender 1').selectOption('M');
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

// ADR-110: LaoQR through the test gateway. The gateway itself is covered in
// tests/easypos.test.ts; here the simulator's answers are relabelled on their way to the page.
test('an agency scans a LaoQR code, comes back later and gets the certificates once it is paid', async ({
  page,
}, info) => {
  await withTenantFlag(flag, operatorTenant, async () => {
    const relabel = (d: { payments: { method: string; attempts: object[] }[] }) => {
      for (const p of d.payments)
        p.attempts = p.attempts.map((a) => ({ ...a, provider: 'easypos-sandbox' }));
      return d;
    };
    await page.route('**/api/v1/me', async (route) => {
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      await route.fulfill({ response, json: { ...(await response.json()), laoQrGateway: true } });
    });
    await signIn(page, 'Sone · tour operator');
    const me = await (await page.request.get('/api/v1/me')).json();
    const headers = {
      Origin: new URL(page.url()).origin,
      'X-CSRF-Token': me.csrf,
      'X-Tenant-ID': me.tenantId,
    };
    const send = async (path: string, data: object) => {
      const answer = await page.request.post('/api/v1' + path, { headers, data });
      expect(answer.ok(), path + (await answer.text())).toBe(true);
      return answer.json();
    };
    const key = () => ({ idempotencyKey: crypto.randomUUID() });
    const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const draft = await send('/cases', {
      kind: 'group',
      destination: 'Luang Prabang',
      startDate: day(3),
      endDate: day(7),
      travellers: [1, 2].map((n) => ({
        name: `Specimen Gateway Traveller ${n}`,
        nationality: 'LA',
        birthDate: '1990-01-01',
        documentNumber: `TEST-GWB-${n}`,
        gender: 'F',
      })),
      itinerary: [],
    });
    let attemptId = '';
    // What the server does with a gateway: an open attempt and the unpaid case.
    await page.route(`**/api/v1/group-checkout/cases/${draft.id}/pay`, async (route) => {
      const body = route.request().postDataJSON();
      await send(`/cases/${draft.id}/submit`, { ...key(), expectedVersion: 1, attested: true });
      const quoted = await send(`/cases/${draft.id}/quotes`, {
        productId: body.productId,
        insurerId: body.insurerId,
      });
      const q = quoted.quotes[0];
      await send(`/quotes/${q.id}/accept`, { termsVersion: q.termsVersion, accepted: true });
      const payment = await send(`/quotes/${q.id}/payment`, { ...key(), method: 'lao_qr' });
      attemptId = (await send(`/payments/${payment.id}/attempts`, key())).id;
      const d = await page.request.get(`/api/v1/cases/${draft.id}`, { headers });
      await route.fulfill({ status: 201, json: relabel(await d.json()) });
    });
    await page.route(`**/api/v1/cases/${draft.id}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: relabel(await response.json()) });
    });
    await page.route('**/api/v1/payment-attempts/*', async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), provider: 'easypos-sandbox' },
      });
    });

    await page.goto('/#group-insurance/' + draft.id);
    await page.getByRole('radio', { name: /Platinum/ }).check();
    await page.getByRole('radio', { name: 'Placeholder insurer B' }).check();
    await page.getByRole('button', { name: 'Continue to review' }).click();
    await page.getByLabel('I checked every traveller against their travel document').check();
    await page.getByLabel('I accept the demonstration terms of this package').check();
    // Nothing here says that a bank approves by itself, and only card can be simulated.
    await expect(page.getByRole('button', { name: /Simulate a declined/ })).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Show LaoQR code' }).click();

    const code = page.getByRole('img', { name: 'Test LaoQR code. Do not pay it with real money.' });
    await expect(code).toBeVisible();
    await expect(page.getByRole('timer')).toBeVisible();
    await expect(page.locator('.pay-facts')).toContainText('LAK 425,000');
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    expect(await noScroll(page)).toBe(true);
    await page.screenshot({ path: info.outputPath('group-laoqr.png'), fullPage: true });

    // Closing the page loses nothing: the same code and choices come back.
    await page.reload();
    await expect(code).toBeVisible();
    await expect(page.locator('.gc-summary')).toContainText('Platinum');
    await expect(page.locator('.gc-summary')).toContainText('Placeholder insurer B');

    // The bank answers while the page waits: certificates follow without another press.
    await send(`/payment-attempts/${attemptId}/simulate`, { outcome: 'success' });
    await expect(page.getByRole('heading', { name: 'Payment successful (mock)' })).toBeVisible({
      timeout: 20000,
    });
    await expect(page.locator('.gc-cert')).toHaveCount(2);
    expect(await axe(page)).toEqual([]);
  });
});
