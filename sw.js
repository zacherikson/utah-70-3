// App-shell cache, network-first with a 2.5 s fallback to cache: fresh deploys
// show on the next launch, and it still opens offline. Supabase API calls are never cached here
// (the app keeps the last loaded plan in localStorage).
const CACHE = 'shell-v12';
const SHELL = [
  './', './index.html', './app.js', './api.js', './icons.js', './tabbar.js', './sky.js', './score.js', './config.js', './styles.css',
  './timp.webp', './timp-dawn.webp', './timp-midday.webp', './timp-night.webp', './fonts/figtree-500.woff2', './fonts/figtree-600.woff2', './fonts/figtree-700.woff2',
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
    if (cached && url.pathname.endsWith('.webp')) return cached; // photos: straight from the phone (bump CACHE to change one)
    const network = fetch(key, { cache: 'no-cache' })
      .then((r) => { if (r.ok) cache.put(key, r.clone()); return r; });
    e.waitUntil(network.catch(() => {}));
    const fallback = () => cached ?? Response.error();
    // Network first (fresh deploys), cache if offline or slower than 2.5 s.
    return Promise.race([
      network.catch(fallback),
      new Promise((res) => setTimeout(() => res(cached ?? network.catch(fallback)), 2500)),
    ]);
  })());
});
