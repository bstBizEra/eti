// A kip amount with indicative USD, THB and CNY (RMB) figures beside it (ADR-071). The kip
// figure is the stored, charged and decided amount; the others are converted at the published
// rate and say so. Any other currency (a record made before ADR-071) is shown as stored.
import { lakEquivalents, type DisplayCurrency } from '../../shared/money';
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
