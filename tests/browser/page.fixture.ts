import { expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * Waits until every finite animation has ended. A half-faded badge has a lower contrast than
 * the settled one, so an accessibility check that lands mid-fade fails at random.
 */
export async function settled(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/** WCAG 2.2 A and AA violations of the settled screen, or of one part of it. */
export async function axe(page: Page, part?: string) {
  await settled(page);
  const check = new AxeBuilder({ page }).withTags([
    'wcag2a',
    'wcag2aa',
    'wcag21a',
    'wcag21aa',
    'wcag22aa',
  ]);
  const result = await (part ? check.include(part) : check).analyze();
  return result.violations.map((v) => ({
    id: v.id,
    nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
  }));
}

/**
 * Signs in to the admin console as a demonstration account and waits until the console shows
 * that account. Two console accounts open on the same heading, so after a switch the heading
 * alone may still be the previous account's screen, which then changes under the test.
 */
export async function signInConsole(page: Page, account: string) {
  await page.goto('/');
  await page.getByLabel('Demonstration account').selectOption({ label: account });
  const shown = page.locator('.admin-console .account-switch');
  await expect(shown.locator('option:checked')).toHaveText(account);
  await expect(shown).toBeEnabled();
}
