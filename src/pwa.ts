// Registers the app-shell service worker (public/sw.js) in production builds only, so
// local development and browser tests always load fresh files from Vite.
export function registerServiceWorker(
  enabled = import.meta.env.PROD,
  nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator,
) {
  if (!enabled || !nav || !('serviceWorker' in nav)) return false;
  addEventListener('load', () => {
    nav.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Without a worker the app still works online; installation and offline start do not.
    });
    // Offline wallet (ADR-028): assets fetched before the worker took control are not in its
    // cache yet; tell it which ones this page uses. Repeated when control changes.
    const report = () => nav.serviceWorker.controller?.postMessage(assetMessage());
    void nav.serviceWorker.ready.then(report);
    nav.serviceWorker.addEventListener('controllerchange', report);
  });
  return true;
}

/** The page's loaded build assets (same-origin /assets/ only) as a CACHE_ASSETS message. */
export function assetMessage(
  entries: { name: string }[] = typeof performance === 'undefined'
    ? []
    : performance.getEntriesByType('resource'),
  origin = typeof location === 'undefined' ? '' : location.origin,
) {
  const urls = new Set<string>();
  for (const { name } of entries) {
    try {
      const url = new URL(name, origin);
      if (url.origin === origin && url.pathname.startsWith('/assets/')) urls.add(url.pathname);
    } catch {
      // Not a URL: skip it.
    }
  }
  return { type: 'CACHE_ASSETS' as const, urls: [...urls] };
}
