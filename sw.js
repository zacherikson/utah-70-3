// App-shell cache, stale-while-revalidate: opens instantly/offline, picks up
// new deploys on the next launch. Supabase API calls are never cached here
// (the app keeps the last loaded plan in localStorage).
const CACHE = 'shell-v1';
const SHELL = [
  './', './index.html', './app.js', './api.js', './config.js', './styles.css',
  './manifest.webmanifest', './icons/apple-touch-icon.png', './icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './index.html' : e.request;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(key, { ignoreSearch: true });
    const network = fetch(key, { cache: 'no-cache' })
      .then((r) => { if (r.ok) cache.put(key, r.clone()); return r; })
      .catch(() => cached);
    if (cached) { e.waitUntil(network); return cached; }
    return network;
  })());
});
