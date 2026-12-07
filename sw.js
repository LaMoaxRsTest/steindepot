// Service Worker: speichert die App auf dem Handy, damit sie auch ohne Internet startet.
// Bei jeder neuen Version die Nummer erhöhen, dann holt sich das Handy die neuen Dateien.
const CACHE = "steindepot-v3";
const FILES = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest", "catalog.json", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Erst aus dem Netz holen (immer aktuell), bei fehlendem Netz aus dem Speicher.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
