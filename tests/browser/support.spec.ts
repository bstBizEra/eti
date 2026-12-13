import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Disputes and support (ADR-045). A traveller opens a ticket in /app, the eTravel desk (admin
// console) assigns it, adds an internal note and replies; the traveller sees the reply but never
// the note. Synthetic only: no staffed support desk exists.

const operations = '00000000-0000-4000-8000-000000002900';
const notice = 'Synthetic, no real payment or cover.';

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
const fitsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
async function account(page: Page, label: string) {
  const signOut = page.getByRole('button', { name: 'Sign out' });
  if (await signOut.isVisible()) await signOut.click();
  // Wait for the sign-in to land: a page.goto() straight after the select can cancel the
  // POST /auth/dev and leave the previous account (or none) signed in.
  const signedIn = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/auth/dev') && r.request().method() === 'POST',
  );
  await page.getByLabel('Demonstration account').selectOption({ label });
  expect((await signedIn).ok()).toBe(true);
  await expect(signOut).toBeVisible();
}

test('support: traveller ticket on a phone, desk queue with SLA, internal note stays internal', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Sets phone and desktop sizes itself.');
  await page.setViewportSize({ width: 390, height: 844 });
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await page.goto('/');
    await account(page, 'Dao · unrelated traveller');
    const tabs = page.getByRole('navigation', { name: 'Traveller navigation' });
    await tabs.getByRole('link', { name: 'Me', exact: true }).click();
    await page.getByRole('link', { name: /Help and support/ }).click();
    await expect(page.getByRole('heading', { name: 'Help', level: 1 })).toBeVisible();
    // `support.desk` off: no ticket link.
    await expect(page.getByRole('link', { name: /Support tickets/ })).toHaveCount(0);

    await withTenantFlag('support.desk', travellerTenant, async () => {
      await withTenantFlag('support.desk', operations, async () => {
        await withTenantFlag('admin.console', operations, async () => {
          await page.reload();
          await page.getByRole('link', { name: /Support tickets/ }).click();
          await expect(
            page.getByRole('heading', { name: 'Support tickets', level: 1 }),
          ).toBeVisible();
          await expect(page.getByRole('note')).toContainText(notice);
          await expect(page.getByRole('note')).toContainText('There is no staffed support desk');
          await expect(tabs.getByRole('link', { name: 'Me', exact: true })).toHaveAttribute(
            'aria-current',
            'page',
          );
          expect(await axe(page)).toEqual([]);
          await page.getByLabel('Topic').selectOption({ label: 'Payment' });
          await page
            .getByLabel('Message', { exact: true })
            .fill('The synthetic payment for my trip shows as pending.');
          await page.getByRole('button', { name: 'Open ticket' }).click();
          const title = page.getByRole('heading', { level: 1 });
          await expect(title).toHaveText(/^TKT-[0-9A-F]{8}$/);
          const reference = (await title.textContent())!;
          await expect(page.getByText('shows as pending')).toBeVisible();
          await expect(page.getByText('New', { exact: true })).toBeVisible();
          expect(await fitsWidth(page)).toBe(true);
          expect(await axe(page)).toEqual([]);

          // The desk: queue with SLA timers, assign to self, internal note, reply.
          await page.setViewportSize({ width: 1280, height: 900 });
          await account(page, 'Souk · eTravel staff');
          const nav = page.getByRole('navigation', { name: 'Console navigation' });
          await nav.getByRole('link', { name: 'Support desk' }).click();
          await expect(
            page.getByRole('heading', { name: 'Support queue', level: 1 }),
          ).toBeVisible();
          const row = page.getByRole('row').filter({ hasText: reference });
          await expect(row).toContainText('Payment');
          await expect(row).toContainText('Traveller');
          await expect(row).toContainText(/Due in \d+ h/);
          await expect(row).toContainText('Unassigned');
          expect(await axe(page)).toEqual([]);
          await row.getByRole('link', { name: reference }).click();
          await expect(page.getByRole('heading', { name: reference, level: 1 })).toBeVisible();
          await page.getByRole('button', { name: 'Assign to me' }).click();
          await expect(
            page.getByRole('status').filter({ hasText: 'Assigned to you.' }),
          ).toBeVisible();
          await page.getByLabel('Internal note').fill('Desk only: compare with the simulator log.');
          await page.getByRole('button', { name: 'Add internal note' }).click();
          await expect(page.getByText('compare with the simulator log')).toBeVisible();
          await page
            .getByLabel('Reply to requester')
            .fill('Thanks. Pending means the simulator has not finished yet.');
          await page.getByLabel('Wait for the requester’s answer').check();
          await page.getByRole('button', { name: 'Send reply' }).click();
          await expect(page.getByRole('status').filter({ hasText: 'Reply sent.' })).toBeVisible();
          await expect(page.getByText('Waiting on requester').first()).toBeVisible();
          await expect(page.getByText('Met', { exact: true })).toBeVisible();
          expect(await axe(page)).toEqual([]);
          await page.screenshot({
            path: info.outputPath('support-desk-desktop.png'),
            fullPage: true,
          });

          // The console audit records the action and reference, never the text.
          await nav.getByRole('link', { name: 'Console audit' }).click();
          await expect(page.getByText(reference).first()).toBeVisible();
          await expect(page.getByText('simulator log')).toHaveCount(0);

          // Back on the phone: the reply is there, the internal note is not.
          await page.setViewportSize({ width: 390, height: 844 });
          await account(page, 'Dao · unrelated traveller');
          await page.goto('/app#support');
          await page.getByRole('link', { name: new RegExp(reference) }).click();
          await expect(page.getByText('simulator has not finished')).toBeVisible();
          await expect(page.getByText('compare with the simulator log')).toHaveCount(0);
          await expect(page.getByText('Waiting for your reply')).toBeVisible();
          await page.getByLabel('Your reply').fill('Thank you, I will wait for it to finish.');
          await page.getByRole('button', { name: 'Send reply' }).click();
          await expect(page.getByText('I will wait for it')).toBeVisible();
          await expect(page.getByText('Open', { exact: true })).toBeVisible();
          expect(await fitsWidth(page)).toBe(true);
          expect(await axe(page)).toEqual([]);
          await page.screenshot({
            path: info.outputPath('support-ticket-phone.png'),
            fullPage: true,
          });
        });
      });
    });
  });
});
