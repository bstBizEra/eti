import { test, expect, type Page } from '@playwright/test';
import { axe } from './page.fixture.js';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Phase 1 step 4 (ADR-027): phone purchase with synthetic LaoQR payment states inside the
// traveller app. Everything is the demonstration simulator; no money moves.
test.use({ viewport: { width: 390, height: 844 } });

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

async function signIn(page: Page) {
  await page.goto('/');
  await page
    .getByLabel('Demonstration account')
    .selectOption({ label: 'Dao · unrelated traveller' });
  await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
  const me = await (await page.request.get('/api/v1/me')).json();
  return { Origin: 'http://127.0.0.1:5182', 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId };
}

async function draftCase(page: Page, headers: Record<string, string>, label: string) {
  const created = await page.request.post('/api/v1/cases', {
    headers,
    data: {
      kind: 'individual',
      destination: `${label} ${Date.now()}`,
      startDate: day(10),
      endDate: day(12),
      travellers: [
        {
          name: 'Synthetic Payment Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'TEST-PAYMENT',
        },
      ],
      itinerary: [],
    },
  });
  expect(created.ok()).toBe(true);
  return created.json();
}

test('LaoQR purchase on a phone: pending, timeout, new QR, success, receipt and three statuses', async ({
  page,
}, info) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    const headers = await signIn(page);
    const c = await draftCase(page, headers, 'LaoQR journey');
    await page.goto('/app#case/' + c.id);
    // Step 2 on the phone: package suggestion with its reason, and a sticky save action.
    await expect(
      page.getByText('Gold suggested: your 3-day trip is in the 2–3 day band.'),
    ).toBeVisible();
    await expect(page.getByText('Platinum starts at 4 days.')).toBeVisible();
    const saveBar = page.locator('.save-bar');
    expect(await saveBar.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    await page.getByLabel('I have checked the traveller details').check();
    const submit = page.getByRole('button', { name: 'Submit application' });
    expect(await submit.evaluate((el) => getComputedStyle(el.parentElement!).position)).toBe(
      'sticky',
    );
    await submit.click();

    // Step 3: quote, accept, then LaoQR first and card second. The case refresh after
    // submitting can land just after the pick and swap the radios for the chosen-cover summary
    // (the pick is kept), so click, then check the pick took effect in either view.
    await page.getByRole('radio', { name: 'Placeholder insurer B' }).click();
    await expect(page.getByText('Choose an insurer to get a quote.')).toHaveCount(0);
    await expect(page.getByText('Placeholder insurer B').first()).toBeVisible();
    await page.getByRole('button', { name: 'Get demonstration quote' }).click();
    await page.getByLabel('I confirm the listed travellers').check();
    await page.getByRole('button', { name: 'Accept demonstration terms' }).click();
    const methods = page.getByRole('group', { name: 'How would you like to pay?' });
    await expect(methods.getByRole('radio')).toHaveCount(2);
    await expect(methods.getByRole('radio').nth(0)).toHaveAccessibleName(/LaoQR/);
    await expect(methods.getByRole('radio').nth(1)).toHaveAccessibleName(/Card/);
    await expect(methods.getByRole('radio', { name: /LaoQR/ })).toBeChecked();
    await expect(page.getByText('Demonstration payment · no money moves')).toBeVisible();
    await page.getByRole('button', { name: 'Show LaoQR code' }).click();

    // Pending: QR, amount, reference and countdown.
    await expect(page.getByRole('heading', { name: 'Waiting for payment' })).toBeVisible();
    await expect(page.getByRole('img', { name: /Demonstration LaoQR code/ })).toBeVisible();
    await expect(page.getByText('Demonstration QR · not payable')).toBeVisible();
    await expect(page.locator('.pay-facts')).toContainText('LAK');
    await expect(page.locator('.pay-facts code')).toHaveText(/^DEMO-[0-9A-F]{8}-01$/);
    await expect(page.getByRole('timer')).toHaveText(/^[45]:\d\d$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('laoqr-pending.png'), fullPage: true });

    // Timed out: the code can no longer be paid; a new QR replaces it.
    await page.getByRole('button', { name: 'Simulate: QR code expires' }).click();
    await expect(
      page.getByRole('heading', { name: 'QR code expired · no money moved' }),
    ).toBeVisible();
    await expect(page.getByRole('img', { name: /Demonstration LaoQR code/ })).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('laoqr-expired.png'), fullPage: true });
    await page.getByRole('button', { name: 'Get a new QR code' }).click();
    await expect(page.getByRole('heading', { name: 'Waiting for payment' })).toBeVisible();
    await expect(page.locator('.pay-facts code')).toHaveText(/-02$/);
    const reference = (await page.locator('.pay-facts code').textContent())!;

    // Succeeded: a synthetic receipt, never a tax receipt.
    await page.getByRole('button', { name: 'Simulate: payer approves' }).click();
    const receipt = page.getByRole('region', { name: 'Demonstration receipt · not a tax receipt' });
    await expect(receipt).toBeVisible();
    await expect(receipt).toContainText(reference);
    await expect(receipt).toContainText('LaoQR');
    await expect(receipt).toContainText('LAK');
    await expect(receipt).toContainText('No money moved');
    // M5 (7 Dec retest): the case refreshes with the success, so the steps agree with the
    // receipt before "See policy status" is tapped.
    const steps = page.locator('.journey-step');
    await expect(steps.nth(2)).toHaveAttribute('data-state', 'done');
    await expect(steps.nth(2).locator('.journey-head')).toContainText('Payment simulated');
    await expect(steps.nth(2).locator('.journey-head')).not.toContainText('Payment pending');
    await expect(steps.nth(3)).toHaveAttribute('data-state', 'active');
    await expect(receipt).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('laoqr-receipt.png'), fullPage: true });
    await page.getByRole('button', { name: 'See policy status' }).click();

    // Result: payment, insurer and ePolicy as three separate statuses.
    const result = page.getByRole('region', { name: 'Your purchase, part by part' });
    await expect(result).toBeVisible();
    const rows = result.getByRole('listitem');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Payment');
    await expect(rows.nth(0)).toContainText('Payment simulated');
    await expect(rows.nth(0)).toContainText('No money moved');
    await expect(rows.nth(1)).toContainText('Awaiting insurer');
    await expect(rows.nth(2)).toContainText('Not issued');
    await expect(rows.nth(2)).toContainText('There is no cover yet');
    await page.getByRole('button', { name: 'Run demonstration bind' }).click();
    await expect(rows.nth(1)).toContainText('Insurer confirmed (demo)');
    await expect(rows.nth(2)).toContainText('Demonstration record only');
    await expect(rows.nth(2)).toContainText('No ePolicy is issued');
    await expect(result).not.toContainText(/policy issued|cover is active|payment settled/i);
    // The bound statuses fade in; let finite animations end so axe measures final contrast.
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined)),
      ),
    );
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('result-three-statuses.png'), fullPage: true });

    // The finished trip carries its verification QR and the ePolicy PDF on the trip page.
    const record = page.locator('.epolicy-record');
    await expect(record.getByRole('img', { name: /^Verification QR for Synthetic/ })).toBeVisible();
    await expect(record.getByRole('link', { name: 'Open verification' })).toHaveAttribute(
      'href',
      /^#verify\//,
    );
    await record.screenshot({ path: info.outputPath('trip-qr-and-pdf.png') });
    await record.getByRole('link', { name: 'ePolicy PDF' }).click();
    const sheet = page.locator('.epolicy-sheet');
    await expect(sheet).toContainText('Synthetic Payment Traveller');
    await expect(sheet).toContainText('Individual');
    await expect(sheet.locator('.ep-warning')).toContainText('DEMONSTRATION · NOT VALID COVER');
    await expect(sheet.getByRole('img', { name: /^Verification QR/ })).toBeVisible();
    await expect(sheet).not.toContainText('TEST-PAYMENT');
    await expect(page).toHaveTitle(/^ePolicy-ET-\d{4}-[0-9A-F]{8}-T001$/);
    expect(await axe(page)).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({ path: info.outputPath('epolicy-phone.png'), fullPage: true });
    const pdf = await page.pdf({ format: 'A4', printBackground: true });
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)?.length).toBe(1);
    await info.attach('individual-epolicy.pdf', { body: pdf, contentType: 'application/pdf' });
    await page.getByRole('link', { name: 'Back to trip' }).click();
    await expect(record).toBeVisible();

    const detail = await (await page.request.get(`/api/v1/cases/${c.id}`)).json();
    expect(detail.payments[0].attempts.map((a: { status: string }) => a.status)).toEqual([
      'SUCCEEDED',
      'EXPIRED',
    ]);
  });
});

test('a failed LaoQR payment offers a retry; the bank result arrives by polling', async ({
  page,
}, info) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    const headers = await signIn(page);
    const c = await draftCase(page, headers, 'LaoQR retry');
    const submitted = await page.request.post(`/api/v1/cases/${c.id}/submit`, {
      headers,
      data: { expectedVersion: c.version, idempotencyKey: crypto.randomUUID(), attested: true },
    });
    expect(submitted.ok()).toBe(true);
    const quoted = await page.request.post(`/api/v1/cases/${c.id}/quotes`, {
      headers,
      data: { productId: 'gold-demo', insurerId: 'demo-c' },
    });
    const quote = (await quoted.json()).quotes[0];
    expect(
      (
        await page.request.post(`/api/v1/quotes/${quote.id}/accept`, {
          headers,
          data: { termsVersion: quote.termsVersion, accepted: true },
        })
      ).ok(),
    ).toBe(true);
    await page.goto('/app#case/' + c.id);
    await page.getByRole('button', { name: 'Show LaoQR code' }).click();
    await expect(page.getByRole('heading', { name: 'Waiting for payment' })).toBeVisible();
    await page.getByRole('button', { name: 'Simulate: payment fails' }).click();
    await expect(
      page.getByRole('heading', { name: 'Payment failed · no money moved' }),
    ).toBeVisible();
    await expect(page.getByText('You were not charged')).toBeVisible();
    // G3 (ADR-104): the same payment may switch method after a decline.
    await expect(page.getByRole('button', { name: 'Pay by card instead' })).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('laoqr-failed.png'), fullPage: true });
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'Waiting for payment' })).toBeVisible();
    await expect(page.locator('.pay-facts code')).toHaveText(/-02$/);

    // The payer's bank answers on another device: the open screen learns it by polling.
    const detail = await (await page.request.get(`/api/v1/cases/${c.id}`)).json();
    const open = detail.payments[0].attempts[0];
    expect(open.status).toBe('PENDING');
    const approved = await page.request.post(`/api/v1/payment-attempts/${open.id}/simulate`, {
      headers,
      data: { outcome: 'success' },
    });
    expect(approved.ok()).toBe(true);
    const receipt = page.getByRole('region', { name: 'Demonstration receipt · not a tax receipt' });
    await expect(receipt).toBeVisible({ timeout: 10000 });
    await expect(receipt).toContainText(open.reference);
    // M5: a success seen by polling refreshes the case, so step 3 reads paid at once.
    await expect(page.locator('.journey-step').nth(2)).toHaveAttribute('data-state', 'done');
    await expect(page.locator('.journey-step').nth(3)).toHaveAttribute('data-state', 'active');
    // A retry never charges twice: one success, the failed attempt stays failed.
    const after = await (await page.request.get(`/api/v1/cases/${c.id}`)).json();
    expect(after.payments).toHaveLength(1);
    expect(after.payments[0].status).toBe('SIMULATED_SUCCEEDED');
    expect(after.payments[0].attempts.map((a: { status: string }) => a.status)).toEqual([
      'SUCCEEDED',
      'FAILED',
    ]);
    await page.getByRole('button', { name: 'See policy status' }).click();
    await expect(page.getByRole('region', { name: 'Your purchase, part by part' })).toBeVisible();
  });
});

// ADR-109: money that came after the code ended. The gateway itself is covered in
// tests/easypos.test.ts; here the API answer is changed on its way to the page.
test('late payment on a phone: being checked, a warning before paying again, then returned', async ({
  page,
}, info) => {
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    const headers = await signIn(page);
    const send = async (path: string, data: object) => {
      const answer = await page.request.post('/api/v1' + path, { headers, data });
      expect(answer.ok(), path).toBe(true);
      return answer.json();
    };
    const key = () => ({ idempotencyKey: crypto.randomUUID() });
    const c = await draftCase(page, headers, 'Late payment');
    await send(`/cases/${c.id}/submit`, { ...key(), expectedVersion: c.version, attested: true });
    const { quotes } = await send(`/cases/${c.id}/quotes`, {
      productId: 'gold-demo',
      insurerId: 'demo-a',
    });
    await send(`/quotes/${quotes[0].id}/accept`, {
      termsVersion: quotes[0].termsVersion,
      accepted: true,
    });
    const payment = await send(`/quotes/${quotes[0].id}/payment`, { ...key(), method: 'lao_qr' });
    const first = await send(`/payments/${payment.id}/attempts`, key());
    await send(`/payment-attempts/${first.id}/simulate`, { outcome: 'expire' });

    let moneyInReview: string | null = null;
    const gateway = (attempt: object) => ({
      ...attempt,
      provider: 'easypos-sandbox',
      moneyInReview,
    });
    await page.route(`**/api/v1/payment-attempts/${first.id}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: gateway(await response.json()) });
    });
    await page.route(`**/api/v1/cases/${c.id}`, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.payments[0].attempts = body.payments[0].attempts.map(gateway);
      await route.fulfill({ response, json: body });
    });
    let started = 0;
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/attempts')) started += 1;
    });

    await page.goto('/app#case/' + c.id);
    // No notice yet is not the same as no money: the page must not say that nothing was paid.
    const expired = page.getByRole('heading', {
      name: 'QR code expired · payment not confirmed yet',
    });
    await expect(expired).toBeVisible();
    await expect(page.getByText('If you already paid, do not pay again.')).toBeVisible();
    await expect(page.getByText('no money moved')).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('late-unconfirmed.png'), fullPage: true });
    const looked = page.waitForResponse(`**/api/v1/payment-attempts/${first.id}`);
    await page.getByRole('button', { name: 'Check again' }).click();
    await looked;
    await expect(page.getByRole('button', { name: 'Check again' })).toBeEnabled();
    await expect(expired).toBeVisible();
    expect(started).toBe(0);
    // The money arrives now: asking for a new code looks first and makes none.
    moneyInReview = 'checking';
    await page.getByRole('button', { name: 'I did not pay · get a new code' }).click();
    const checking = page.getByRole('heading', {
      name: 'We received a payment · it is being checked',
    });
    await expect(checking).toBeVisible();
    await expect(checking).toBeFocused();
    await expect(expired).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Get a new QR code' })).toHaveCount(0);
    expect(started).toBe(0);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('late-checking.png'), fullPage: true });

    // Paying again is possible, but only after a warning.
    await page.getByRole('button', { name: 'Pay again anyway' }).click();
    await expect(page.getByRole('heading', { name: 'You may pay twice' })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Get a new QR code' })).toBeVisible();
    expect(await axe(page)).toEqual([]);

    // Finance chose to return the money: say so, and paying again is the normal next step.
    moneyInReview = 'refund';
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Your earlier payment is to be returned' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Get a new QR code' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('late-returned.png'), fullPage: true });
  });
});
