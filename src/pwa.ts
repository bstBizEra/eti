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
  });
  return true;
}
