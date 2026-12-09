/* MEGAN_LEGACY_SW_RETIREMENT */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const legacyCachePrefixes = ["melyqra-jarvis-", "megan-shell-"];
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter((name) => legacyCachePrefixes.some((prefix) => name.startsWith(prefix)))
      .map((name) => caches.delete(name)));

    const clients = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true
    });

    await self.registration.unregister();

    await Promise.allSettled(clients.map((client) => {
      const url = new URL(client.url);
      if (url.origin !== self.location.origin) return Promise.resolve();
      url.searchParams.set("__megan_service_worker_retired", "1");
      return client.navigate(url.toString());
    }));
  })());
});
