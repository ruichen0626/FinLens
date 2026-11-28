// Mobile-only scope. Documents, analysis text and authenticated APIs are never cached.
const CACHE = 'finlens-mobile-icons-v1';
const iconURL = new URL('../icons/icon.svg', self.location.href).href;
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.add(iconURL)));
  self.skipWaiting();
});
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.href === iconURL) {
    event.respondWith(caches.open(CACHE).then(cache => cache.match(event.request)).then(cached => cached || fetch(event.request)));
  }
});
