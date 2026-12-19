// HomeIQ service worker: caches the app shell only, so the app opens (and
// shows the offline notice) without a connection. Data from /api is never
// cached: bills and readings are always fetched live.
const SHELL_CACHE = "homeiq-shell-v2";
const ASSET_CACHE = "homeiq-assets-v2";
const MAX_ASSETS = 80;
const SHELL = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  const keep = new Set([SHELL_CACHE, ASSET_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  // Pages: always the network first (fresh app after each deploy, and the
  // Cloudflare Access login redirect passes through untouched); the cached
  // shell only when offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && res.type === "basic") {
            const copy = res.clone();
            void caches.open(SHELL_CACHE).then((c) => c.put("/", copy));
          }
          return res;
        })
        .catch(() => caches.match("/").then((r) => r ?? Response.error())),
    );
    return;
  }

  // Built files have a content hash in their name and never change: cache first.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ??
          fetch(req).then((res) => {
            if (res.ok && res.type === "basic") {
              const copy = res.clone();
              void caches.open(ASSET_CACHE).then(async (c) => {
                await c.put(req, copy);
                const keys = await c.keys();
                // Old builds' files pile up after deploys; drop the oldest.
                for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await c.delete(k);
              });
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Icons and the manifest: network, falling back to the cached copy.
  event.respondWith(fetch(req).catch(() => caches.match(req).then((r) => r ?? Response.error())));
});
