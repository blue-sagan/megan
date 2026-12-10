const CACHE_NAME = "megan-app-shell-v1";
const APP_SHELL = [
  "/app",
  "/command-center/",
  "/styles.css",
  "/app.js",
  "/route.js",
  "/megan-logo.webp",
  "/manifest.webmanifest"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("megan-app-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;
  const isAppShell = url.pathname === "/app" || url.pathname === "/app/" ||
    url.pathname === "/command-center/" || url.pathname.startsWith("/command-center/") ||
    ["/styles.css", "/app.js", "/route.js", "/megan-logo.webp", "/manifest.webmanifest"].includes(url.pathname);
  if (!isAppShell) return;

  event.respondWith(
    fetch(request).then((response) => {
      if (response && response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(request, { ignoreSearch: true });
      if (cached) return cached;
      const appShell = await caches.match("/app");
      if (appShell && (url.pathname === "/app" || url.pathname === "/app/")) return appShell;
      return new Response("Megan is offline. Reconnect to load this workspace.", {
        status: 503,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    })
  );
});
