import type { PoolClient } from 'pg';
import type { Product } from '../shared/products.js';
import {
  defaultEmergencyNumbersSetting,
  defaultProductsSetting,
  parseSettingBody,
  productFromSetting,
  type ProductSetting,
  type PublicCatalog,
  type PublicEmergencyNumbers,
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

async function approvedBody(db: PoolClient, section: 'products' | 'emergency_numbers') {
  return (
    await db.query<{ version: number; body: unknown }>(
      'SELECT version,body FROM settings_public($1)',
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
