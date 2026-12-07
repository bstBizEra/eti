import { test, expect, request, type Browser, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Hospital guarantee of payment (ADR-042). With `gop` and `portal.hospital` on: the hospital
// requests a guarantee on a phone, the insurer decides it on a desktop queue with its timer,
// and the traveller sees status only on the trip timeline. Synthetic data only: no real
// guarantee, payment or coverage.

const base = 'http://127.0.0.1:5182';
const hospitalTenant = '00000000-0000-4000-8000-000000003200';
const insurerBTenant = '00000000-0000-4000-8000-000000000202';
const dao = '00000000-0000-4000-8000-000000000006';

async function axe(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
const fitsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/** A paid individual trip for Dao with insurer B, bound (demo) so the QR exists. */
async function daoTrip() {
  const api = await request.newContext({ baseURL: base });
  try {
    await api.post('/api/v1/auth/dev', { headers: { Origin: base }, data: { userId: dao } });
    const me = await (await api.get('/api/v1/me')).json();
    const headers = { Origin: base, 'X-CSRF-Token': me.csrf };
    const call = async (path: string, data: unknown) => {
      const res = await api.post('/api/v1' + path, { headers, data });
      expect(res.ok(), await res.text()).toBe(true);
      return res.json();
    };
    const start = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Vientiane' }).format(
      new Date(),
    );
    const created = await call('/cases', {
      kind: 'individual',
      destination: 'Luang Prabang',
      startDate: start,
      endDate: start,
      travellers: [
        {
          name: 'Specimen Gop Traveller',
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'SPECIMEN-GOP-01',
        },
      ],
      itinerary: [],
    });
    const c = await call(`/cases/${created.id}/submit`, {
      expectedVersion: created.version,
      idempotencyKey: crypto.randomUUID(),
      attested: true,
    });
    const quote = (
      await call(`/cases/${c.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-b' })
    ).quotes[0];
    await call(`/quotes/${quote.id}/accept`, { termsVersion: quote.termsVersion, accepted: true });
    const payment = await call(`/quotes/${quote.id}/payment`, {
      idempotencyKey: crypto.randomUUID(),
      method: 'card',
    });
    await call(`/payments/${payment.id}/simulate`, { outcome: 'success' });
    await call(`/cases/${c.id}/simulate-bind`, {
      quoteId: quote.id,
      idempotencyKey: crypto.randomUUID(),
      outcome: 'confirm',
    });
    const detail = await (await api.get(`/api/v1/cases/${c.id}`)).json();
    return { caseId: c.id as string, token: detail.verification[0].token as string };
  } finally {
    await api.dispose();
  }
}

async function signIn(browser: Browser, label: string, size: { width: number; height: number }) {
  const context = await browser.newContext({ viewport: size });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label });
  return page;
}

const flags = async (run: () => Promise<void>) =>
  withTenantFlag('portal.hospital', hospitalTenant, () =>
    withTenantFlag('gop', hospitalTenant, () =>
      withTenantFlag('gop', insurerBTenant, () =>
        withTenantFlag('gop', travellerTenant, () =>
          withTenantFlag('traveller.app', travellerTenant, run),
        ),
      ),
    ),
  );

test('flag off: the hospital portal shows no guarantee actions', async ({ browser }) => {
  await withTenantFlag('portal.hospital', hospitalTenant, async () => {
    const page = await signIn(browser, 'Keo · hospital desk (sample)', { width: 390, height: 844 });
    await expect(page.getByRole('heading', { name: 'Check a traveller', level: 1 })).toBeVisible();
    await expect(
      page.getByText('Guarantee of payment, claims and invoices come later.'),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Guarantee of payment requests' })).toHaveCount(
      0,
    );
    await page.context().close();
  });
});

test('hospital requests, insurer decides with a timer, traveller sees status only', async ({
  browser,
}, info) => {
  const trip = await daoTrip();
  await flags(async () => {
    // Hospital on a phone: check the QR, then request a guarantee.
    const hospital = await signIn(browser, 'Keo · hospital desk (sample)', {
      width: 390,
      height: 844,
    });
    await expect(
      hospital.getByRole('heading', { name: 'Guarantee of payment requests' }),
    ).toBeVisible();
    await hospital.getByLabel('Traveller QR reference').fill(trip.token);
    await hospital.getByRole('button', { name: 'Check status' }).click();
    await expect(hospital.getByRole('heading', { name: 'Traveller found' })).toBeVisible();
    const form = hospital.locator('form', {
      has: hospital.getByRole('heading', { name: 'Request a guarantee of payment' }),
    });
    await expect(form.getByText('Synthetic: not a real guarantee or payment')).toBeVisible();
    await form.getByLabel('Admission type').selectOption('emergency');
    await form.getByLabel('Category').selectOption('accident_injury');
    await form.getByLabel('Estimated cost (LAK)').fill('25,000,000');
    await form.getByLabel('Hospital document reference').fill('ADM-0042');
    expect(await axe(hospital)).toEqual([]);
    expect(await fitsWidth(hospital)).toBe(true);
    await form.screenshot({ path: info.outputPath('gop-hospital-form-phone.png') });
    await form.getByRole('button', { name: 'Send to insurer' }).click();
    await expect(hospital.getByText('Guarantee request sent to the insurer')).toBeVisible();
    const card = hospital.locator('.gop-card').first();
    await expect(card.getByText('Awaiting insurer decision')).toBeVisible();
    await expect(card.getByText(/left to decide/)).toBeVisible();
    await expect(card.getByText('4 h target · synthetic default rule')).toBeVisible();
    expect(await axe(hospital)).toEqual([]);
    expect(await fitsWidth(hospital)).toBe(true);
    await hospital.screenshot({
      path: info.outputPath('gop-hospital-list-phone.png'),
      fullPage: true,
    });

    // Insurer B on a desktop: the queue (read-only pre-review list stays above it).
    const insurer = await signIn(browser, 'Insurer B · demo portal', { width: 1440, height: 1000 });
    await expect(
      insurer.getByRole('heading', { name: 'Guarantee of payment queue' }),
    ).toBeVisible();
    await expect(insurer.getByText('Synthetic: not a real guarantee or payment')).toBeVisible();
    await insurer.locator('.gop-queue-item').first().click();
    await expect(insurer.locator('#gop-detail-title')).toBeFocused();
    await expect(insurer.getByText(/left to decide/).first()).toBeVisible();
    expect(await axe(insurer)).toEqual([]);
    await insurer.screenshot({
      path: info.outputPath('gop-insurer-queue-desktop.png'),
      fullPage: true,
    });
    // Partial approval needs a limit below the estimate and a reason.
    await insurer.getByLabel('Partly approved (demo)').check();
    await insurer.getByLabel('Approved limit (LAK)').fill('20000000');
    const record = insurer.getByRole('button', { name: 'Record decision' });
    await expect(record).toBeDisabled();
    await insurer.getByLabel('Reason', { exact: true }).fill('Room upgrade is outside the package');
    await record.click();
    await expect(
      insurer.locator('.gop-card .gop-tracks').getByText('Partly approved (demo)'),
    ).toBeVisible();
    await expect(insurer.getByText('LAK 20,000,000')).toBeVisible();

    // Traveller: the trip timeline shows the hospital, dates and outcome, never amounts.
    const traveller = await signIn(browser, 'Dao · unrelated traveller', {
      width: 390,
      height: 844,
    });
    // Wait for the sign-in to finish before navigating, or the navigation can cancel it.
    await expect(traveller.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
    await traveller.goto(`/app#case/${trip.caseId}`);
    const section = traveller.locator('section', {
      has: traveller.getByRole('heading', { name: 'Hospital guarantee of payment' }),
    });
    await expect(section).toBeVisible();
    await expect(section.getByText('Synthetic Capital Hospital (sample)')).toBeVisible();
    await expect(section.getByText('Approved (demo)')).toBeVisible();
    await expect(section.getByText('Synthetic: not a real guarantee or payment')).toBeVisible();
    const text = await section.innerText();
    for (const hidden of ['LAK', '25,000,000', 'Accident', 'Room upgrade', 'ADM-0042'])
      expect(text, `traveller sees ${hidden}`).not.toContain(hidden);
    expect(await axe(traveller)).toEqual([]);
    expect(await fitsWidth(traveller)).toBe(true);

    // Back on the phone: the decision shows, and the invoice can follow it.
    await hospital.reload();
    const decided = hospital.locator('.gop-card').first();
    await expect(decided.locator('.gop-tracks').getByText('Partly approved (demo)')).toBeVisible();
    await decided.getByRole('button', { name: 'Upload invoice after discharge' }).click();
    await decided.getByLabel('Invoice total (LAK)').fill('22000000');
    await decided.getByLabel('Hospital document reference').fill('INV-0042');
    await decided.getByRole('button', { name: 'Send invoice' }).click();
    await expect(decided.locator('.gop-tracks').getByText('Invoice sent')).toBeVisible();
    expect(await axe(hospital)).toEqual([]);

    // With `claims` on too (migration 040): bill the guarantee as a claim, at most the limit.
    await withTenantFlag('claims', hospitalTenant, () =>
      withTenantFlag('claims', insurerBTenant, () =>
        withTenantFlag('claims', travellerTenant, async () => {
          await hospital.reload();
          const card = hospital.locator('.gop-card').first();
          const panel = card.locator('section', {
            has: hospital.getByRole('heading', { name: 'Claim billed on this guarantee' }),
          });
          await expect(panel.getByLabel('Amount to bill (LAK)')).toHaveValue('20000000');
          await panel.getByRole('button', { name: 'Bill this guarantee as a claim' }).click();
          await expect(panel.getByText(/^CLM-[0-9A-F]{8} · LAK 20,000,000$/)).toBeVisible();
          const reference = (await panel.getByText(/^CLM-/).innerText()).slice(0, 12);
          await expect(panel.getByText('Awaiting decision')).toBeVisible();
          expect(await axe(hospital)).toEqual([]);
          expect(await fitsWidth(hospital)).toBe(true);
          await panel.screenshot({ path: info.outputPath('gop-claim-hospital-phone.png') });

          // Traveller: on the claims list, marked as billed by the hospital, no amounts.
          await traveller.goto('/app#claims');
          await traveller.reload(); // a hash change alone keeps the flags loaded before
          const row = traveller.locator('.claim-row', { hasText: reference });
          await expect(row.getByText('Billed by hospital')).toBeVisible();
          await expect(row).toBeVisible();
          expect(await row.innerText()).not.toContain('$');
          expect(await axe(traveller)).toEqual([]);
          expect(await fitsWidth(traveller)).toBe(true);
          await traveller.screenshot({
            path: info.outputPath('gop-claim-traveller-phone.png'),
            fullPage: true,
          });

          // Insurer B: the claims queue shows the source.
          await insurer.reload();
          await insurer.getByRole('button', { name: 'Claims', exact: true }).click();
          await expect(
            insurer.locator('.insurer-row', { hasText: reference }).getByText('Billed by hospital'),
          ).toBeVisible();
        }),
      ),
    );
    for (const page of [hospital, insurer, traveller]) await page.context().close();
  });
});
