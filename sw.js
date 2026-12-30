/* My Day service worker — keeps the app usable with no signal in the pit.
   Network first (so a new publish shows up straight away), falling back to the last good copy.
   The data feeds fall back to their cached copy and are flagged so the app can say "offline". */
const CACHE = "myday-v6";
const SHELL = ["./", "index.html", "app.css", "js/content.js", "js/app.js", "js/dash.js", "js/timers.js", "js/extras.js", "js/blast.js", "js/field.js",
  "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"];
const FEEDS = /\/(insights|planning|lesson|knowledge)\.json$/;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith("myday-") && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function timeout(ms) { return new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms)); }

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  // The finance app under /finance/ manages itself.
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/finance/")) return;
  const isFeed = FEEDS.test(url.pathname);
  const key = url.origin + url.pathname; // ignore ?t= / ?v= cache-busters when storing
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await Promise.race([fetch(req, { cache: "no-store" }), timeout(isFeed ? 8000 : 4000)]);
      if (res && res.ok) cache.put(key, res.clone());
      return res;
    } catch (err) {
      let hit = await cache.match(key);
      if (!hit && req.mode === "navigate") hit = await cache.match(new URL("index.html", self.registration.scope).href);
      if (!hit) throw err;
      if (!isFeed) return hit;
      const h = new Headers(hit.headers);
      h.set("x-myday-offline", "1");
      return new Response(await hit.blob(), { status: 200, headers: h });
    }
  })());
});
