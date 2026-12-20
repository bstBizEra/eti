// Settings section "Currency and exchange rates". Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useId, useState } from 'react';
import { t } from '../../i18n';
import {
  type ExchangeRatesSetting,
  type RateCadence,
  bolRatePage,
  exchangeRatesStale,
  rateCadenceNames,
  rateCadences,
} from '../../../shared/settings';
import {
  displayCurrencies,
  displayCurrencyNames,
  formatForeign,
  formatLak,
  fromLak,
  type DisplayCurrency,
} from '../../../shared/money';
import { FieldsProps } from './common';

/** One sample kip amount to show what a rate means: LAK 1,000,000. */
const rateSample = 100_000_000;

export function RatesView({ value }: { value: ExchangeRatesSetting }) {
  return (
    <dl className="admin-facts settings-facts">
      <div>
        <dt>{t('Base currency')}</dt>
        <dd>{t('Lao kip (LAK), stored for every amount')}</dd>
      </div>
      {displayCurrencies.map((c) => {
        const rate = value.rates[c];
        const sample = fromLak(rateSample, c, value.rates);
        return (
          <div key={c}>
            <dt>{t(displayCurrencyNames[c])}</dt>
            <dd>
              {rate === null
                ? t('Not shown')
                : `1 ${c} = ${formatLak(Math.round(rate * 100))}${
                    sample === null
                      ? ''
                      : ` · ${formatLak(rateSample)} ≈ ${formatForeign(sample, c)}`
                  }`}
            </dd>
          </div>
        );
      })}
      <div>
        <dt>{t('Source')}</dt>
        <dd>{value.source ?? '—'}</dd>
      </div>
      <div>
        <dt>{t('Applies from')}</dt>
        <dd>
          {value.effectiveOn ?? '—'}
          {exchangeRatesStale(value) && (
            <strong className="field-error" data-testid="rates-stale">
              {' '}
              · {t('Out of date: older than the update schedule allows')}
            </strong>
          )}
        </dd>
      </div>
      <div>
        <dt>{t('Update schedule')}</dt>
        <dd>{t(rateCadenceNames[value.cadence ?? 'daily'])}</dd>
      </div>
    </dl>
  );
}

export function RatesFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as ExchangeRatesSetting;
  const id = useId();
  const [text, setText] = useState<Record<DisplayCurrency, string>>(() => ({
    USD: body.rates.USD === null ? '' : String(body.rates.USD),
    THB: body.rates.THB === null ? '' : String(body.rates.THB),
    CNY: body.rates.CNY === null ? '' : String(body.rates.CNY),
  }));
  const setRate = (c: DisplayCurrency, v: string) => {
    setText({ ...text, [c]: v });
    const clean = v.trim().replace(/,/g, '');
    const n = clean === '' ? null : Number(clean);
    setBody({ ...body, rates: { ...body.rates, [c]: n === null || Number.isNaN(n) ? -1 : n } });
  };
  const error = (key: string) =>
    issues.get(key) && (
      <small id={`${id}-${key}`} className="field-error">
        {t(issues.get(key)!)}
      </small>
    );
  return (
    <>
      <p className="muted">
        {t('Kip for one unit of each currency. Leave a rate empty to hide that currency.')}
      </p>
      {displayCurrencies.map((c) => {
        const key = `rates.${c}`;
        return (
          <label className="field" key={c}>
            <span>
              {t(displayCurrencyNames[c])} · {t('kip for 1')} {c}
            </span>
            <input
              inputMode="decimal"
              autoComplete="off"
              value={text[c]}
              placeholder={c === 'USD' ? '21500' : c === 'THB' ? '640' : '3000'}
              aria-invalid={issues.has(key) || undefined}
              aria-describedby={issues.has(key) ? `${id}-${key}` : undefined}
              onChange={(e) => setRate(c, e.target.value)}
            />
            {error(key)}
          </label>
        );
      })}
      <label className="field">
        <span>{t('Source of the rates')}</span>
        <input
          value={body.source ?? ''}
          maxLength={120}
          placeholder={t('For example Bank of the Lao PDR reference rate')}
          aria-invalid={issues.has('source') || undefined}
          aria-describedby={issues.has('source') ? `${id}-source` : undefined}
          onChange={(e) => setBody({ ...body, source: e.target.value || null })}
        />
        {error('source')}
      </label>
      <label className="field">
        <span>{t('Applies from')}</span>
        <input
          type="date"
          value={body.effectiveOn ?? ''}
          aria-invalid={issues.has('effectiveOn') || undefined}
          aria-describedby={issues.has('effectiveOn') ? `${id}-effectiveOn` : undefined}
          onChange={(e) => setBody({ ...body, effectiveOn: e.target.value || null })}
        />
        {error('effectiveOn')}
      </label>
      <label className="field">
        <span>{t('Update schedule')}</span>
        <select
          value={body.cadence ?? 'daily'}
          onChange={(e) => setBody({ ...body, cadence: e.target.value as RateCadence })}
        >
          {rateCadences.map((c) => (
            <option key={c} value={c}>
              {t(rateCadenceNames[c])}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">
        {t(
          'Bank of the Lao PDR publishes buy and sell rates each banking day. Enter the mid point of buy and sell.',
        )}{' '}
        <a href={bolRatePage} target="_blank" rel="noreferrer">
          {t('Open the BOL exchange rate page')}
        </a>
      </p>
    </>
  );
}
