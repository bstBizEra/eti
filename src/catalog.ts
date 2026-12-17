// Products, rate bands and emergency numbers for screens (ADR-063): GET /api/v1/products and
// /api/v1/settings/emergency-numbers, loaded once per page and shared. Until they answer, or
// when they fail, the code defaults stand in, so a screen never waits. The server prices every
// quote again from the approved version; these copies are for display only.
import { shared } from './sharedFetch';
import { products as defaultProducts, type Catalog, type Product } from '../shared/products';
import {
  emergencyNumbers as defaultNumbers,
  type EmergencyNumber,
} from '../shared/emergencyNumbers';
import type { PublicCatalog, PublicEmergencyNumbers, PublicServiceTimes } from '../shared/settings';
import { defaultTripDays } from '../shared/tripDates';
import { getLang, t } from './i18n';

/** Active products with their rate bands; the proposed workbook defaults until loaded. */
export const useCatalog: () => Catalog = shared<Catalog>(
  '/products',
  (b) => (b as PublicCatalog).products,
  defaultProducts,
);

/** Emergency numbers for the wallet and SOS list; the code defaults until loaded. */
export const useEmergencyNumbers: () => readonly EmergencyNumber[] = shared<
  readonly EmergencyNumber[]
>(
  '/settings/emergency-numbers',
  (b) => (b as PublicEmergencyNumbers).numbers,
  defaultNumbers,
  'etravel.emergencyNumbers',
);

/** Days a new trip covers until changed (M7): Settings service times, else the default. */
export const useDefaultTripDays: () => number = shared<number>(
  '/settings/service-times',
  (b) => {
    const days = (b as Partial<PublicServiceTimes>).defaultTripDays;
    return typeof days === 'number' && days >= 1 ? days : defaultTripDays;
  },
  defaultTripDays,
);

/** A product's text in the page language: Settings' Lao wording, else the translation. */
export const productText = (
  product: Product | undefined,
  field: 'name' | 'description' | 'exclusions',
) => {
  if (!product) return '';
  const lo = product.lo?.[field];
  return getLang() === 'lo' && lo ? lo : t(product[field]);
};
export const featureText = (product: Product, index: number) => {
  const lo = product.lo?.features[index];
  return getLang() === 'lo' && lo ? lo : t(product.features[index]);
};
