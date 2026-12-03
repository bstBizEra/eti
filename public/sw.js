// eTravel app-shell service worker (Phase 0, ADR-020).
// Caches only public static files: the HTML shell, hashed build assets, icons and the
// offline page. API responses carry personal data and are never cached or intercepted.
const SHELL = 'etravel-shell-v1';
const ASSETS = 'etravel-assets-v1';
const KEEP = [SHELL, ASSETS];
const PRECACHE = [
  '/',
  '/offline.html',
  '/offline.css',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
];
const MAX_ASSETS = 80;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => !KEEP.includes(key)).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await cache.delete(key);
}

// Every portal path serves the same index.html, so one cached shell answers them all.
async function navigation(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await fetch(request);
    if (response.ok && response.headers.get('content-type')?.includes('text/html'))
      await cache.put('/', response.clone());
    return response;
  } catch {
    return (await cache.match('/')) ?? (await cache.match('/offline.html')) ?? Response.error();
  }
}

// Build assets have content hashes in their names, so a cached copy never goes stale.
async function asset(request) {
  const cache = await caches.open(ASSETS);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    await trim(cache);
  }
  return response;
}

async function shellFile(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request)) ?? Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') event.respondWith(navigation(request));
  else if (url.pathname.startsWith('/assets/')) event.respondWith(asset(request));
  else if (PRECACHE.includes(url.pathname) || url.pathname.startsWith('/icons/'))
    event.respondWith(shellFile(request));
});
