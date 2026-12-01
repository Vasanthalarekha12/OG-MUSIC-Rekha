/*
 * OG MUSIC service worker: makes the site installable as an app ("Install app").
 * It deliberately caches nothing, so every new deploy shows up immediately and live
 * listening-room data is never served stale. Requests go straight to the network.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {
  // Network only (no respondWith): the browser handles every request normally.
});
