/* Gully Cricket service worker.
 *
 * Keeps the site and the last data seen on this device so a page still opens —
 * showing what was last loaded — when the connection drops.
 *
 *   pages (navigation)  network first, fall back to the saved app shell
 *   /assets/*           cache first (file names change on every release)
 *   /api/* GET          network first, fall back to the last saved answer,
 *                       which is marked with an `x-gc-saved-at` header
 *   auth, exports, scorer lists and every non-GET request are never cached.
 */

const VERSION = "gc-v1";
const SHELL = `${VERSION}-shell`;
const STATIC = `${VERSION}-static`;
const DATA = "gc-data"; // survives releases so saved pages are still there after an update
const MAX_DATA_ENTRIES = 300;

const NEVER_CACHE = [/^\/api\/auth\//, /\/export\/$/, /\/scorers\/$/];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      const res = await fetch("/", { cache: "no-store" });
      if (res.ok) {
        const html = await res.clone().text();
        await shell.put("/index.html", res);
        const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
        const statics = await caches.open(STATIC);
        await Promise.all(assets.map((url) => statics.add(url).catch(() => {})));
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL, STATIC, DATA]);
      for (const name of await caches.keys()) if (!keep.has(name)) await caches.delete(name);
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "clear-saved-data") event.waitUntil(caches.delete(DATA));
});

const gatewayDown = (res) => [502, 503, 504].includes(res.status);

async function saveData(request, response) {
  const cache = await caches.open(DATA);
  const headers = new Headers(response.headers);
  headers.set("x-gc-saved-at", String(Date.now()));
  const body = await response.blob();
  await cache.put(request, new Response(body, { status: response.status, statusText: response.statusText, headers }));
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_DATA_ENTRIES))) await cache.delete(old);
}

async function apiNetworkFirst(request) {
  try {
    const res = await fetch(request);
    if (gatewayDown(res)) throw new Error("gateway");
    if (res.ok) saveData(request, res.clone()).catch(() => {});
    return res;
  } catch {
    const saved = await caches.match(request, { cacheName: DATA, ignoreVary: true });
    return saved || Response.error();
  }
}

async function pageNetworkFirst(request) {
  try {
    const res = await fetch(request);
    if (gatewayDown(res)) throw new Error("gateway");
    if (res.ok) {
      const copy = res.clone();
      caches.open(SHELL).then((c) => c.put("/index.html", copy)).catch(() => {});
    }
    return res;
  } catch {
    return (await caches.match("/index.html", { cacheName: SHELL })) || Response.error();
  }
}

async function cacheFirst(request) {
  const hit = await caches.match(request, { cacheName: STATIC });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok || res.type === "opaque") {
    const copy = res.clone();
    caches.open(STATIC).then((c) => c.put(request, copy)).catch(() => {});
  }
  return res;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith("/api/")) {
      if (NEVER_CACHE.some((re) => re.test(url.pathname))) return;
      event.respondWith(apiNetworkFirst(request));
    } else if (request.mode === "navigate") {
      event.respondWith(pageNetworkFirst(request));
    } else if (url.pathname.startsWith("/assets/")) {
      event.respondWith(cacheFirst(request));
    }
    return;
  }
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(cacheFirst(request));
  }
});
