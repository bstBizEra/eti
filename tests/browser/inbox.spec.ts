import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type pg from 'pg';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

// Inbox in the phone-first shells (ADR-095, retest finding NT2): traveller and hospital get the
// same bell and panel as staff while `ui.notifications` is on. Rows are synthetic.
const dao = '00000000-0000-4000-8000-000000000006';
const keo = '00000000-0000-4000-8000-000000003201';
const hospitalTenant = '00000000-0000-4000-8000-000000003200';

async function seedRow(pool: pg.Pool, user: string, tenant: string) {
  await pool.query(
    `INSERT INTO notifications(id,user_id,tenant_id,kind,title_key,source_id)
     VALUES($1,$2,$3,'hospital.notice.recorded','notifications.hospital.notice.recorded',$4)`,
    [randomUUID(), user, tenant, randomUUID()],
  );
}

async function openAndRead(page: Page) {
  const bell = page.getByRole('button', { name: 'Notifications, 1 unread' });
  await expect(bell).toBeVisible();
  await bell.click();
  const sheet = page.getByRole('dialog', { name: 'Notifications' });
  await expect(sheet.getByText('Hospital visit notice recorded (demonstration)')).toBeVisible();
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
  );
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(result.violations.map((v) => v.id)).toEqual([]);
  await sheet.getByRole('button', { name: 'Mark as read' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeFocused();
}

test('traveller shell: bell only while ui.notifications is on; inbox opens and marks read', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone-first shell.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withTenantFlag('traveller.app', travellerTenant, async (pool) => {
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Dao · unrelated traveller' });
    await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Notifications/ })).toHaveCount(0);
    await withTenantFlag('ui.notifications', travellerTenant, async () => {
      await pool.query(
        'UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL',
        [dao],
      );
      await seedRow(pool, dao, travellerTenant);
      await page.reload();
      await openAndRead(page);
    });
  });
});

test('hospital portal: the desk sees its own inbox without application links', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone-first portal.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withTenantFlag('portal.hospital', hospitalTenant, () =>
    withTenantFlag('ui.notifications', hospitalTenant, async (pool) => {
      await pool.query(
        'UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL',
        [keo],
      );
      await seedRow(pool, keo, hospitalTenant);
      await page.goto('/');
      await page.getByRole('combobox').selectOption({ label: 'Keo · hospital desk (sample)' });
      await expect(page.getByRole('link', { name: 'Open application' })).toHaveCount(0);
      await openAndRead(page);
    }),
  );
});

test('border app: the officer sees the TeleTour rows already sent to them', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone-first app.');
  const khamla = '00000000-0000-4000-8000-000000000014';
  const borderTenant = '00000000-0000-4000-8000-000000000302';
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withTenantFlag('portal.border', borderTenant, () =>
    withTenantFlag('ui.notifications', borderTenant, async (pool) => {
      await pool.query(
        'UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL',
        [khamla],
      );
      await seedRow(pool, khamla, borderTenant);
      await page.goto('/');
      await page
        .getByLabel('Demonstration account')
        .selectOption({ label: 'Khamla · border officer' });
      await openAndRead(page);
    }),
  );
});
