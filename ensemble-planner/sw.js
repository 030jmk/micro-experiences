const CACHE = 'ensemble-planner-v3'

const SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './favicon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './js/app.js',
  './js/store.js',
  './js/db.js',
  './js/io.js',
  './js/editor.js',
  './js/media.js',
  './js/narration.js',
  './js/print.js',
  './js/ui.js',
  './vendor/jszip.min.js',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

// Serve from cache immediately (venues often have unreliable Wi-Fi) and refresh in the background.
self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(request, { ignoreSearch: true })
      const network = fetch(request)
        .then((response) => {
          if (response.ok) cache.put(request, response.clone())
          return response
        })
        .catch(() => null)

      if (cached) {
        event.waitUntil(network)
        return cached
      }
      const response = await network
      if (response) return response
      if (request.mode === 'navigate') return cache.match('./index.html')
      return Response.error()
    }),
  )
})
