const APP = 'cat-and';
const CACHE = `${APP}:6b5794a1a8f8`;
const PRECACHE = ["./","./app.js","./db.js","./fx.js","./icons/apple-touch-icon.png","./icons/icon-192.png","./icons/icon-512-maskable.png","./icons/icon-512.png","./index.html","./pwa-update.js","./rules.js","./style.css","./vendor/atkinson-400.woff2","./vendor/atkinson-700.woff2","./vendor/framework7-bundle.min.css","./vendor/framework7-bundle.min.js","./vendor/kreon.woff2"];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' })))
    )
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(`${APP}:`) && key !== CACHE)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    const isPage = request.mode === 'navigate';
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request, { ignoreSearch: isPage });
    if (cached) return cached;
    try {
      const response = await fetch(request);
      // Other apps on this address clear all caches when they update. Put our files back as they are used.
      if (response.ok && response.type === 'basic') event.waitUntil(cache.put(request, response.clone()));
      return response;
    } catch {
      const fallback = isPage && await cache.match('./index.html');
      return fallback || Response.error();
    }
  })());
});
