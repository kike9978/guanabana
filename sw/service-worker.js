// Built by the `serviceWorker` plugin in vite.config.ts, which fills in the build id and the asset list.
const BUILD = '__BUILD__'
const PRECACHE = __PRECACHE__
const CACHE = `guanabana-${BUILD}`
const SHELL = '/index.html'

self.addEventListener('install', (event) => {
  // Fetch past the HTTP cache so the precache holds exactly this build. No skipWaiting: the page asks first.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' })))))
})

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') void self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  // Only builds that are no longer running are dropped, so old caches can't pile up.
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('guanabana-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    // Network first for the page, so a deploy shows up; the precached shell when offline or on a server error.
    event.respondWith(
      fetch(request)
        .then((response) => (response.ok ? response : caches.match(SHELL, { cacheName: CACHE }).then((hit) => hit ?? response)))
        .catch(() => caches.match(SHELL, { cacheName: CACHE }).then((hit) => hit ?? Response.error())),
    )
    return
  }

  // Hashed assets never change: serve this build's copy, and fall back to the network for anything else.
  event.respondWith(caches.match(request, { cacheName: CACHE }).then((hit) => hit ?? fetch(request)))
})
