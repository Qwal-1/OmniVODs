// Minimal service worker to enable Android Chrome PWA (WebAPK) installation
// without caching or intercepting API calls or HLS video streams.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
