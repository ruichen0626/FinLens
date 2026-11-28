// Retire the old combined client's root-scope worker. Mobile owns /mobile/sw.js.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    self.registration.unregister(),
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('finlens-icons-')).map(key => caches.delete(key))))
  ]));
});
