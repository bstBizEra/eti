// Published exchange rates for screens (ADR-071): GET /api/v1/settings/exchange-rates, loaded
// once per page and shared. LAK is the stored currency; these rates only add indicative USD,
// THB and CNY (RMB) figures beside kip. Until they load, or when none are approved, screens
// show kip only. Signed-out readable.
import { useEffect, useState } from 'react';
import { noRates } from '../shared/money';
import type { PublicExchangeRates } from '../shared/settings';

const none: PublicExchangeRates = {
  base: 'LAK',
  rates: noRates,
  source: null,
  effectiveOn: null,
  cadence: 'daily',
  stale: false,
  version: null,
  approvedAt: null,
};

let loading: Promise<PublicExchangeRates> | null = null;
function load() {
  loading ??= fetch('/api/v1/settings/exchange-rates', { credentials: 'same-origin' })
    .then((r) => (r.ok ? (r.json() as Promise<PublicExchangeRates>) : Promise.reject(r.status)))
    .catch(() => {
      loading = null;
      return none;
    });
  return loading;
}
/** Drop the cached rates (after an admin approves a new version). */
export const reloadExchangeRates = () => {
  loading = null;
};

export function useExchangeRates(): PublicExchangeRates {
  const [rates, setRates] = useState(none);
  useEffect(() => {
    let active = true;
    void load().then((r) => active && setRates(r));
    return () => {
      active = false;
    };
  }, []);
  return rates;
}
