/* Offline support: the app's own files are fetched from the network first (so updates show up
   right away) and fall back to the cached copy when there is no connection. */
const CACHE = 'pomodoro-v2';
const FILES = [
  './', 'index.html', 'styles.css', 'app.js', 'spotify.js', 'icon.svg', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET') return;
  // The Inter font: from the cache once it was loaded, so the app looks the same offline.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(caches.open(CACHE).then(async cache => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== location.origin) return; // Spotify: always straight to the network
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      // `no-cache`: always ask the server whether a file changed, so the browser's own cache
      // can never mix a new page with an old script (that left the app dead after an update).
      const res = await Promise.race([
        fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
      ]);
      if (res.ok) cache.put(req.mode === 'navigate' ? './' : req, res.clone());
      return res;
    } catch {
      const hit = await cache.match(req, { ignoreSearch: true })
        || (req.mode === 'navigate' && await cache.match('./'));
      return hit || Response.error();
    }
  })());
});
