/* Orrery service worker — makes the installed app work offline.
   Strategy: stale-while-revalidate. Serve from cache instantly (offline-first),
   and refresh the cache from the network in the background so a new deploy is
   picked up on the next launch. Bump CACHE when the shell changes materially. */
const CACHE = "orrery-v3";
const SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./manifest.json",
  "./js/data.js",
  "./js/kepler.js",
  "./js/physics.js",
  "./js/radio.js",
  "./js/render.js",
  "./js/title.js",
  "./js/ui.js",
  "./js/main.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(e.request).then((cached) => {
        const network = fetch(e.request)
          .then((res) => { if (res && res.status === 200 && res.type === "basic") cache.put(e.request, res.clone()); return res; })
          .catch(() => cached);
        return cached || network;
      })
    )
  );
});
