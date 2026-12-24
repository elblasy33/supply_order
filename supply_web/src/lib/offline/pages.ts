import { kvDelete, kvGet, kvKeys, kvSet } from "./store";

/** Same names as in public/sw.js. */
const PAGES = "pages-v1", STATIC = "static-v1";
const MAX_PAGES = 25;

/**
 * Keeps a screen on the device so it opens with no network: its page, and every script, style and font it uses.
 * Only for screens whose data is worth having offline (the van, an open count), and only for this user.
 */
export async function keepPage(path: string): Promise<boolean> {
  if (process.env.NODE_ENV !== "production" || !("caches" in window) || !("serviceWorker" in navigator)) return false;
  try {
    const res = await fetch(path, { headers: { accept: "text/html" }, cache: "no-store" });
    if (!res.ok || res.redirected) return false;
    const html = await res.clone().text();
    const files = new Set(performance.getEntriesByType("resource").map((e) => new URL(e.name).pathname).filter((p) => p.startsWith("/_next/static/")));
    for (const m of html.matchAll(/\/_next\/static\/[^"'\\\s)]+/g)) files.add(m[0]);
    const assets = await caches.open(STATIC);
    await Promise.all([...files].map(async (f) => { if (!(await assets.match(f))) await assets.add(f); }));
    const pages = await caches.open(PAGES);
    await pages.delete(path); // put again at the end: the oldest is the first
    await pages.put(path, res);
    const kept = await pages.keys();
    for (const old of kept.filter((r) => new URL(r.url).pathname !== "/van").slice(0, Math.max(0, kept.length - MAX_PAGES))) await pages.delete(old);
    return true;
  } catch { return false; }
}
export async function dropPage(path: string) { if ("caches" in window) await (await caches.open(PAGES)).delete(path).catch(() => false); }

/** The worker that serves kept pages is in charge (an older one waits until the app is closed and opened). */
export async function offlineReady(path: string): Promise<boolean> {
  const worker = navigator.serviceWorker?.controller;
  if (!worker || !(await caches.match(path))) return false;
  return new Promise((ok) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => ok(false), 1500);
    port1.onmessage = (e) => { clearTimeout(timer); ok(e.data === "pages"); };
    worker.postMessage("FEATURES", [port2]);
  });
}

/** Signed out, or another person signed in: nothing of the last user stays readable. What was not sent yet stays in the outbox. */
export async function forgetDevice() {
  if ("caches" in window) await caches.delete(PAGES);
  for (const key of await kvKeys()) if (key !== "owner") await kvDelete(key);
}
export async function claimDevice(user: number) {
  const owner = await kvGet<number>("owner");
  if (owner !== undefined && owner !== user) await forgetDevice();
  if (owner !== user) await kvSet("owner", user);
}
