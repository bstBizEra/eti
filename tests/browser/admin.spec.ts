import { test, expect, request, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { withTenantFlag } from './flags.fixture.js';

// Admin console v1 (ADR-033) for eTravel staff, desktop-first. The data is synthetic: one
// traveller case with a failed demonstration payment attempt, made through the API.

const base = 'http://127.0.0.1:5182';
const operations = '00000000-0000-4000-8000-000000002900';
const travellerName = 'Specimen Console Traveller';

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

/** A submitted traveller case whose LaoQR attempt failed. Returns its reference. */
async function failedPaymentCase() {
  const api = await request.newContext({ baseURL: base });
  try {
    await api.post('/api/v1/auth/dev', {
      headers: { Origin: base },
      data: { userId: '00000000-0000-4000-8000-000000000001' },
    });
    const me = await (await api.get('/api/v1/me')).json();
    const headers = { Origin: base, 'X-CSRF-Token': me.csrf };
    const call = async (path: string, data: unknown) => {
      const res = await api.post('/api/v1' + path, { headers, data });
      expect(res.ok(), await res.text()).toBe(true);
      return res.json();
    };
    const created = await call('/cases', {
      kind: 'individual',
      destination: 'Luang Prabang',
      startDate: '2027-01-10',
      endDate: '2027-01-12',
      travellers: [
        {
          name: travellerName,
          nationality: 'LA',
          birthDate: '1990-01-01',
          documentNumber: 'SPECIMEN-AD-42',
        },
      ],
      itinerary: [],
    });
    const submitted = await call(`/cases/${created.id}/submit`, {
      expectedVersion: created.version,
      idempotencyKey: crypto.randomUUID(),
      attested: true,
    });
    const quote = (
      await call(`/cases/${submitted.id}/quotes`, { productId: 'gold-demo', insurerId: 'demo-a' })
    ).quotes[0];
    await call(`/quotes/${quote.id}/accept`, { termsVersion: quote.termsVersion, accepted: true });
    const payment = await call(`/quotes/${quote.id}/payment`, {
      idempotencyKey: crypto.randomUUID(),
      method: 'lao_qr',
    });
    const attempt = await call(`/payments/${payment.id}/attempts`, {
      idempotencyKey: crypto.randomUUID(),
    });
    await call(`/payment-attempts/${attempt.id}/simulate`, { outcome: 'failure' });
    return submitted.reference as string;
  } finally {
    await api.dispose();
  }
}

async function signIn(page: Page, account: string) {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: account });
}

test('admin console: off shows the placeholder; on lists exceptions, reveals with reason, four-eyes', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop-first console; phone covered below.');
  const reference = await failedPaymentCase();

  // Flag off: /admin stays the planned placeholder.
  await signIn(page, 'Anousone · eTravel admin');
  await expect(page.getByRole('heading', { name: 'This workspace is not open yet' })).toBeVisible();
  await expect(page).toHaveURL(/\/admin/);

  await withTenantFlag('admin.console', operations, async () => {
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    await expect(page.getByText('Synthetic data only')).toBeVisible();
    const row = page.getByRole('row').filter({ hasText: reference });
    await expect(row).toContainText('Payment attempt failed');
    await expect(page.getByText(travellerName)).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('admin-exceptions.png'), fullPage: true });

    // The case opens masked; the reveal needs a reason and ends early on request.
    await row.getByRole('link', { name: reference }).click();
    await expect(page.getByRole('heading', { name: reference, level: 1 })).toBeVisible();
    const travellers = page.getByRole('region', { name: 'Travellers' });
    await expect(travellers).toContainText('S*** C*** T***');
    await expect(travellers).toContainText('***42');
    await expect(page.getByText('SPECIMEN-AD-42')).toHaveCount(0);
    const reveal = page.getByRole('button', { name: 'Reveal with reason' });
    await expect(reveal).toBeDisabled();
    await page
      .getByLabel('Reason for revealing personal data')
      .fill('Traveller asked about the failed payment');
    expect(await axe(page)).toEqual([]);
    await reveal.click();
    await expect(travellers).toContainText(travellerName);
    await expect(travellers).toContainText('SPECIMEN-AD-42');
    await expect(page.getByText(/Shown until/)).toBeVisible();
    // The case's own trail sits below; the reveal itself is in the console audit.
    await expect(page.getByText('Payment · attempt · failed · demonstration')).toBeVisible();
    await page.screenshot({ path: info.outputPath('admin-case-revealed.png'), fullPage: true });
    await page.getByRole('button', { name: 'Hide again now' }).click();
    await expect(travellers).toContainText('S*** C*** T***');
    await expect(page.getByText('SPECIMEN-AD-42')).toHaveCount(0);

    // Users and roles: invite, ask for admin, and a second admin approves.
    await page.getByRole('link', { name: 'Users and roles' }).click();
    await expect(page.getByRole('heading', { name: 'Users and roles', level: 1 })).toBeVisible();
    const invitee = `Specimen Invitee ${info.retry}`;
    await page.getByRole('textbox', { name: 'Name' }).fill(invitee);
    await page.getByRole('button', { name: 'Invite', exact: true }).click();
    const member = page.getByRole('row').filter({ hasText: invitee });
    await expect(member).toContainText('Invited · sign-in not linked');
    await member.getByRole('button', { name: `Request admin role for ${invitee}` }).click();
    await page.getByLabel('Reason').fill('Second desk lead for the pilot weeks');
    await page.getByRole('button', { name: 'Send for approval' }).click();
    await expect(page.getByText('You asked for this. Another admin must decide.')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('admin-users.png'), fullPage: true });

    await page
      .getByLabel('Switch demonstration account')
      .selectOption({ label: 'Chanthala · second eTravel admin' });
    await expect(page.locator('.profile')).toContainText('Chanthala');
    await page.getByRole('link', { name: 'Users and roles' }).click();
    await page.getByRole('button', { name: `Approve admin role for ${invitee}` }).click();
    await expect(page.getByRole('row').filter({ hasText: invitee })).toContainText('Admin');
    await expect(page.getByText('Admin requests awaiting a second admin')).toHaveCount(0);

    // ADR-091: removing that admin again also needs the other admin.
    const promoted = page.getByRole('row').filter({ hasText: invitee });
    await expect(
      promoted.getByRole('button', { name: `Revoke access for ${invitee}` }),
    ).toHaveCount(0);
    await promoted
      .getByRole('button', { name: `Request removal of admin role for ${invitee}` })
      .click();
    await page.getByLabel('Afterwards').selectOption({ label: 'Remove admin, keep as staff' });
    await page.getByLabel('Reason').fill('Pilot weeks are over, back to the desk');
    await page.getByRole('button', { name: 'Send for approval' }).click();
    await expect(page.getByText('You asked for this. Another admin must decide.')).toBeVisible();
    await page
      .getByLabel('Switch demonstration account')
      .selectOption({ label: 'Anousone · eTravel admin' });
    await expect(page.locator('.profile')).toContainText('Anousone');
    await page.getByRole('link', { name: 'Users and roles' }).click();
    await page.getByRole('button', { name: `Approve removal for ${invitee}` }).click();
    await expect(page.getByRole('row').filter({ hasText: invitee })).toContainText('Staff');

    // The console audit lists the reveal and the role change.
    await page.getByRole('link', { name: 'Console audit' }).click();
    const trail = page.getByRole('list').filter({ hasText: 'Role · admin approved' });
    await expect(trail).toContainText(invitee);
    await expect(trail).toContainText(`Personal data · revealed`);
    await expect(trail).toContainText(reference);
    expect(await axe(page)).toEqual([]);

    // Product versions: read-only and marked proposed.
    await page.getByRole('link', { name: 'Product versions' }).click();
    await expect(page.getByRole('row').filter({ hasText: 'gold-demo' })).toContainText(
      'proposed-2026-06-11',
    );
    await expect(page.getByText('Proposed · demonstration').first()).toBeVisible();
  });
});

test('admin console: finance sees masked data only; the queue fits a phone', async ({
  page,
}, info) => {
  await withTenantFlag('admin.console', operations, async () => {
    await signIn(page, 'Vanh · eTravel finance');
    await expect(page.getByRole('heading', { name: 'Exception queue', level: 1 })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Console navigation' });
    await expect(nav.getByRole('link', { name: 'Users and roles' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Console audit' })).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('admin-finance.png'), fullPage: true });
    // Lao draft wording wraps at 320px without a sideways page scroll.
    await page.getByRole('button', { name: /Switch language/ }).click();
    await expect(page.getByRole('heading', { name: 'ລາຍການຂໍ້ຍົກເວັ້ນ', level: 1 })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('admin-finance-lao-320.png'), fullPage: true });
    await page.getByRole('button', { name: /Switch language/ }).click();
  });
});
