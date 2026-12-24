/*
 * Service worker of the app. Deliberately small and safe:
 *  - the build files (/_next/static, hashed, immutable), the barcode decoder (/wasm) and the icons are cached,
 *    so the app opens fast and the scanner starts without downloading the decoder again;
 *  - pages always come from the network. Only the screens made for working offline (the salesman's van, an open count)
 *    are kept, by the screen itself (src/lib/offline/pages.ts), and shown when the network does not answer; they are
 *    deleted at sign-out;
 *  - for any other page without a network, a clear offline page is shown instead of the browser's error.
 * A new version waits until the app is closed and reopened: it never reloads a screen in the middle of counting.
 */
const STATIC = "static-v1";
const PAGES = "pages-v1";
const OFFLINE_URL = "/offline.html";
const PRECACHE = [OFFLINE_URL, "/wasm/zxing_reader.wasm", "/icons/icon-192.png", "/icons/icon-512.png"];
const KEPT = /^\/(van|warehouse\/\d+)$/;
const PATIENCE = 6000; // a network that is "there" but answers nothing

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(STATIC).then((c) => c.addAll(PRECACHE)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== STATIC && k !== PAGES).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

const cacheable = (url) => url.origin === self.location.origin && (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/wasm/") || url.pathname.startsWith("/icons/"));

async function page(req, path) {
  const kept = KEPT.test(path) ? await caches.open(PAGES).then((c) => c.match(path)) : undefined;
  const live = fetch(req);
  try {
    if (!kept) return await live;
    const res = await Promise.race([live, new Promise((_, no) => setTimeout(() => no(new Error("slow")), PATIENCE))]);
    return res.status >= 500 ? kept : res;
  } catch {
    live.catch(() => {});
    return kept ?? caches.match(OFFLINE_URL);
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return; // server actions and every write go straight to the network
  const url = new URL(req.url);

  if (cacheable(url)) {
    event.respondWith(
      caches.open(STATIC).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  if (req.mode === "navigate" && url.origin === self.location.origin) event.respondWith(page(req, url.pathname));
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
  if (event.data === "FEATURES") event.ports[0]?.postMessage("pages");
});
