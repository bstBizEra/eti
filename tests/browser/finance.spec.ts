import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { withTenantFlag } from './flags.fixture.js';

// Finance screens (ADR-044) in the admin console and the agency's read-only commission
// statements. Synthetic only: the settlement file is pasted demonstration data, approvals
// are four-eyes demonstration records and "paid" is a simulator state. No money moves.
const origin = 'http://127.0.0.1:5182';
const operations = '00000000-0000-4000-8000-000000002900';
const operatorTenant = '00000000-0000-4000-8000-000000000102';
const users = {
  finance: '00000000-0000-4000-8000-000000002904',
  admin: '00000000-0000-4000-8000-000000002901',
  sone: '00000000-0000-4000-8000-000000000002',
};
const notice = 'Synthetic: no real money moves';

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
const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const vientiane = (daysBack = 0) =>
  new Date(Date.now() + 7 * 3_600_000 - daysBack * 86_400_000).toISOString().slice(0, 10);

/** Signs the browser context in as `userId` and returns a JSON API helper for it. */
async function as(page: Page, userId: string) {
  const login = await page.request.post('/api/v1/auth/dev', {
    headers: { Origin: origin },
    data: { userId },
  });
  expect(login.ok(), await login.text()).toBe(true);
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { Origin: origin, 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId };
  return async (path: string, data?: unknown) => {
    const response =
      data === undefined
        ? await page.request.get('/api/v1' + path, { headers })
        : await page.request.post('/api/v1' + path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  };
}

/** A paid synthetic group case of the seeded operator (one-shot simulator, one attempt). */
async function paidGroup(page: Page) {
  const call = await as(page, users.sone);
  const specimen = (n: number) => ({
    name: `Specimen Finance Traveller ${n}`,
    nationality: 'LA',
    birthDate: '1990-01-01',
    documentNumber: `TEST-FIN-${n}-${randomUUID().slice(0, 6)}`,
  });
  const created = await call('/cases', {
    kind: 'group',
    destination: 'Synthetic finance trip',
    startDate: '2027-02-20',
    endDate: '2027-02-21',
    travellers: [specimen(1), specimen(2)],
    itinerary: [],
    companyLicence: { number: 'TEST-FIN-LIC', expiresOn: '2027-06-30' },
  });
  await call(`/cases/${created.id}/submit`, {
    expectedVersion: created.version,
    idempotencyKey: randomUUID(),
    attested: true,
  });
  const quote = (
    await call(`/cases/${created.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-a' })
  ).quotes[0];
  await call(`/quotes/${quote.id}/accept`, { termsVersion: quote.termsVersion, accepted: true });
  const payment = await call(`/quotes/${quote.id}/payment`, {
    idempotencyKey: randomUUID(),
    method: 'card',
  });
  // Audit F2: the one-shot simulator records the outcome on a payment attempt.
  const paid = await call(`/payments/${payment.id}/simulate`, { outcome: 'success' });
  const attempt = await call(`/payment-attempts/${paid.attemptId}`);
  return {
    reference: created.reference as string,
    ref: attempt.reference as string,
    amount: payment.amountMinor as number,
    currency: payment.currency as string,
  };
}

const flags = <T>(run: () => Promise<T>) =>
  withTenantFlag('admin.console', operations, () =>
    withTenantFlag('finance.console', operations, () =>
      withTenantFlag('finance.console', operatorTenant, () =>
        withTenantFlag('agency.workspace', operatorTenant, run),
      ),
    ),
  );

test('finance console: reconciliation, ledger export, four-eyes commission statement', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop-first console; the phone checks the agency.');
  await withTenantFlag('admin.console', operations, async () => {
    // `finance.console` off: no Finance link.
    await as(page, users.finance);
    await page.goto('/admin');
    const nav = page.getByRole('navigation', { name: 'Console navigation' });
    await expect(nav.getByRole('link', { name: 'Exception queue' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Finance' })).toHaveCount(0);
  });
  await flags(async () => {
    const paid = await paidGroup(page);
    await as(page, users.finance);
    await page.goto('/admin#finance/reconciliation');
    await page.reload();
    const nav = page.getByRole('navigation', { name: 'Console navigation' });
    await expect(nav.getByRole('link', { name: 'Finance' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('heading', { name: 'Reconciliation', level: 1 })).toBeVisible();
    await expect(page.getByRole('note').getByText(notice)).toBeVisible();
    await page
      .getByLabel('Or paste the CSV')
      .fill(
        [
          'provider_reference,amount_minor,currency,paid_at',
          `${paid.ref},${paid.amount},${paid.currency},2026-12-05T10:00:00+07:00`,
          `${paid.ref},${paid.amount},${paid.currency},2026-12-05T10:05:00+07:00`,
          `DEMO-00000000-09,1000,LAK,2026-12-05T10:10:00+07:00`,
        ].join('\n'),
      );
    await page.getByRole('button', { name: 'Match against recorded payments' }).click();
    const result = page.getByRole('heading', { name: /^Matching result REC-/ });
    await expect(result).toBeFocused();
    const lines = page.getByRole('region', { name: 'Settlement lines' });
    await expect(lines.getByRole('row')).toHaveCount(4);
    await expect(lines.getByRole('row').nth(1)).toContainText('Matched');
    await expect(lines.getByRole('row').nth(1)).toContainText(paid.reference);
    await expect(lines.getByRole('row').nth(2)).toContainText('Duplicate');
    await expect(lines.getByRole('row').nth(3)).toContainText('Unmatched');
    const exceptions = page.getByRole('region', { name: 'Duplicate payment exceptions' });
    await expect(exceptions.getByRole('row').filter({ hasText: paid.ref }).first()).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({
      path: info.outputPath('finance-reconciliation-desktop.png'),
      fullPage: true,
    });

    // A bad file is refused with the line that failed; nothing is imported.
    await page.getByLabel('Or paste the CSV').fill('reference,amount\nX,1');
    await page.getByRole('button', { name: 'Match against recorded payments' }).click();
    await expect(page.getByRole('alert')).toContainText('The first line must be exactly');

    // Ledger with a CSV export.
    await page
      .getByRole('navigation', { name: 'Finance screens' })
      .getByRole('link', { name: 'Refund ledger' })
      .click();
    await expect(page.getByRole('heading', { name: 'Refund ledger', level: 1 })).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    expect((await download).suggestedFilename()).toBe('synthetic-refund-payout-ledger.csv');
    expect(await axe(page)).toEqual([]);

    // Audit G7: the money overview (today's period) lists the paid group under its insurer,
    // and the console landing page shows it next to the exception counts.
    await page
      .getByRole('navigation', { name: 'Finance screens' })
      .getByRole('link', { name: 'Money overview' })
      .click();
    await expect(page.getByRole('heading', { name: 'Money overview', level: 1 })).toBeVisible();
    const overview = page.getByTestId('money-overview');
    await overview.getByLabel('From').fill(vientiane());
    await expect(overview.getByRole('region', { name: 'Premiums collected' })).toBeVisible();
    await expect(overview.getByRole('region', { name: 'By insurer' })).toBeVisible();
    await expect(overview.getByText('Open settlement exceptions')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.goto('/admin#overview');
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await expect(page.getByTestId('money-overview')).toBeVisible();
    await page.goto('/admin#finance/ledger');

    // Commission statement for the seeded operator, drafted by finance.
    await page
      .getByRole('navigation', { name: 'Finance screens' })
      .getByRole('link', { name: 'Agency commission' })
      .click();
    await page.getByLabel('Agency').selectOption({ label: 'Mekong Journeys' });
    await page.getByLabel('Period start').fill(vientiane());
    await page.getByLabel('Period end').fill(vientiane());
    await page.getByRole('button', { name: 'Draft statement' }).click();
    await expect(
      page.getByRole('heading', { name: /^COM-[0-9A-F]{8} · Mekong Journeys$/ }),
    ).toBeVisible();
    await expect(
      page.getByText('Waiting for a different finance or admin member to approve.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve (second person)' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Statement lines' })).toContainText(paid.ref);
    expect(await axe(page)).toEqual([]);
    const statementUrl = page.url();

    // A second person (admin) approves; finance then marks it paid in the simulator.
    await as(page, users.admin);
    await page.goto(statementUrl);
    await page.reload();
    await page.getByRole('button', { name: 'Approve (second person)' }).click();
    await expect(page.getByRole('status')).toContainText('No money moved.');
    await expect(page.getByText('Approved by finance')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark paid (simulator)' })).toHaveCount(0);
    await as(page, users.finance);
    await page.goto(statementUrl);
    await page.reload();
    await page.getByRole('button', { name: 'Mark paid (simulator)' }).click();
    await expect(page.getByText('Marked paid (simulator)').first()).toBeVisible();
    await expect(page.getByText(/^SIM-COM-[0-9A-F]{8}/)).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({
      path: info.outputPath('finance-statement-desktop.png'),
      fullPage: true,
    });
  });
});

test('agency: own approved commission statements, read-only, on a phone', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone check of the agency statement.');
  await flags(async () => {
    const paid = await paidGroup(page);
    const finance = await as(page, users.finance);
    const statement = await finance('/admin/finance/statements', {
      kind: 'agency_commission',
      party: operatorTenant,
      periodStart: vientiane(1),
      periodEnd: vientiane(),
      currency: paid.currency,
    });
    const admin = await as(page, users.admin);
    await admin(`/admin/finance/statements/${statement.id}/action`, { action: 'approve' });
    await as(page, users.sone);
    await page.goto('/');
    const panel = page.getByRole('region', { name: 'Commission statements' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('note')).toContainText(notice);
    const item = panel.getByRole('article').filter({ hasText: statement.reference });
    await expect(item).toContainText('Approved by finance');
    await expect(item).toContainText('Commission due (synthetic)');
    await item.getByRole('button', { name: 'Show lines' }).click();
    await expect(item.getByRole('list', { name: 'Statement lines' })).toContainText(paid.ref);
    await expect(panel.getByRole('button', { name: /Approve|Mark paid|Void/ })).toHaveCount(0);
    expect(await noSideScroll(page)).toBe(true);
    expect(await axe(page)).toEqual([]);
    await item.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('finance-agency-statement-phone.png') });
  });
});

test('finance reviews a payment notice that did not match, in English and Lao', async ({
  page,
}, info) => {
  await withTenantFlag('admin.console', operations, () =>
    withTenantFlag('finance.console', operations, async (pool) => {
      // The gateway is off in browser checks, so the notices are put in the database directly.
      const code = () =>
        'ET' +
        randomUUID()
          .replaceAll('-', '')
          .toUpperCase()
          .replace(/[ILOU]/g, '0')
          .slice(0, 12);
      const wrong = code(),
        stuck = code();
      await pool.query(
        `INSERT INTO payment_provider_events(partner_id,reference,bill_id,paid_status,amount_kip,currency,
          paying_bank,state,reason,finished_at,received_at)
         VALUES('SPECIMEN',$1,$3,'FNLD',130000,'LAK','LDB','REVIEW','unknown_reference',now(),now()),
               ('SPECIMEN',$2,$4,'FNLD',95000,'LAK',NULL,'RECEIVED',NULL,NULL,now()-interval '20 minutes')`,
        [wrong, stuck, 'SPECIMEN-' + wrong, 'SPECIMEN-' + stuck],
      );
      await as(page, users.admin);
      await page.goto('/admin#finance/notices');
      await page.reload();
      const open = page.getByRole('region', { name: 'Notices to review' }).getByRole('table');
      const row = open.getByRole('row').filter({ hasText: wrong });
      await expect(row).toContainText('Unknown reference');
      await expect(row.getByRole('button')).toHaveCount(0);

      await as(page, users.finance);
      await page.reload();
      await expect(
        open
          .getByRole('row')
          .filter({ hasText: stuck })
          .getByRole('button', { name: 'Check again' }),
      ).toBeVisible();
      const close = row.getByRole('button', { name: 'Close notice' });
      await expect(close).toBeDisabled();
      expect(await axe(page)).toEqual([]);
      expect(await noSideScroll(page)).toBe(true);
      await page.screenshot({ path: info.outputPath('finance-notices.png'), fullPage: true });
      await row.getByLabel(`Result for ${wrong}`).selectOption({ label: 'No money was received' });
      await close.click();
      await expect(page.getByText(`Notice ${wrong} closed.`)).toBeFocused();
      const closed = page.getByRole('region', { name: 'Closed notices' }).getByRole('table');
      await expect(closed.getByRole('row').filter({ hasText: wrong })).toContainText(
        'No money was received',
      );
      await expect(row).toHaveCount(0);

      await page.evaluate(() => localStorage.setItem('etravel.lang', 'lo'));
      await page.reload();
      await expect(page.getByRole('heading', { name: 'ແຈ້ງການທີ່ຕ້ອງກວດ' })).toBeVisible();
      expect(await axe(page)).toEqual([]);
      expect(await noSideScroll(page)).toBe(true);
      await page.screenshot({ path: info.outputPath('finance-notices-lao.png'), fullPage: true });
    }),
  );
});
