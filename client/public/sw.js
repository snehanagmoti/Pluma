/* Pluma service worker: installable app and offline reading.
 *
 * - Built assets (/assets/*, content-hashed) are cache-first: they never change.
 * - Page navigations are network-first and fall back to the cached app shell,
 *   so the app opens offline.
 * - Book outlines and chapter text a reader has opened are network-first and
 *   fall back to the last copy, so books already read keep working offline.
 * - Everything else (auth, writes, feeds) always goes to the network.
 * The reading cache is per browser and is wiped on sign-out.
 */
const VERSION = "v1";
const SHELL_CACHE = `pluma-shell-${VERSION}`;
const ASSET_CACHE = `pluma-assets-${VERSION}`;
const READING_CACHE = `pluma-reading-${VERSION}`;
const MAX_READING_ENTRIES = 300;

const READABLE = [
  /^\/api\/books\/[a-f\d]{24}$/i,
  /^\/api\/books\/[a-f\d]{24}\/chapters\/[a-f\d]{24}$/i,
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(cache => cache.addAll(["/", "/manifest.json", "/logo192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  const keep = new Set([SHELL_CACHE, ASSET_CACHE, READING_CACHE]);
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith("pluma-") && !keep.has(key)).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", event => {
  if (event.data?.type === "clear-reading-cache") event.waitUntil(caches.delete(READING_CACHE));
});

const trim = async cache => {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_READING_ENTRIES)).map(key => cache.delete(key)));
};

const networkFirst = async (request, cacheName, fallbackUrl) => {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(fallbackUrl || request, response.clone());
      if (cacheName === READING_CACHE) trim(cache);
    }
    return response;
  } catch (err) {
    const cached = await cache.match(fallbackUrl || request);
    if (cached) return cached;
    throw err;
  }
};

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(caches.open(ASSET_CACHE).then(async cache => {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) cache.put(request, response.clone());
      return response;
    }));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, SHELL_CACHE, "/"));
    return;
  }

  if (READABLE.some(pattern => pattern.test(url.pathname)) && !url.search) {
    event.respondWith(networkFirst(request, READING_CACHE));
  }
});
