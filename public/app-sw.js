const CACHE_NAME = "megan-app-shell-v4";
const APP_SHELL = [
  "/app",
  "/command-center/",
  "/styles.css",
  "/app.js",
  "/route.js",
  "/store-capabilities.js",
  "/megan-logo.webp",
  "/megan-icon-192.png",
  "/megan-icon-512.png",
  "/manifest.webmanifest",
  "/widgets/megan-quick-actions.json",
  "/widgets/megan-quick-actions-data.json",
  "/widgets/megan-quick-actions.png"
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
      .then(async () => { await self.clients.claim(); await refreshMeganWidgetByTag(); })
  );
});

self.addEventListener("sync", (event) => {
  if (event.tag !== "megan-offline-messages") return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) client.postMessage({ type: "MEGAN_BACKGROUND_SYNC" });
    })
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
    ["/styles.css", "/app.js", "/route.js", "/store-capabilities.js", "/megan-logo.webp", "/megan-icon-192.png", "/megan-icon-512.png", "/manifest.webmanifest"].includes(url.pathname);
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

async function refreshMeganWidget(widget) {
  const widgetsApi = self.widgets;
  if (!widgetsApi || typeof widgetsApi.updateByTag !== "function") return;
  const definition = widget?.definition;
  const templateUrl = definition?.msAcTemplate || "/widgets/megan-quick-actions.json";
  const dataUrl = definition?.data || "/widgets/megan-quick-actions-data.json";
  const [templateResponse, dataResponse] = await Promise.all([fetch(templateUrl, { cache: "no-store" }), fetch(dataUrl, { cache: "no-store" })]);
  if (!templateResponse.ok || !dataResponse.ok) throw new Error("Megan widget assets could not be loaded.");
  await widgetsApi.updateByTag(definition?.tag || "megan-quick-actions", { template: await templateResponse.text(), data: await dataResponse.text() });
}

async function refreshMeganWidgetByTag() {
  if (!self.widgets || typeof self.widgets.getByTag !== "function") return;
  const widget = await self.widgets.getByTag("megan-quick-actions");
  if (widget) await refreshMeganWidget(widget);
}

async function installMeganWidget(widget) {
  await refreshMeganWidget(widget);
  const tag = widget?.definition?.tag;
  const minInterval = Number(widget?.definition?.update);
  if (tag && minInterval > 0 && self.registration.periodicSync?.register) {
    try { await self.registration.periodicSync.register(tag, { minInterval }); } catch { /* Permission and engagement rules may deny periodic sync. */ }
  }
}

self.addEventListener("widgetinstall", event => { event.waitUntil(installMeganWidget(event.widget)); });
self.addEventListener("widgetresume", event => { event.waitUntil(refreshMeganWidget(event.widget)); });
self.addEventListener("widgetuninstall", event => {
  const widget = event.widget;
  if (widget?.instances?.length === 1 && widget.definition?.update && self.registration.periodicSync?.unregister) {
    event.waitUntil(self.registration.periodicSync.unregister(widget.definition.tag).catch(() => {}));
  }
});
self.addEventListener("periodicsync", event => {
  if (event.tag === "megan-quick-actions") event.waitUntil(refreshMeganWidgetByTag());
});
self.addEventListener("widgetclick", event => {
  const actions = { "open-app": "companion", "new-chat": "new_chat", "open-notes": "notes" };
  const action = actions[event.action];
  if (!action) return;
  event.waitUntil((async () => {
    const targetUrl = new URL("/app?megan_action=" + encodeURIComponent(action), self.location.origin).href;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(client => { try { return new URL(client.url).origin === self.location.origin; } catch { return false; } });
    if (existing && typeof existing.navigate === "function") { await existing.navigate(targetUrl); await existing.focus(); }
    else await self.clients.openWindow(targetUrl);
  })());
});

self.addEventListener("push", event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch { payload = {}; }
  const title = String(payload.title || "Megan AI").slice(0, 80);
  const body = String(payload.body || "You have an update from Megan.").slice(0, 180);
  let target = "/app";
  try {
    const parsed = new URL(String(payload.url || "/app"), self.location.origin);
    if (parsed.origin === self.location.origin) target = parsed.pathname + parsed.search + parsed.hash;
  } catch { /* Keep the safe workspace default. */ }
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: "/megan-icon-192.png",
    badge: "/megan-icon-192.png",
    tag: String(payload.tag || "megan-notification").slice(0, 64),
    data: { url: target },
    renotify: false
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  let target = "/app";
  try {
    const parsed = new URL(String(event.notification.data?.url || "/app"), self.location.origin);
    if (parsed.origin === self.location.origin) target = parsed.href;
  } catch { /* Keep the safe workspace default. */ }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(client => { try { return new URL(client.url).origin === self.location.origin; } catch { return false; } });
    if (existing && typeof existing.navigate === "function") { await existing.navigate(target); await existing.focus(); }
    else await self.clients.openWindow(target);
  })());
});
