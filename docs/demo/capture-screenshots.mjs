// Walks the demo journeys on the running dev stack and captures presenter screenshots (deviceScaleFactor 2).
// Usage: node docs/demo/capture-screenshots.mjs   (dev servers running; uses installed Google Chrome)
// It creates extra synthetic cases; reset afterwards with the run sheet's "Reset demo data" step.
import { chromium, devices } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const BASE = process.env.DEMO_BASE ?? 'http://127.0.0.1:5180';
const DIR = 'docs/demo/screenshots';
mkdirSync(DIR, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const problems = [];
const results = [];
function watch(page, label) {
  page.on('console', (m) => m.type() === 'error' && problems.push(`[${label}] console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`[${label}] pageerror: ${e.message}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`[${label}] HTTP ${r.status()} ${r.url()}`));
}
async function step(name, fn) {
  try {
    await fn();
    results.push(`PASS ${name}`);
  } catch (e) {
    results.push(`FAIL ${name}: ${String(e.message).split('\n')[0]}`);
  }
}
const shot = (page, name, fullPage = false) => page.screenshot({ path: `${DIR}/${name}.png`, fullPage });

const desktop = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
const page = await desktop.newPage();
watch(page, 'desktop');
const sw = async (label) => {
  await page.getByLabel('Switch demonstration account').selectOption({ label });
  await page.waitForLoadState('networkidle');
};

await step('a. sign-in screen', async () => {
  await page.goto(BASE + '/');
  await page.getByRole('heading', { name: 'Welcome to eTravel' }).waitFor();
  await shot(page, '01-sign-in');
});
let indivId;
await step('a. traveller purchase: application → quote → payment → bind → QR', async () => {
  await page.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await page.getByRole('heading', { name: 'Your journeys, in view.' }).waitFor();
  await shot(page, '02-traveller-overview');
  await page.getByRole('link', { name: 'Start an application', exact: true }).click();
  await page.locator('.new-form .place-picker').getByLabel('Province / ແຂວງ').selectOption('10');
  await page.locator('.new-form .place-picker').getByLabel('District / ເມືອງ').selectOption('1005');
  const borders = await (await page.request.get('/reference/border-access.json')).json();
  await page.getByLabel('Planned entry · Border of Access').selectOption(String(borders.checkpoints[0].id));
  await shot(page, '03-trip-details');
  await page.getByRole('button', { name: 'Continue to cover & travellers' }).click();
  await page.getByRole('button', { name: 'Add traveller' }).click();
  await page.getByLabel('Full name', { exact: true }).fill('Mali Demo Traveller');
  await page.getByLabel('Date of birth', { exact: true }).fill('1990-01-01');
  await page.getByLabel('Travel document number').fill('DEMO-LIVE-001');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByText('Your saved draft passes the application checks.').waitFor();
  await shot(page, '04-cover-and-travellers', true);
  await page.getByLabel('I have checked the traveller details').check();
  await page.getByRole('button', { name: 'Submit frozen version' }).click();
  await page.getByRole('heading', { name: 'Submitted version' }).waitFor();
  await page.getByRole('button', { name: 'Get demonstration quote' }).first().click();
  await page.getByLabel('I confirm the listed travellers').waitFor();
  await shot(page, '05-demo-quote', true);
  await page.getByLabel('I confirm the listed travellers').check();
  await page.getByRole('button', { name: 'Accept demonstration terms' }).click();
  await page.getByRole('radio', { name: /Lao QR/ }).check();
  await page.getByRole('button', { name: 'Create demonstration payment' }).click();
  await page.getByText('Method: LAO QR').waitFor();
  await shot(page, '06-demo-payment-lao-qr', true);
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  await page.getByRole('button', { name: 'Run demonstration bind' }).click();
  await page.locator('.page-heading').getByText('Demo complete', { exact: true }).waitFor();
  indivId = page.url().split('#case/')[1];
  await shot(page, '07-demo-complete-qr', true);
});

await step('b. operator group: XLSX roster import', async () => {
  await page.goto(BASE + '/');
  await sw('Sone · tour operator');
  await page.getByRole('heading', { name: 'Your journeys, in view.' }).waitFor();
  await shot(page, '09-operator-overview');
  await page.goto(BASE + '/#new');
  await page.getByRole('heading', { name: 'Create a group trip' }).waitFor();
  await page.getByRole('button', { name: 'Continue to cover & travellers' }).click();
  const destination = page.locator('.draft-editor .place-picker').first();
  await destination.getByLabel('Province / ແຂວງ').selectOption('16');
  await destination.getByLabel('District / ເມືອງ').selectOption('1604');
  await page.getByText('Import a CSV or XLSX manifest').click();
  await page.getByLabel('CSV or XLSX file').setInputFiles('docs/demo/demo-roster.xlsx');
  await page.getByRole('button', { name: 'Preview manifest' }).click();
  await page.getByText('8 valid rows · 0 errors').waitFor();
  await shot(page, '10-group-xlsx-preview', true);
  await page.getByRole('button', { name: 'Replace draft manifest with these rows' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByRole('heading', { name: 'Bolaven Plateau group tour' }).waitFor();
  await page.locator('input[value="Arthit Demo"]').first().waitFor().catch(() => page.waitForTimeout(1500));
  await shot(page, '10b-group-roster-saved', true);
});
const list = async () => (await (await page.request.get('/api/v1/cases')).json());
let groupA;
await step('b. TeleTour submission view', async () => {
  const body = await list();
  const items = body.items ?? body.cases ?? body;
  groupA = items.find((c) => /Vang Vieng tour/.test(c.destination));
  if (!groupA) throw new Error('seeded Vang Vieng group not found');
  await page.goto(BASE + '/#tour/' + groupA.id);
  await page.reload();
  await page.getByText(/TeleTour version 1/).first().waitFor();
  await shot(page, '11-teletour-submitted', true);
  await page.goto(BASE + '/#case/' + groupA.id);
  await page.reload();
  await page.getByRole('heading', { name: /Vang Vieng tour/ }).first().waitFor();
  await page.locator('#verification img').first().waitFor();
  await shot(page, '11b-group-case-awaiting-review', true);
});
await step('c. tourism officer review + approve', async () => {
  await sw('Noy · tourism reviewer');
  await page.getByRole('heading', { name: 'Tourism review desk' }).waitFor();
  await shot(page, '12-tourism-desk-queue', true);
  await page.getByLabel('Case reference').fill(groupA.reference);
  await page.getByRole('button', { name: 'Find assigned case' }).click();
  await page.getByRole('button').filter({ hasText: groupA.reference }).click();
  await page.getByRole('radio', { name: /^Approve demonstration/ }).check();
  await page.getByLabel('Reason', { exact: true }).fill('Itinerary, licences and roster checked (synthetic).');
  await shot(page, '13-tourism-case-review', true);
  await page.getByRole('button', { name: 'Review decision' }).click();
  await page.getByRole('button', { name: /^Record decision for version/ }).click();
  await page.getByText(/decision has been recorded|Decision recorded/).first().waitFor();
});
await step('c. security officer approve', async () => {
  await sw('Kham · security reviewer');
  await page.getByRole('heading', { name: 'Security review desk' }).waitFor();
  await shot(page, '14-security-desk-queue', true);
  await page.getByLabel('Case reference').fill(groupA.reference);
  await page.getByRole('button', { name: 'Find assigned case' }).click();
  await page.getByRole('button').filter({ hasText: groupA.reference }).click();
  await page.getByRole('radio', { name: /^Approve demonstration/ }).check();
  await page.getByLabel('Reason', { exact: true }).fill('Roster checked (synthetic).');
  await page.getByRole('button', { name: 'Review decision' }).click();
  await page.getByRole('button', { name: /^Record decision for version/ }).click();
  await page.getByText(/decision has been recorded|Decision recorded/).first().waitFor();
});
await step('c. operator runs demo bind after approvals', async () => {
  await sw('Sone · tour operator');
  await page.goto(BASE + '/#case/' + groupA.id);
  await page.reload();
  await page.getByRole('button', { name: 'Run demonstration bind' }).click();
  await page.locator('.badge', { hasText: 'Demo complete' }).first().waitFor();
  await page.locator('#verification img').first().waitFor();
  await shot(page, '15-group-bound-qr', true);
});
await step('e. QR verification lookup', async () => {
  await page.locator('#verification a').first().click();
  await page.getByRole('heading', { name: 'Insurance status' }).waitFor();
  await shot(page, '08-qr-verification', true);
});
await step('d. insurer portal', async () => {
  await page.goto(BASE + '/');
  await sw('Insurer A · demo portal');
  await page.getByRole('heading', { name: 'Insurer pre-review queue' }).waitFor();
  await shot(page, '16-insurer-portal', true);
});
await step('f. Lao navigation toggle', async () => {
  await page.goto(BASE + '/');
  await sw('Mali · traveller');
  await page.getByRole('heading', { name: 'Your journeys, in view.' }).waitFor();
  await page.getByRole('button', { name: 'Toggle Lao navigation preview' }).click();
  await shot(page, '17-lao-navigation');
  await page.getByRole('button', { name: 'Toggle Lao navigation preview' }).click();
});
const verifyHref = indivId
  ? await page.request.get(`/api/v1/cases/${indivId}`).then((r) => r.json()).then((c) => c.verification?.[0]?.token)
  : undefined;
await desktop.close();

const phone = await browser.newContext({ ...devices['iPhone 13'], baseURL: BASE });
const p2 = await phone.newPage();
watch(p2, 'phone');
await step('f. phone viewport', async () => {
  await p2.goto(BASE + '/');
  await p2.getByLabel('Demonstration account').selectOption({ label: 'Mali · traveller' });
  await p2.getByRole('heading', { name: 'Your journeys, in view.' }).waitFor();
  await shot(p2, '18-phone-overview');
  if (groupA) {
    await p2.getByLabel('Switch demonstration account').selectOption({ label: 'Sone · tour operator' });
    await p2.waitForLoadState('networkidle');
    await p2.goto(BASE + '/#case/' + groupA.id);
    await p2.reload();
    await p2.locator('#verification img').first().waitFor();
    await shot(p2, '19-phone-group-qr', true);
    await p2.locator('#verification a').first().click();
    await p2.getByRole('heading', { name: 'Insurance status' }).waitFor();
    await shot(p2, '20-phone-qr-verification', true);
  }
  const wide = await p2.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  if (wide) problems.push('[phone] horizontal scroll on verification page');
});
await browser.close();
console.log(results.join('\n'));
console.log(problems.length ? 'PROBLEMS:\n' + [...new Set(problems)].join('\n') : 'No console errors, page errors or 5xx responses.');
void verifyHref;