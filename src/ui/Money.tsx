// A kip amount with indicative USD, THB and CNY (RMB) figures beside it (ADR-071). The kip
// figure is the stored, charged and decided amount; the others are converted at the published
// rate and say so. Any other currency (a record made before ADR-071) is shown as stored.
import { lakEquivalents, parseAmount, type DisplayCurrency } from '../../shared/money';
import { useExchangeRates } from '../exchangeRates';
import { t } from '../i18n';
import { date, money } from '../lib';

/** "≈ USD 3.20 · THB 110 · CNY 23.40", or nothing without a published rate. */
export function FxHint({
  minor,
  currency = 'LAK',
  only,
}: {
  minor: number;
  currency?: string;
  only?: readonly DisplayCurrency[];
}) {
  const fx = useExchangeRates();
  if (currency !== 'LAK') return null;
  const list = lakEquivalents(minor, fx.rates, only);
  if (!list.length) return null;
  const basis = [
    fx.effectiveOn ? `${t('rate of')} ${date(fx.effectiveOn)}` : null,
    fx.source,
    fx.stale ? t('may be out of date') : null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <span className="fx-hint" data-testid="fx-hint">
      ≈ {list.map((x) => x.text).join(' · ')}
      <span className="fx-basis">
        {' '}
        ({t('indicative')}
        {basis ? `, ${basis}` : ''})
      </span>
    </span>
  );
}

/** The amount as stored, then the indicative conversions on their own line. */
export function Money({
  minor,
  currency,
  only,
}: {
  minor: number;
  currency: string;
  only?: readonly DisplayCurrency[];
}) {
  return (
    <span className="money">
      <span className="money-main">{money(minor, currency)}</span>
      <FxHint minor={minor} currency={currency} only={only} />
    </span>
  );
}

/**
 * Under a typed amount: what will be stored ("LAK 1,500,000 ≈ USD 70"), so a missing or
 * extra zero shows before it is sent, or how to type it when the text does not parse.
 */
export function AmountEcho({
  text,
  currency = 'LAK',
  id,
}: {
  text: string;
  currency?: string;
  id?: string;
}) {
  if (!text.trim()) return null;
  const minor = parseAmount(text, currency);
  return minor === null ? (
    <span className="amount-echo error" id={id} role="status">
      {currency === 'LAK'
        ? t('Use whole kip, for example 1500000 or 1,500,000.')
        : t('Use digits with up to two decimals, for example 1200.50.')}
    </span>
  ) : (
    <span className="amount-echo" id={id} aria-live="polite">
      {money(minor, currency)} <FxHint minor={minor} currency={currency} />
    </span>
  );
}
