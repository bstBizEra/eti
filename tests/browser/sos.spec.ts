import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { travellerTenant, withTenantFlag } from './flags.fixture.js';

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
}

// SOS v1 must never promise or imply a live or monitored response (ADR-030).
const forbidden = [
  'help is on the way',
  'alerted',
  'monitored 24/7',
  "we've been notified",
  'we have been notified',
];
async function expectNoPromise(page: Page) {
  const text = (await page.locator('#main-content').innerText()).toLowerCase();
  for (const phrase of forbidden)
    expect(text, `forbidden phrase "${phrase}"`).not.toContain(phrase);
}

async function openSos(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page
    .getByLabel('Demonstration account')
    .selectOption({ label: 'Dao · unrelated traveller' });
  await expect(page.getByRole('navigation', { name: 'Traveller navigation' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Traveller navigation' })
    .getByRole('link', { name: 'SOS', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'SOS', level: 1 })).toBeVisible();
}

const share = (page: Page) => page.getByRole('region', { name: 'Share my location by SMS' });

test('SOS v1: non-monitored wording, pending numbers, tel: links, location SMS, medical ID', async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 17.96667, longitude: 102.6, accuracy: 20 });
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await openSos(page);
    const warning = page.getByRole('note');
    await expect(warning).toContainText('This is not a monitored emergency service.');
    await expect(warning).toContainText('Call emergency services first.');
    // The warning is the first thing under the heading.
    const order = await page
      .locator('.traveller-sos > *')
      .evaluateAll((els) => els.map((e) => e.className || e.tagName));
    expect(order.slice(0, 2)).toEqual(['H1', 'sos-warning']);

    for (const [name, number] of [
      ['Police', '1191'],
      ['Fire', '1190'],
      ['Ambulance', '1195'],
    ]) {
      const call = page.getByRole('link', { name: `${name} ${number}` });
      await expect(call).toHaveAttribute('href', `tel:${number}`);
      await expect(call.locator('xpath=..')).toContainText('Pending Ministry confirmation');
    }
    await expect(page.getByRole('link', { name: 'Find a hospital or clinic' })).toHaveAttribute(
      'href',
      '#hospitals',
    );
    await expectNoPromise(page);
    expect(await axe(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('sos.png'), fullPage: true });

    // Accessible path: a normal button and a confirm step instead of press-and-hold.
    await share(page).getByRole('button', { name: 'Share without holding' }).click();
    await expect(share(page)).toContainText('Nothing is sent yet.');
    await share(page).getByRole('button', { name: 'Get my location' }).click();
    const open = share(page).getByRole('link', { name: 'Open messages app' });
    await expect(open).toBeVisible();
    const href = (await open.getAttribute('href')) ?? '';
    expect(href.startsWith('sms:?&body=')).toBe(true);
    const body = decodeURIComponent(href.slice('sms:?&body='.length));
    expect(body).toContain('17.96667,102.60000');
    expect(body).toContain('geo:17.96667,102.60000;u=20');
    expect(body).not.toMatch(/https?:\/\//);
    await expectNoPromise(page);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('sos-sms-ready.png'), fullPage: true });

    // Press and hold also works with a pointer; a short tap only explains the gesture.
    await share(page).getByRole('button', { name: 'Start again' }).click();
    const hold = share(page).getByRole('button', { name: 'Hold to share' });
    await hold.click();
    await expect(share(page)).toContainText('Keep holding');
    await expect(share(page).getByRole('link', { name: 'Open messages app' })).toHaveCount(0);
    const box = (await hold.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1800);
    await page.mouse.up();
    await expect(share(page).getByRole('link', { name: 'Open messages app' })).toHaveAttribute(
      'href',
      /17\.96667%2C102\.60000/,
    );

    // Medical ID: on this device only, viewable on the SOS screen, deletable.
    const medical = page.getByRole('region', { name: 'Medical ID' });
    await expect(medical).toContainText('never sent to eTravel');
    let posted = 0;
    page.on('request', (r) => {
      if (r.method() !== 'GET' && r.postData()?.includes('Synthetic peanut')) posted++;
    });
    await medical.getByRole('button', { name: 'Add medical ID' }).click();
    await medical.getByLabel('Blood type').selectOption('O+');
    await medical.getByLabel('Allergies').fill('Synthetic peanut allergy');
    await medical.getByLabel('Emergency contact phone').fill('+856 20 0000 0000');
    expect(await axe(page)).toEqual([]);
    await medical.getByRole('button', { name: 'Save on this device' }).click();
    await expect(medical).toContainText('Medical ID saved on this device only.');
    await expect(medical).toContainText('Synthetic peanut allergy');
    await expect(medical.getByRole('link', { name: '+856 20 0000 0000' })).toHaveAttribute(
      'href',
      'tel:+8562000000000',
    );
    await page.reload();
    await expect(page.getByRole('region', { name: 'Medical ID' })).toContainText(
      'Synthetic peanut allergy',
    );
    const keys = await page.evaluate(() => Object.keys(localStorage));
    expect(keys.filter((k) => k.startsWith('etravel.medicalId.v1.'))).toHaveLength(1);
    expect(posted).toBe(0);
    await page.screenshot({ path: info.outputPath('sos-medical.png'), fullPage: true });

    await page.getByRole('button', { name: 'Delete medical ID' }).click();
    await expect(page.getByRole('region', { name: 'Medical ID' })).toContainText(
      'Medical ID deleted from this device.',
    );
    await expect(page.getByText('Synthetic peanut allergy')).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).some((k) => k.startsWith('etravel.medicalId.')),
      ),
    ).toBe(false);

    // Signing out removes a saved medical ID from this browser.
    await page.getByRole('button', { name: 'Add medical ID' }).click();
    await page.getByLabel('Medications').fill('Synthetic medication');
    await page.getByRole('button', { name: 'Save on this device' }).click();
    await expect(page.getByText('Synthetic medication')).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByLabel('Demonstration account')).toBeVisible();
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).some((k) => k.startsWith('etravel.medicalId.')),
      ),
    ).toBe(false);
  });
});

test('SOS v1: denied location still prepares a message without location', async ({
  page,
  context,
}) => {
  await context.clearPermissions();
  await withTenantFlag('traveller.app', travellerTenant, async () => {
    await openSos(page);
    await share(page).getByRole('button', { name: 'Share without holding' }).click();
    await share(page).getByRole('button', { name: 'Get my location' }).click();
    await expect(share(page)).toContainText('You can still send a message without your location.');
    const href = (await share(page)
      .getByRole('link', { name: 'Open messages app' })
      .getAttribute('href'))!;
    const body = decodeURIComponent(href.slice('sms:?&body='.length));
    expect(body).toContain('could not share my location');
    expect(body).not.toContain('geo:');
    await expectNoPromise(page);
    expect(await axe(page)).toEqual([]);
  });
});
