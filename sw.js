/* Lift Log service worker: caches every file so the app runs fully offline.
   Strategy: serve from cache straight away, then refresh the cache in the
   background when online. If a file has changed, the open app is told so it can
   offer a one-tap reload; otherwise the update appears on the next launch. */
const CACHE = 'liftlog-v3';
const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'manifest.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const TEXT_FILE = /(\/|\.html|\.css|\.js|\.json)$/;

async function announceUpdate() {
  const clients = await self.clients.matchAll({ type: 'window' });
  clients.forEach((client) => client.postMessage({ type: 'liftlog-update' }));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    let cached = await cache.match(req, { ignoreSearch: true });
    if (!cached && req.mode === 'navigate') cached = await cache.match('./');
    // Keep a copy to compare against, because the original is handed to the page.
    const before = cached && TEXT_FILE.test(url.pathname) ? cached.clone() : null;

    const fresh = fetch(req, { cache: 'no-cache' })
      .then(async (res) => {
        if (res && res.ok && res.type === 'basic') {
          let changed = false;
          if (before) {
            try {
              const [oldText, newText] = await Promise.all([before.text(), res.clone().text()]);
              changed = oldText !== newText;
            } catch (e) { /* treat as unchanged */ }
          }
          await cache.put(req, res.clone());
          if (changed) await announceUpdate();
        }
        return res;
      })
      .catch(() => undefined);

    if (cached) {
      event.waitUntil(fresh);
      return cached;
    }
    const res = await fresh;
    return res || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  })());
});
