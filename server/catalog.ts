import type { PoolClient } from 'pg';
import type { Product } from '../shared/products.js';
import {
  defaultEmergencyNumbersSetting,
  defaultExchangeRates,
  defaultProductsSetting,
  defaultReferenceLists,
  defaultServiceTimes,
  exchangeRatesStale,
  parseSettingBody,
  productFromSetting,
  type ProductSetting,
  type PublicCatalog,
  type PublicEmergencyNumbers,
  type PublicExchangeRates,
  type PublicReferenceLists,
  type PublicServiceTimes,
  type ServiceTimesSetting,
} from '../shared/settings.js';
import { fail } from './auth.js';

// Products, rates, commission and emergency numbers from Admin Settings (ADR-063): the
// approved version of the publisher tenant through settings_public (migration 052), or the
// code defaults until one is approved. The server prices quotes from here, never from client
// input or the shared defaults directly.

export type ProductCatalog = {
  version: number | null;
  /** Every listed product, active or withdrawn (names and terms of existing quotes). */
  all: ProductSetting[];
  /** Active products in the pricing shape (shared/products.ts). */
  active: Product[];
  commissionRateBps: number;
};

async function approvedBody(
  db: PoolClient,
  section:
    'products' | 'emergency_numbers' | 'exchange_rates' | 'service_times' | 'reference_lists',
) {
  return (
    await db.query<{ version: number; body: unknown; approved_at: Date }>(
      'SELECT version,body,approved_at FROM settings_public($1)',
      [section],
    )
  ).rows[0];
}

export async function productCatalog(db: PoolClient): Promise<ProductCatalog> {
  const row = await approvedBody(db, 'products');
  const body = parseSettingBody('products', row ? row.body : defaultProductsSetting);
  return {
    version: row?.version ?? null,
    all: body.products,
    active: body.products.filter((p) => p.status === 'active').map(productFromSetting),
    commissionRateBps: body.commissionRateBps,
  };
}

/** An active product to quote, or 404 PRODUCT_NOT_FOUND. */
export function quotableProduct(catalog: ProductCatalog, id: string): Product {
  const product = catalog.active.find((p) => p.id === id);
  if (!product) fail(404, 'PRODUCT_NOT_FOUND', 'Product is unavailable.');
  return product!;
}

export const publicCatalog = (catalog: ProductCatalog): PublicCatalog => ({
  version: catalog.version,
  products: catalog.active,
  commissionRateBps: catalog.commissionRateBps,
});

export async function publicEmergencyNumbers(db: PoolClient): Promise<PublicEmergencyNumbers> {
  const row = await approvedBody(db, 'emergency_numbers');
  const body = parseSettingBody(
    'emergency_numbers',
    row ? row.body : defaultEmergencyNumbersSetting,
  );
  return { version: row?.version ?? null, numbers: body.numbers };
}

/**
 * Published exchange rates (ADR-071): kip per USD, THB and CNY from the approved version, or
 * no rates until one is approved. Indicative display only; nothing is stored or charged in them.
 */
export async function publishedExchangeRates(db: PoolClient): Promise<PublicExchangeRates> {
  const row = await approvedBody(db, 'exchange_rates');
  // Nothing approved: no rates and no source (the default source only seeds a new draft).
  const body = row
    ? parseSettingBody('exchange_rates', row.body)
    : { ...defaultExchangeRates, source: null };
  return {
    base: 'LAK',
    rates: body.rates,
    source: body.source,
    effectiveOn: body.effectiveOn,
    cadence: body.cadence,
    stale: exchangeRatesStale(body),
    version: row?.version ?? null,
    approvedAt: row ? new Date(row.approved_at).toISOString() : null,
  };
}

export type ServiceTimes = ServiceTimesSetting & {
  version: number | null;
  approvedAt: string | null;
};

/**
 * Service times (ADR-083): the approved version, or the defaults (the values the code used
 * before) until one is approved. `insurerReviewMinutes` falls back to INSURER_SLA_MINUTES
 * until a version is approved, so an environment that set it keeps its value.
 */
export async function serviceTimes(
  db: PoolClient,
  fallback: { insurerReviewMinutes?: number } = {},
): Promise<ServiceTimes> {
  const row = await approvedBody(db, 'service_times');
  const body = row
    ? parseSettingBody('service_times', row.body)
    : {
        ...defaultServiceTimes,
        insurerReviewMinutes:
          fallback.insurerReviewMinutes ?? defaultServiceTimes.insurerReviewMinutes,
      };
  return {
    ...body,
    version: row?.version ?? null,
    approvedAt: row ? new Date(row.approved_at).toISOString() : null,
  };
}

export const publicServiceTimes = (times: ServiceTimes): PublicServiceTimes => times;

/** Banks, first-listed nationalities and claim reasons (ADR-102): approved version or defaults. */
export async function publicReferenceLists(db: PoolClient): Promise<PublicReferenceLists> {
  const row = await approvedBody(db, 'reference_lists');
  return {
    ...(row ? parseSettingBody('reference_lists', row.body) : defaultReferenceLists),
    version: row?.version ?? null,
  };
}
