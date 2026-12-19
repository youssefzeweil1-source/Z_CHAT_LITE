const CACHE_NAME = 'z-chat-plus-shell-v3-neon-green';
const APP_SHELL = [
  './Test.html',
  './media-player.css',
  './media-player.js',
  './z-chat-plus-neon-v3.png',
  './icons/zchat-neon-192-v3.png',
  './icons/zchat-neon-512-v3.png',
  './icons/zchat-neon-192-maskable-v3.png',
  './icons/zchat-neon-512-maskable-v3.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request).then(cached => cached || caches.match('./Test.html')))
  );
});
