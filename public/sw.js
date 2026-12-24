/*
 * ClefNotes service worker.
 *
 * The point is a singer in a church hall with no signal. The first visit brings down everything the
 * app is made of, the reader included, so a new score can be opened with no connection at all.
 */

// Both filled in by the build.
const VERSION = 'dev';
const FILES = [];
// Some servers mark every file as varying with who asks, which would hide a module from its importer.
const LOOSE = { ignoreVary: true };
const CACHE = `clefnotes-${VERSION}`;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // One file that will not come down must not stop the rest.
      Promise.all(['./', ...FILES].map((f) => cache.add(f).catch(() => undefined))),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  // The page itself: from the network, so a new version is noticed, or from here when there is none.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE).then((c) => c.put('./', copy)));
          }
          return response;
        })
        .catch(() => caches.match('./', LOOSE).then((r) => r ?? Response.error())),
    );
    return;
  }

  // Everything else is named after its contents, so what is here is right.
  event.respondWith(
    caches.match(request, LOOSE).then(
      (hit) =>
        hit ??
        fetch(request).then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)));
          }
          return response;
        }),
    ),
  );
});
