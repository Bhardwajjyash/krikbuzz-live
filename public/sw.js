const version = 'krikbuzz-v1'
const shell = [
  '/',
  '/style.css',
  '/client.js',
  '/view.js',
  '/stadium.webp',
  '/inter.woff2',
  '/icons.svg',
  '/mark.svg',
  '/in.svg',
  '/au.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/manifest.webmanifest',
]
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(version)
      .then((cache) => cache.addAll(shell))
      .then(() => self.skipWaiting()),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith('krikbuzz-') && k !== version).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== location.origin || !shell.includes(url.pathname) || event.request.method !== 'GET')
    return
  event.respondWith(
    fetch(event.request)
      .then(async (response) => {
        if (response.ok) {
          const cache = await caches.open(version)
          await cache.put(url.pathname, response.clone())
        }
        return response
      })
      .catch(() => caches.match(url.pathname)),
  )
})
self.addEventListener('push', (event) => {
  const data = event.data.json()
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.png',
      tag: 'wicket-' + data.seq,
    }),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window' })
      .then((windows) => windows[0]?.focus() || self.clients.openWindow('/')),
  )
})
