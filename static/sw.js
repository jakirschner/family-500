// Minimal service worker — required for PWA installability.
// No caching: this is a real-time multiplayer game and stale assets would break it.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => e.respondWith(fetch(e.request)));
