import { type ReactNode } from 'react';
import { bandFor, defaultProduct, travelDays, suggestedProduct } from '../../shared/products';
import { featureText, productText, useCatalog } from '../catalog';
import { insurerLogoUrl, useInsurers } from '../insurers';
import { Sparkles } from 'lucide-react';
import { money } from '../lib';
import { t } from '../i18n';
import { insurerName } from '../insurers';
import { FxHint } from '../ui/Money';
export function CoverChoice({
  children,
  startDate,
  endDate,
  travellerCount,
  insurerId,
  onInsurerChange,
  productId,
  onProductChange,
  suggest = false,
}: {
  children: ReactNode;
  startDate: string;
  endDate: string;
  travellerCount: number;
  insurerId: string;
  onInsurerChange: (id: string) => void;
  productId: string;
  onProductChange: (id: string) => void;
  /** Show the suggested package with a one-line reason (traveller app, ADR-027). */
  suggest?: boolean;
}) {
  // Products and rate bands from Admin Settings (ADR-063); the server prices again.
  const products = useCatalog();
  const suggestion = suggest ? suggestedProduct(startDate, endDate, products) : null;
  // Only active partners can be chosen (insurer directory, ADR-062).
  const insurers = useInsurers().filter((i) => i.status === 'active');
  const selectedProduct = products.find((product) => product.id === productId);
  const band = bandFor(productId, startDate, endDate, products);
  const days = travelDays(startDate, endDate);
  const fallback = defaultProduct(products);
  const defaultName = fallback ? productText(fallback, 'name') : '';
  return (
    <div className="coverage-grid">
      <div className="coverage-inputs">
        {children}
        <fieldset className="insurer-choices">
          <legend>{t('Choose one insurer · demonstration')}</legend>
          {insurers.map((insurer) => (
            <label key={insurer.id}>
              <input
                type="radio"
                name="insurer"
                value={insurer.id}
                checked={insurerId === insurer.id}
                onChange={() => onInsurerChange(insurer.id)}
              />
              {insurer.logo ? (
                <img
                  className="insurer-mark"
                  src={insurerLogoUrl(insurer.logo)}
                  alt=""
                  width={32}
                  height={32}
                />
              ) : (
                <span className="insurer-mark" aria-hidden="true">
                  {insurer.mark}
                </span>
              )}
              <span>{insurerName(insurer.name)}</span>
            </label>
          ))}
        </fieldset>
        <p className="fineprint">
          {t(
            'No insurer is pre-selected. A–E are placeholders with the same proposed price and benefits; no insurer offer or logo is approved.',
          )}
        </p>
      </div>
      <fieldset className="package-selection">
        <legend>{t('Choose one package')}</legend>
        {suggestion ? (
          <p className="package-suggestion">
            <Sparkles size={16} aria-hidden="true" />
            <span>
              {t('{name} suggested: your {days}-day trip is in the {band} day band.')
                .replace('{name}', productText(suggestion.product, 'name'))
                .replace('{days}', String(suggestion.days))
                .replace('{band}', `${suggestion.band.minDays}–${suggestion.band.maxDays}`)}
              {suggestion.alternative &&
                ' ' +
                  (suggestion.alternative.available
                    ? t('{name} is also available for these dates.')
                    : t('{name} starts at {days} days.').replace(
                        '{days}',
                        String(suggestion.alternative.minDays),
                      )
                  ).replace('{name}', productText(suggestion.alternative.product, 'name'))}
            </span>
          </p>
        ) : (
          <p className="fineprint">
            {t('{name} is selected by default. Dates highlight the matching price band.').replace(
              '{name}',
              defaultName,
            )}
          </p>
        )}
        {products.map((product) => {
          const priceBand = bandFor(product.id, startDate, endDate, products);
          return (
            <label className="package-option" key={product.id}>
              <input
                type="radio"
                name="package"
                value={product.id}
                checked={productId === product.id}
                disabled={!priceBand}
                onChange={() => onProductChange(product.id)}
              />
              <span>
                <strong>{productText(product, 'name')}</strong>
                <small>
                  {priceBand
                    ? `${priceBand.minDays}–${priceBand.maxDays} ${t('day band ·')} ${money(priceBand.amountMinor, product.currency)} ${t('per person')}`
                    : t('Unavailable for these dates')}
                </small>
              </span>
            </label>
          );
        })}
        <p role="status" className="fineprint">
          {days
            ? `${days} ${t(days === 1 ? 'inclusive travel day' : 'inclusive travel days')}`
            : t('Check the entry and exit dates')}
          {band && travellerCount > 0
            ? ` · ${t('Estimated total')} ${money(band.amountMinor * travellerCount, selectedProduct!.currency)}`
            : ''}
          {band && travellerCount > 0 && (
            <FxHint
              minor={band.amountMinor * travellerCount}
              currency={selectedProduct!.currency}
            />
          )}
        </p>
      </fieldset>
      <section className="coverage-detail" aria-label={t('Proposed package coverage details')}>
        <div className="coverage-band">
          <h3>
            {selectedProduct ? productText(selectedProduct, 'name') : t('Package')}{' '}
            {t('· proposed coverage details')}
          </h3>
          {band ? (
            <>
              <span className="coverage-eyeline">
                {productText(selectedProduct, 'description')}
              </span>
              <span className="coverage-eyeline coverage-headline-label">
                {featureText(selectedProduct!, 0).split(': ')[0]}
              </span>
              <strong>{featureText(selectedProduct!, 0).split(': ')[1] ?? ''}</strong>
              <span className="coverage-tag">{t('Proposed · not coverage')}</span>
            </>
          ) : (
            <span className="coverage-eyeline">
              {t('No proposed demonstration package covers the selected dates.')}
            </span>
          )}
        </div>
        {band && (
          <>
            <dl className="coverage-list">
              {selectedProduct!.features.slice(1).map((feature, i) => {
                const [term, ...rest] = featureText(selectedProduct!, i + 1).split(': ');
                return (
                  <div key={feature}>
                    <dt>{term}</dt>
                    <dd>{rest.join(': ') || term}</dd>
                  </div>
                );
              })}
            </dl>
            <p className="coverage-terms">
              <strong>{t('Terms and exclusions:')}</strong>{' '}
              {productText(selectedProduct, 'exclusions')} {t('Proposal version')}{' '}
              {selectedProduct!.termsVersion}
              {t('. Requested dates are not confirmed cover dates.')}
            </p>
          </>
        )}
      </section>
    </div>
  );
}
