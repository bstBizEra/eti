import { test, expect, request, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// SOS desk console (ADR-043) inside the admin console. Drills only: no staffed 24/7 desk
// exists and the traveller's live alert (`sos.live_alert`) stays off throughout.

const base = 'http://127.0.0.1:5182';
const operations = '00000000-0000-4000-8000-000000002900';

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}
const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/** A draft case of the second synthetic traveller (Dao); returns its reference. */
async function travellerCase() {
  const api = await request.newContext({ baseURL: base });
  try {
    await api.post('/api/v1/auth/dev', {
      headers: { Origin: base },
      data: { userId: '00000000-0000-4000-8000-000000000006' },
    });
    const me = await (await api.get('/api/v1/me')).json();
    const res = await api.post('/api/v1/cases', {
      headers: { Origin: base, 'X-CSRF-Token': me.csrf },
      data: {
        kind: 'individual',
        destination: 'Vang Vieng',
        startDate: '2027-03-01',
        endDate: '2027-03-04',
        travellers: [
          {
            name: 'Specimen Desk Traveller',
            nationality: 'LA',
            birthDate: '1990-01-01',
            documentNumber: 'SPECIMEN-SOS-7',
          },
        ],
        itinerary: [],
      },
    });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()).reference as string;
  } finally {
    await api.dispose();
  }
}

test('SOS desk: hidden while off; drill queue, case actions and log; traveller sees drill status', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop-first console; tablet checked inside.');
  const reference = await travellerCase();
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Souk · eTravel staff' });

  await withTenantFlag('admin.console', operations, async () => {
    // `sos.desk` off: no desk in the console.
    await page.reload();
    const nav = page.getByRole('navigation', { name: 'Console navigation' });
    await expect(nav.getByRole('link', { name: 'Exception queue' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'SOS desk' })).toHaveCount(0);

    await withTenantFlag('sos.desk', operations, async () => {
      await page.reload();
      await nav.getByRole('link', { name: 'SOS desk' }).click();
      await expect(page.getByRole('heading', { name: 'SOS queue', level: 1 })).toBeVisible();
      await expect(page.getByRole('note')).toContainText(
        'Drill/synthetic. No staffed 24/7 desk yet; live alerts are off.',
      );

      // Start a drill linked to the traveller's case.
      await page.getByLabel('Priority').last().selectOption('critical');
      await page.getByLabel('Area').selectOption('vang_vieng');
      await page.getByLabel('eTravel case reference (optional)').fill(reference);
      await page.getByRole('button', { name: 'Start drill' }).click();
      const title = page.getByRole('heading', { level: 1 });
      await expect(title).toHaveText(/^DRILL-[0-9A-F]{8}$/);
      const drill = (await title.textContent())!;
      await expect(page.getByText('SOS DESK · DRILL')).toBeVisible();
      await expect(page.getByText('Map view is not available yet.')).toBeVisible();
      await expect(page.getByText('18.92, 102.45')).toBeVisible();
      await expect(page.getByText(reference)).toBeVisible();
      expect(await axe(page)).toEqual([]);

      await page.getByRole('button', { name: 'Acknowledge', exact: true }).click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Case acknowledged.' }),
      ).toBeVisible();
      await page
        .getByLabel('Responder (sample directory)')
        .selectOption({ label: 'Vang Vieng clinic (sample) · Hospital · Vang Vieng' });
      await page.getByRole('button', { name: 'Assign responder' }).click();
      await expect(page.getByText('Vang Vieng clinic (sample) · Hospital').first()).toBeVisible();
      await page.getByLabel('Add a log note').fill('Drill: caller is at the river bank');
      await page.getByRole('button', { name: 'Add note' }).click();
      const log = page.getByRole('list').filter({ hasText: 'Drill opened' });
      await expect(log).toContainText('Drill: caller is at the river bank');
      await page.getByLabel('Escalation reason').fill('Drill: clinic cannot take the case');
      await page.getByRole('button', { name: 'Escalate' }).click();
      await expect(log).toContainText('Escalated');
      await expect(page.getByLabel('Escalation reason')).toHaveCount(0);
      expect(await axe(page)).toEqual([]);
      await page.screenshot({ path: info.outputPath('sosdesk-case-desktop.png'), fullPage: true });

      // Tablet: one column, no sideways page scroll.
      await page.setViewportSize({ width: 820, height: 1180 });
      expect(await noSideScroll(page)).toBe(true);
      await page.screenshot({ path: info.outputPath('sosdesk-case-tablet.png'), fullPage: true });

      // The queue lists it with a timer since opening.
      await page.getByRole('link', { name: 'Back to SOS queue' }).click();
      const row = page.getByRole('row').filter({ hasText: drill });
      await expect(row).toContainText('Critical');
      await expect(row).toContainText('Escalated');
      await expect(row).toContainText(/\d+ min/);
      expect(await noSideScroll(page)).toBe(true);
      expect(await axe(page)).toEqual([]);
      await page.screenshot({ path: info.outputPath('sosdesk-queue-tablet.png'), fullPage: true });

      // The console audit shows the transitions, not the note or the location.
      await nav.getByRole('link', { name: 'Console audit' }).click();
      const trail = page.getByRole('list').filter({ hasText: 'SOS desk · escalated' });
      await expect(trail).toContainText(drill);
      await expect(page.getByText('river bank')).toHaveCount(0);
      await expect(page.getByText('102.45')).toHaveCount(0);

      // The traveller sees the drill's status, labelled as a drill, under the unchanged
      // non-monitored warning and emergency numbers (live alert stays off).
      await withTenantFlag('traveller.app', travellerTenant, async () => {
        await withTenantFlag('sos.desk', travellerTenant, async () => {
          await page.setViewportSize({ width: 390, height: 844 });
          await page
            .getByLabel('Switch demonstration account')
            .selectOption({ label: 'Dao · unrelated traveller' });
          const tabs = page.getByRole('navigation', { name: 'Traveller navigation' });
          await tabs.getByRole('link', { name: 'SOS', exact: true }).click();
          await expect(page.getByRole('heading', { name: 'SOS', level: 1 })).toBeVisible();
          await expect(page.getByRole('note')).toContainText(
            'This is not a monitored emergency service.',
          );
          await expect(page.getByRole('link', { name: 'Police 1191' })).toBeVisible();
          const card = page.getByRole('region', { name: 'Desk drill status (testing)' });
          await expect(card).toContainText(`Drill ${drill}`);
          await expect(card).toContainText('Escalated');
          await expect(card).toContainText('Nobody is sent to help');
          expect(await noSideScroll(page)).toBe(true);
          expect(await axe(page)).toEqual([]);
          await page.screenshot({
            path: info.outputPath('sosdesk-traveller-phone.png'),
            fullPage: true,
          });
        });
      });
    });
  });
});
