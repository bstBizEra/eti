import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Runs public/sw.js against an in-memory Cache Storage and a controllable network.
function worker(online: { value: boolean }) {
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: Request | string) => new URL(typeof r === 'string' ? r : r.url, origin).pathname;
  const origin = 'https://etravel.test';
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return {
        addAll: async (paths: string[]) => {
          for (const p of paths) store.set(p, new Response('precached ' + p));
        },
        put: async (r: Request | string, res: Response) => void store.set(key(r), res),
        match: async (r: Request | string) => store.get(key(r))?.clone(),
        keys: async () => [...store.keys()],
        delete: async (r: string) => store.delete(r),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const fetched: string[] = [];
  const listeners: Record<string, (event: unknown) => void> = {};
  const self = {
    location: new URL(origin),
    addEventListener: (type: string, fn: (event: unknown) => void) => (listeners[type] = fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    self,
    caches,
    URL,
    Response,
    Promise,
    fetch: async (r: Request) => {
      fetched.push(key(r));
      if (!online.value) throw new TypeError('offline');
      const html = r.mode === 'navigate';
      return new Response(html ? '<html>fresh shell</html>' : 'asset ' + key(r), {
        headers: { 'content-type': html ? 'text/html' : 'text/javascript' },
      });
    },
  });
  const lifecycle = async (type: string) => {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  };
  const request = async (path: string, init: { mode?: string; method?: string } = {}) => {
    let response: Promise<Response> | undefined;
    const req = { url: origin + path, method: init.method ?? 'GET', mode: init.mode ?? 'cors' };
    listeners.fetch({ request: req, respondWith: (r: Promise<Response>) => (response = r) });
    return response ? await (await response).text() : undefined;
  };
  const message = async (data: unknown) => {
    let done: Promise<unknown> = Promise.resolve();
    listeners.message({ data, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  };
  return { stores, fetched, lifecycle, request, message };
}

test('service worker never touches API calls or other origins', async () => {
  const sw = worker({ value: true });
  await sw.lifecycle('install');
  assert.equal(await sw.request('/api/v1/me'), undefined);
  assert.equal(await sw.request('/api/v1/cases', { method: 'POST' }), undefined);
  assert.equal(await sw.request('/assets/x.js', { method: 'POST' }), undefined);
  for (const store of sw.stores.values())
    assert.ok(![...store.keys()].some((k) => k.startsWith('/api/')));
});

test('portal navigations fall back to the cached shell, then the offline page', async () => {
  const online = { value: true };
  const sw = worker(online);
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  assert.equal(await sw.request('/agency', { mode: 'navigate' }), '<html>fresh shell</html>');
  online.value = false;
  assert.equal(await sw.request('/gov', { mode: 'navigate' }), '<html>fresh shell</html>');
  sw.stores.get('etravel-shell-v1')!.delete('/');
  assert.equal(await sw.request('/app', { mode: 'navigate' }), 'precached /offline.html');
});

test('hashed assets are cache-first and old caches are removed on activate', async () => {
  const online = { value: true };
  const sw = worker(online);
  await sw.lifecycle('install');
  sw.stores.set('etravel-shell-v0', new Map());
  await sw.lifecycle('activate');
  assert.ok(!sw.stores.has('etravel-shell-v0'));
  assert.equal(await sw.request('/assets/index-abc.js'), 'asset /assets/index-abc.js');
  online.value = false;
  const before = sw.fetched.length;
  assert.equal(await sw.request('/assets/index-abc.js'), 'asset /assets/index-abc.js');
  assert.equal(sw.fetched.length, before, 'served from cache without the network');
});

test('the manifest is installable and the worker registers only in production', async () => {
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  const sizes = manifest.icons.map((i: { sizes: string; purpose: string }) => i.sizes + i.purpose);
  for (const need of ['192x192any', '512x512any', '512x512maskable'])
    assert.ok(sizes.includes(need));
  const { registerServiceWorker } = await import('../src/pwa.js');
  const nav = { serviceWorker: { register: async () => ({}) } } as unknown as Navigator;
  assert.equal(registerServiceWorker(false, nav), false);
  assert.equal(registerServiceWorker(true, {} as Navigator), false);
});

test('offline wallet: the page can ask the worker to cache only its own build assets', async () => {
  const online = { value: true };
  const sw = worker(online);
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  await sw.message({
    type: 'CACHE_ASSETS',
    urls: [
      '/assets/TravellerApp-abc.js',
      'https://etravel.test/assets/Wallet-def.js',
      '/api/v1/wallet',
      'https://elsewhere.test/assets/evil.js',
      '/index.html',
      42,
    ],
  });
  await sw.message({ type: 'OTHER', urls: ['/assets/ignored.js'] });
  const assets = [...(sw.stores.get('etravel-assets-v1')?.keys() ?? [])].sort();
  assert.deepEqual(assets, ['/assets/TravellerApp-abc.js', '/assets/Wallet-def.js']);
  online.value = false;
  assert.equal(await sw.request('/assets/Wallet-def.js'), 'asset /assets/Wallet-def.js');
  for (const store of sw.stores.values())
    assert.ok(![...store.keys()].some((k) => k.startsWith('/api/')));
});

test('the page reports only same-origin build assets to the worker', async () => {
  const { assetMessage } = await import('../src/pwa.js');
  const message = assetMessage(
    [
      { name: 'https://etravel.test/assets/index-1.js' },
      { name: 'https://etravel.test/assets/index-1.js' },
      { name: 'https://etravel.test/api/v1/me' },
      { name: 'https://cdn.test/assets/x.js' },
      { name: 'https://etravel.test/assets/Wallet-2.css' },
    ],
    'https://etravel.test',
  );
  assert.deepEqual(message, {
    type: 'CACHE_ASSETS',
    urls: ['/assets/index-1.js', '/assets/Wallet-2.css'],
  });
});
