/*
 * FR-14: after the first visit the page, its code and the schedule work with no
 * network. Map images are not cached: they are the one thing that may be missing.
 */

const VERSION = 'host-shuttle-v1';
const SHELL = `${VERSION}-shell`;
const DATA = `${VERSION}-data`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(['./', './index.html', './schedule.json', './manifest.webmanifest']))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never cache map tiles: they are large, and a stale tile helps nobody.
  if (url.origin !== self.location.origin) return;

  // The schedule is the one file that changes. Network first, fall back to the
  // last copy so a phone with no signal still shows times with their date.
  if (url.pathname.endsWith('/schedule.json')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(DATA).then((cache) => cache.put(request, copy));
          return response;
        })
        .catch(() => caches.match(request).then((hit) => hit || Response.error())),
    );
    return;
  }

  // Everything else is content-hashed by the build: cache first, and fall back
  // to the saved page for a navigation so the app opens with no signal at all.
  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request)
        .then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(SHELL).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => {
          if (request.mode === 'navigate') {
            return caches.match('./index.html').then((page) => page || Response.error());
          }
          return Response.error();
        });
    }),
  );
});
