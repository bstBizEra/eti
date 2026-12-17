// One signed-out GET per page, shared by every screen that needs it (ADR-063). Until it
// answers, or when it fails, the defaults stand in, so a screen never waits. Kept apart from
// catalog.ts so a small list (nationalities shown first, ADR-102) does not pull the product
// catalog into the first page load.
import { useEffect, useState } from 'react';

/** Resolves once the page has finished loading, so a request never competes with it. */
const pageLoaded = () =>
  new Promise<void>((resolve) => {
    if (typeof document === 'undefined' || document.readyState === 'complete') resolve();
    else window.addEventListener('load', () => resolve(), { once: true });
  });

/**
 * `keep` stores the last answer on the device so it still shows offline (wallet, SOS).
 * `afterLoad` waits for the page load first: for a list that is useful but never urgent, such
 * as the nationalities shown first, on screens that are part of the first page load.
 */
export function shared<T>(
  path: string,
  pick: (body: unknown) => T,
  defaults: T,
  keep?: string,
  afterLoad = false,
) {
  let loading: Promise<T> | null = null;
  const stored = (): T => {
    try {
      const raw = keep ? localStorage.getItem(keep) : null;
      return raw ? (JSON.parse(raw) as T) : defaults;
    } catch {
      return defaults;
    }
  };
  const fallback = stored();
  const load = () =>
    (loading ??= (afterLoad ? pageLoaded() : Promise.resolve())
      .then(() => fetch('/api/v1' + path, { credentials: 'same-origin' }))
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((body) => {
        const value = pick(body);
        try {
          if (keep) localStorage.setItem(keep, JSON.stringify(value));
        } catch {
          // Storage full or blocked: the defaults still show offline.
        }
        return value;
      })
      .catch(() => {
        loading = null;
        return stored();
      }));
  return function useShared(): T {
    const [value, setValue] = useState(fallback);
    useEffect(() => {
      let active = true;
      void load().then((v) => active && setValue(v));
      return () => {
        active = false;
      };
    }, []);
    return value;
  };
}
