/**
 * Reads today's Bank of the Lao PDR exchange rates (ADR-072) and prints an exchange_rates draft
 * body for Admin Settings: kip per USD, THB and CNY at the mid of BOL's buy and sell rates.
 *
 *   npm run fx:bol                          # fetch https://www.bol.gov.la/en/ExchangRate
 *   npm run fx:bol -- --file page.html      # read a saved copy of the page instead
 *   npm run fx:bol -- --previous 22600      # also warn when USD moved more than 2%
 *
 * It writes nothing. An operations admin pastes the figures into a new Exchange rates draft;
 * a second admin or finance member approves it (four-eyes, ADR-060). The proposed nightly job
 * (ADR-072, PENDING) would create that draft itself, still leaving approval to people.
 */
import { readFileSync } from 'node:fs';
import { bolDraftBody, fetchBolPage, largestMove, parseBolExchangeRates } from '../server/fxBol.js';

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const file = arg('--file');
const html = file ? readFileSync(file, 'utf8') : await fetchBolPage();
const bol = parseBolExchangeRates(html);
const body = bolDraftBody(bol);
console.log(`BOL exchange rates of ${bol.date} (kip per unit):`);
for (const [code, q] of Object.entries(bol.quotes))
  console.log(`  ${code}: buy ${q.buy}  sell ${q.sell}  -> mid ${q.mid}`);
const previousUsd = arg('--previous');
if (previousUsd) {
  const move = largestMove({ USD: Number(previousUsd), THB: null, CNY: null }, body.rates);
  if (move && move.percent > 2)
    console.log(`WARNING: ${move.currency} moved ${move.percent}% since the previous rate.`);
}
console.log('\nDraft body for Admin Settings > Currency and exchange rates:');
console.log(JSON.stringify(body, null, 2));
