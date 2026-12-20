import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { withTenantFlag } from './flags.fixture.js';
import {
  borderAuthority,
  borderOfficerWattay,
  seedBorder,
  syntheticBorderToken,
} from '../../scripts/border-seed.js';

// Border officer phone app (ADR-037) on the synthetic seed (scripts/border-seed.ts): the
// Boten officer downloads the list, checks QR offline, confirms and flags while offline,
// then syncs and sees the server's conflicts. Phone only.

const LAO = /[຀-໿]/;
const seedId = (n: number) => `00000000-0000-4000-8031-${String(n).padStart(12, '0')}`;

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

const check = async (page: Page, value: string) => {
  await page.getByLabel('QR reference').fill(value);
  const started = Date.now();
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.locator('.border-result')).toBeVisible();
  return Date.now() - started;
};

test('border app: offline check, confirm, group mode, flag and sync with conflicts', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone-first screen; covered at phone width.');
  await withTenantFlag('portal.border', borderAuthority, async (pool) => {
    // The check database is seeded when the run starts, dated by that Vientiane day. A run
    // that crosses Vientiane midnight (17:00 UTC) before this test would leave every row a
    // day behind the server's "today". Re-date the rows to the current Vientiane day first;
    // the seed is an upsert, so this only moves expected_date.
    await seedBorder(pool);
    await page.goto('/');
    await page
      .getByLabel('Demonstration account')
      .selectOption({ label: 'Khamla · border officer' });
    await expect(page.getByRole('heading', { name: 'Boten', level: 1 })).toBeVisible();
    await expect(page).toHaveURL(/\/border/);
    await expect(page.getByText(/List saved .* · 7 expected/)).toBeVisible();
    await expect(page.getByText('not official entry or exit records')).toBeVisible();
    expect(await axe(page)).toEqual([]);

    // Finding 7: the camera button is always offered; without a QR reader it says why.
    const camera = page.getByRole('button', { name: 'Scan with camera' });
    await expect(camera).toBeVisible();
    if (!(await page.evaluate(() => 'BarcodeDetector' in window))) {
      await camera.click();
      await expect(
        page.getByText('This browser cannot read QR codes with the camera.'),
      ).toBeVisible();
    }
    // Offline from here: every check resolves against the saved list.
    await context.setOffline(true);
    await expect(page.getByText('Offline', { exact: true })).toBeVisible();
    const ms = await check(page, 'btn0-a1k7');
    expect(ms).toBeLessThan(2000);
    const match = page.locator('.border-match');
    await expect(match.getByRole('heading', { name: "On this checkpoint's list" })).toBeVisible();
    await expect(match.getByText('S*** T***')).toBeVisible();
    // Insurance and TeleTour permit are separate statuses.
    await expect(match.getByRole('definition').nth(0)).toHaveText('Insurer confirmed (demo)');
    await expect(match.getByRole('definition').nth(1)).toHaveText('Not applicable');
    await page.screenshot({ path: info.outputPath('border-match.png'), fullPage: true });

    // Not on the list: never a positive result.
    await check(page, 'ZZZZ9999');
    await expect(page.getByRole('alert').getByText('Cannot confirm')).toBeVisible();
    await expect(page.getByRole('button', { name: /Confirm/ })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('border-cannot-confirm.png'), fullPage: true });
    // Finding 8: a known code for another day says when, not "unknown"; still no confirm.
    await check(page, 'btn3-l9c4');
    const elsewhere = page.locator('.border-result.elsewhere');
    await expect(elsewhere.getByRole('heading', { name: 'Not expected today' })).toBeVisible();
    await expect(elsewhere).toContainText('Expected to enter on');
    await expect(page.getByText('Cannot confirm')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Confirm/ })).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('border-other-day.png'), fullPage: true });
    await check(page, 'AB-12');
    await expect(page.getByText('This is not a readable QR reference.')).toBeVisible();
    // A scanned QR link resolves by token hash, also offline.
    await check(page, `https://example.invalid/#verify/${syntheticBorderToken(6)}`);
    await expect(match.getByText('E*** T***')).toBeVisible();
    await expect(match.getByRole('button', { name: 'Confirm exit' })).toBeVisible();

    // Confirm one entry while offline: it waits on the phone.
    await check(page, 'BTN0A1K7');
    await match.getByRole('button', { name: 'Confirm entry' }).click();
    await expect(match.getByText('Recorded on this phone · waiting to sync')).toBeVisible();
    await expect(match.getByRole('button', { name: 'Confirm entry' })).toHaveCount(0);
    await expect(page.getByText('1 waiting to sync')).toBeVisible();

    // Group mode: confirm three, the fourth is flagged as not present.
    await check(page, 'BTN0G2M4');
    await match.getByRole('button', { name: 'Open group G-BTN24' }).click();
    await expect(page.getByRole('heading', { name: 'Group G-BTN24 (4)' })).toBeVisible();
    await page.getByRole('checkbox', { name: /Present: D\*\*\* S\*\*\*/ }).uncheck();
    await expect(page.getByRole('checkbox', { name: /Flag the 1 not present/ })).toBeChecked();
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('border-group.png'), fullPage: true });
    await page.getByRole('button', { name: 'Confirm entry for 3' }).click();
    await expect(page.getByText('5 waiting to sync')).toBeVisible();

    // Flag an issue with a reason and a note.
    await check(page, 'BTN1A7Y5');
    await match.getByRole('button', { name: 'Flag an issue' }).click();
    await page.getByRole('radio', { name: 'Insurance or permit status concern' }).check();
    await page.getByLabel('Note (optional)').fill('Payment shown as pending at the counter');
    await expect(page.getByText('Do not write names, document numbers')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.getByRole('button', { name: 'Save issue' }).click();
    await expect(page.getByText('6 waiting to sync')).toBeVisible();

    // While the phone is offline, the server changes: Wattay confirms traveller S*** T***
    // first, and one group member's trip is withdrawn upstream.
    await pool.query(
      `INSERT INTO border_events(id,authority_tenant_id,officer_id,arrival_id,traveller_key,checkpoint_code,kind,arrival_version,idempotency_key,recorded_at)
       VALUES(gen_random_uuid(),$1,$2,$3,$4,'4','entry',1,gen_random_uuid(),now())`,
      [borderAuthority, borderOfficerWattay, seedId(8), seedId(1001)],
    );
    await pool.query('UPDATE border_arrivals SET revoked=true WHERE id=$1', [seedId(4)]);

    // Back online: the queue syncs by itself; server wins on conflicts.
    await context.setOffline(false);
    await expect(page.getByText('All actions synced')).toBeVisible();
    await page.getByRole('button', { name: /^Sync \(2\)/ }).click();
    const answers = page.getByRole('list', { name: 'Server answers' }).getByRole('listitem');
    await expect(answers).toHaveCount(2);
    await expect(answers.filter({ hasText: 'S*** T***' })).toContainText(
      'Already recorded by another officer or checkpoint',
    );
    await expect(answers.filter({ hasText: 'C*** S***' })).toContainText('withdrawn');
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('border-conflicts.png'), fullPage: true });

    const events = await pool.query(
      'SELECT arrival_id,kind,reason FROM border_events WHERE authority_tenant_id=$1 ORDER BY arrival_id,kind',
      [borderAuthority],
    );
    expect(events.rows.map((r) => [r.arrival_id, r.kind, r.reason])).toEqual([
      [seedId(2), 'entry', null],
      [seedId(3), 'entry', null],
      [seedId(5), 'flag', 'headcount_mismatch'],
      [seedId(7), 'flag', 'status_concern'],
      [seedId(8), 'entry', null],
    ]);

    // The list shows the server's view: withdrawn member cannot be confirmed.
    await page.getByRole('button', { name: 'Check QR' }).click();
    await check(page, 'BTN0G4R2');
    await expect(match.getByRole('heading', { name: 'Cannot confirm' })).toBeVisible();
    await expect(match.getByRole('button', { name: /Confirm/ })).toHaveCount(0);
    await check(page, 'BTN0A1K7');
    await expect(match.getByText(/Entry already recorded at another checkpoint/)).toBeVisible();

    // Lao at 320px: no sideways scroll, no text under 12px, Lao body at least 15px.
    await page.getByRole('button', { name: /Switch language/ }).click();
    await expect(page.getByText('ຢູ່ໃນລາຍຊື່ຂອງດ່ານນີ້').first()).toBeVisible();
    // Audit F1: the list-saved time uses the Lao month, not an English one.
    const synced = await page.locator('.border-sync').innerText();
    expect(synced).not.toMatch(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/);
    expect(synced).toMatch(/(ມ\.ກ|ກ\.ພ|ມ\.ນ|ມ\.ສ|ພ\.ພ|ມິ\.ຖ|ກ\.ລ|ສ\.ຫ|ກ\.ຍ|ຕ\.ລ|ພ\.ຈ|ທ\.ວ)\./);
    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const texts = await page.evaluate((lao) => {
      const pattern = new RegExp(lao);
      return [...document.querySelectorAll<HTMLElement>('.border-app *')]
        .filter((el) => el.getClientRects().length && el.clientHeight > 1)
        .map((el) => ({
          own: [...el.childNodes]
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent ?? '')
            .join('')
            .trim(),
          size: parseFloat(getComputedStyle(el).fontSize),
          body: !!el.closest('p, li, dd') && !el.closest('h1,h2,h3,button,label,.badge,.eyebrow'),
        }))
        .filter((t) => t.own)
        .map((t) => ({ ...t, lao: pattern.test(t.own) }));
    }, LAO.source);
    expect(texts.filter((t) => t.size < 12)).toEqual([]);
    expect(texts.filter((t) => t.lao && t.body && t.size < 15)).toEqual([]);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('border-lao-320.png'), fullPage: true });
    await page.getByRole('button', { name: /Switch language/ }).click();

    // Sign-out leaves no list or queue on the phone.
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).some((k) => k.startsWith('etravel.border')),
      ),
    ).toBe(true);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByLabel('Demonstration account')).toBeVisible();
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).some((k) => k.startsWith('etravel.border')),
      ),
    ).toBe(false);
  });
});

test('border app is a placeholder while the flag is off', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone-first screen; covered at phone width.');
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: 'Khamla · border officer' });
  await expect(page.getByRole('heading', { name: 'This workspace is not open yet' })).toBeVisible();
  await expect(page.locator('.border-app')).toHaveCount(0);
});
