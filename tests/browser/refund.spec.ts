import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Refund and cancel (ADR-040). Synthetic only: a traveller estimates and confirms a partial
// cancellation, insurer A decides it, and operations finance runs the money SIMULATOR. Every
// screen carries "Synthetic, no real payment or cover".

const origin = 'http://127.0.0.1:5182';
const insurerTenantA = '00000000-0000-4000-8000-000000000201';
const operations = '00000000-0000-4000-8000-000000002900';
const notice = 'Synthetic, no real payment or cover';

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
async function signIn(page: Page, account: string) {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: account });
  // Choosing the account signs in asynchronously; API calls made straight after the choice
  // could otherwise run before the session cookie exists (401 UNAUTHENTICATED in CI).
  await expect.poll(async () => (await page.request.get('/api/v1/me')).ok()).toBe(true);
}
/** Flags on for this journey; each rule is removed again afterwards. */
const flags = <T>(run: () => Promise<T>) =>
  withTenantFlag('traveller.app', travellerTenant, () =>
    withTenantFlag('refund.cancel', travellerTenant, () =>
      withTenantFlag('refund.cancel', insurerTenantA, () =>
        withTenantFlag('insurer.workspace', insurerTenantA, () =>
          withTenantFlag('refund.cancel', operations, () =>
            withTenantFlag('admin.console', operations, run),
          ),
        ),
      ),
    ),
  );

/** A paid synthetic individual trip for two people, sixty days ahead, through the API. */
async function paidTrip(page: Page) {
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: origin, 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId };
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post('/api/v1' + path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  };
  const start = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
  const traveller = (n: number) => ({
    name: `Specimen Refund Person ${n}`,
    nationality: 'LA',
    birthDate: '1990-01-01',
    documentNumber: `TEST-RFD-${n}-${randomUUID().slice(0, 6)}`,
  });
  const created = await post('/cases', {
    kind: 'individual',
    destination: 'Luang Prabang',
    startDate: start,
    endDate: start,
    travellers: [traveller(1), traveller(2)],
    itinerary: [],
  });
  await post(`/cases/${created.id}/submit`, {
    expectedVersion: created.version,
    idempotencyKey: randomUUID(),
    attested: true,
  });
  const quote = (
    await post(`/cases/${created.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-a' })
  ).quotes[0];
  await post(`/quotes/${quote.id}/accept`, { termsVersion: quote.termsVersion, accepted: true });
  const payment = await post(`/quotes/${quote.id}/payment`, {
    idempotencyKey: randomUUID(),
    method: 'lao_qr',
  });
  await post(`/payments/${payment.id}/simulate`, { outcome: 'success' });
  return created as { id: string; reference: string };
}

test('traveller: cancel the whole trip, see the estimate, confirm; three status chips', async ({
  page,
}, info) => {
  await flags(async () => {
    await signIn(page, 'Dao · unrelated traveller');
    await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
    const trip = await paidTrip(page);
    await page.goto(`/app#case/${trip.id}`);
    await page.getByRole('link', { name: 'Cancel or refund' }).click();
    await expect(page).toHaveURL(new RegExp(`#refund/${trip.id}$`));
    await expect(page.getByRole('heading', { name: 'Cancel or refund', level: 1 })).toBeVisible();
    await expect(page.getByRole('note').getByText(notice)).toBeVisible();
    // Decision D-A (test finding N3): an individual trip is cancelled as a whole.
    await expect(page.getByLabel('Some of the insured people')).toHaveCount(0);
    await page.getByLabel('The whole trip').check();
    await page.getByLabel('Reason').selectOption({ label: 'Illness or injury' });
    await page.getByLabel('Proof (optional)').selectOption({ label: 'Medical certificate' });
    await page.getByRole('button', { name: 'See the estimate' }).click();
    await expect(
      page.getByText('Estimate ready. Check it, then confirm or discard it.'),
    ).toBeVisible();
    const card = page.getByRole('listitem').filter({ hasText: /^RFD-/ }).first();
    await expect(card.getByText('Estimated refund')).toBeVisible();
    await expect(card.getByText(/days before travel: \d+ % of the premium/)).toBeVisible();
    const chips = card.getByRole('list', { name: 'Refund status' });
    await expect(chips).toContainText('Draft');
    await expect(chips).toContainText('Awaiting insurer');
    await expect(chips).toContainText('Not started');
    expect(await axe(page)).toEqual([]);
    if (info.project.name === 'mobile') {
      // No horizontal scroll at phone width.
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath('refund-traveller-phone.png'),
        fullPage: true,
      });
    }
    await card.getByRole('button', { name: 'Confirm request' }).click();
    await expect(page.getByText('Request sent to the insurer (demonstration).')).toBeVisible();
    await expect(chips).toContainText('Submitted');
    await expect(card.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });
});

test('insurer decides from the refund queue; finance runs the money simulator', async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desk journey; the phone flow is covered above.');
  await flags(async () => {
    await signIn(page, 'Dao · unrelated traveller');
    const trip = await paidTrip(page);
    const me = await (await page.request.get('/api/v1/me')).json();
    const headers = { Origin: origin, 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId };
    const draft = await (
      await page.request.post(`/api/v1/refunds/cases/${trip.id}`, {
        headers,
        data: { scope: 'trip', reason: 'traveller_cancel', idempotencyKey: randomUUID() },
      })
    ).json();
    expect((await page.request.post(`/api/v1/refunds/${draft.id}/submit`, { headers })).ok()).toBe(
      true,
    );

    const insurerContext = await browser.newContext({ baseURL: origin });
    const insurer = await insurerContext.newPage();
    await signIn(insurer, 'Insurer A · demo portal');
    await insurer.getByRole('button', { name: 'Refunds' }).click();
    await expect(insurer.getByRole('heading', { name: 'Refund requests' })).toBeVisible();
    await expect(insurer.getByRole('note').getByText(notice)).toBeVisible();
    const item = insurer.getByRole('listitem').filter({ hasText: draft.reference });
    await expect(item).toBeVisible();
    await expect(item).not.toContainText('Specimen Refund Person');
    expect(await axe(insurer)).toEqual([]);
    await item.getByLabel(/Approve the estimate/).check();
    await item.getByRole('button', { name: 'Record decision' }).click();
    await expect(
      insurer.getByText('Decision recorded (demonstration). No money moves.'),
    ).toBeVisible();
    await expect(
      insurer
        .getByRole('listitem')
        .filter({ hasText: draft.reference })
        .getByText('Approved (demo)'),
    ).toBeVisible();
    await insurerContext.close();

    const financeContext = await browser.newContext({ baseURL: origin });
    const finance = await financeContext.newPage();
    await signIn(finance, 'Vanh · eTravel finance');
    await finance.getByRole('link', { name: 'Refunds' }).click();
    await expect(finance.getByRole('heading', { name: 'Refund money track' })).toBeVisible();
    await expect(finance.getByRole('note').getByText(notice)).toBeVisible();
    const row = finance.getByRole('row').filter({ hasText: draft.reference });
    await row.getByRole('button', { name: 'Queue refund (simulator)' }).click();
    await expect(row).toContainText('Queued (simulator)');
    await row.getByRole('button', { name: 'Simulate refunded' }).click();
    await expect(row).toContainText('Refunded (simulator)');
    await expect(row).toContainText('Closed');
    expect(await axe(finance)).toEqual([]);
    await financeContext.close();

    // The traveller sees the same three tracks, still labelled synthetic.
    await page.goto(`/app#refund/${trip.id}`);
    const chips = page
      .getByRole('listitem')
      .filter({ hasText: draft.reference })
      .getByRole('list', { name: 'Refund status' });
    await expect(chips).toContainText('Closed');
    await expect(chips).toContainText('Approved (demo)');
    await expect(chips).toContainText('Refunded (simulator)');

    // G4 (ADR-104): the trip page reads cancelled, offers no change and shows the refund steps.
    await page.goto(`/app#case/${trip.id}`);
    await expect(page.getByTestId('trip-cancelled')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change travellers or fix a name' })).toHaveCount(
      0,
    );
    await expect(page.getByText('Cancelled (demo)').first()).toBeVisible();
  });
});

// Test finding N4 (15 Dec 2026): a decided refund with nothing to pay no longer tells finance
// it waits for an insurer approval.
test('finance: a declined refund reads Nothing to refund', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'Desk journey.');
  await flags(async () => {
    await signIn(page, 'Dao · unrelated traveller');
    const trip = await paidTrip(page);
    const me = await (await page.request.get('/api/v1/me')).json();
    const headers = { Origin: origin, 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId };
    const draft = await (
      await page.request.post(`/api/v1/refunds/cases/${trip.id}`, {
        headers,
        data: { scope: 'trip', reason: 'traveller_cancel', idempotencyKey: randomUUID() },
      })
    ).json();
    expect((await page.request.post(`/api/v1/refunds/${draft.id}/submit`, { headers })).ok()).toBe(
      true,
    );

    const insurerContext = await browser.newContext({ baseURL: origin });
    const insurer = await insurerContext.newPage();
    await signIn(insurer, 'Insurer A · demo portal');
    await insurer.getByRole('button', { name: 'Refunds' }).click();
    const item = insurer.getByRole('listitem').filter({ hasText: draft.reference });
    await item.getByLabel('Decline').check();
    await item.getByLabel('Reason (shown to the requester)').fill('Synthetic test decline');
    await item.getByRole('button', { name: 'Record decision' }).click();
    await expect(
      insurer.getByText('Decision recorded (demonstration). No money moves.'),
    ).toBeVisible();
    await insurerContext.close();

    const financeContext = await browser.newContext({ baseURL: origin });
    const finance = await financeContext.newPage();
    await signIn(finance, 'Vanh · eTravel finance');
    await finance.getByRole('link', { name: 'Refunds' }).click();
    const row = finance.getByRole('row').filter({ hasText: draft.reference });
    await expect(row).toContainText('Nothing to refund');
    await expect(row).not.toContainText('Waits for an insurer approval');
    await financeContext.close();
  });
});
