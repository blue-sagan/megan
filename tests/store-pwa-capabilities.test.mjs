import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFile(path.join(root, name), "utf8");

function bootBridge(search = "") {
  const messages = [];
  const listeners = new Map();
  const serviceWorkerListeners = new Map();
  let launchConsumer;
  let cleanedUrl = "";
  const frameWindow = { postMessage: (message, origin) => messages.push({ message, origin }) };
  const frame = { contentWindow: frameWindow };
  const add = (map, type, handler) => map.set(type, [...(map.get(type) || []), handler]);
  const window = {
    location: { search, pathname: "/app", hash: "#workspace", origin: "https://megan.test" },
    history: { state: { safe: true }, replaceState(_state, _title, url) { cleanedUrl = url; } },
    addEventListener(type, handler) { add(listeners, type, handler); },
    dispatchEvent() {},
    launchQueue: { setConsumer(handler) { launchConsumer = handler; } }
  };
  const navigator = { serviceWorker: { addEventListener(type, handler) { add(serviceWorkerListeners, type, handler); } } };
  class FakeCustomEvent { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } }
  const document = { getElementById: (id) => id === "commandCenterFrame" ? frame : null };
  const bridge = awaitRead();
  async function awaitRead() {
    const source = await read("public/store-capabilities.js");
    vm.runInNewContext(source, { window, document, navigator, history: window.history, URL, URLSearchParams, CustomEvent: FakeCustomEvent });
    const dashboardReady = (listeners.get("message") || [])[0];
    dashboardReady({ origin: "https://megan.test", source: frameWindow, data: { type: "MEGAN_DASHBOARD_READY" } });
    return { messages, listeners, serviceWorkerListeners, launchConsumer, getCleanedUrl: () => cleanedUrl, frameWindow };
  }
  return bridge;
}

test("Store manifest uses real PNG icon assets with exact declared dimensions", async () => {
  const manifest = JSON.parse(await read("public/manifest.webmanifest"));
  const pngIcons = manifest.icons.filter((icon) => icon.type === "image/png");
  assert.ok(pngIcons.some((icon) => icon.sizes === "192x192"));
  assert.ok(pngIcons.some((icon) => icon.sizes === "512x512"));
  for (const icon of pngIcons) {
    const png = await readFile(path.join(root, "public", icon.src.slice(1)));
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    const dimensions = icon.sizes.split("x").map(Number);
    assert.equal(png.readUInt32BE(16), dimensions[0]);
    assert.equal(png.readUInt32BE(20), dimensions[1]);
  }
});

test("manifest declares implemented file, share, protocol and Store association metadata", async () => {
  const manifest = JSON.parse(await read("public/manifest.webmanifest"));
  assert.equal(manifest.start_url, "/app");
  assert.ok(Array.isArray(manifest.file_handlers) && manifest.file_handlers.length > 0);
  for (const mime of ["image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain", "application/json", "audio/mpeg", "video/mp4"]) assert.ok(manifest.file_handlers[0].accept[mime]);
  assert.equal(manifest.share_target.method, "GET");
  assert.equal(manifest.share_target.enctype, "application/x-www-form-urlencoded");
  assert.ok(manifest.protocol_handlers?.some((handler) => handler.protocol === "web+megan"));
  assert.equal(manifest.related_applications?.[0]?.id, "9P5GPZ8GKN7X");
  assert.equal(manifest.prefer_related_applications, false);
});

test("workspace bootstrap loads native capability bridge before the authenticated app", async () => {
  const route = await read("public/route.js");
  assert.ok(route.includes("store-capabilities.js"));
  assert.ok(route.indexOf("store-capabilities.js") < route.indexOf('script.src = "/app.js'));
  const bridge = await read("public/store-capabilities.js");
  for (const feature of ["launchQueue", "getFile", "share_text", "megan_url", "https:", "history.replaceState", "MEGAN_NATIVE_ACTION", "MEGAN_DASHBOARD_READY"]) assert.ok(bridge.includes(feature));
  const app = await read("megan-command-center/src/App.tsx");
  for (const feature of ["megan:native-action", "selectFiles(transfer.files)", "setInputValue", "MEGAN_NATIVE_ACTION", "event.source !== window.parent", "window.parent.postMessage({ type: 'MEGAN_DASHBOARD_READY'"]) assert.ok(app.includes(feature));
});

test("background sync signals the authenticated client and retains online fallback", async () => {
  const sw = await read("public/app-sw.js");
  for (const feature of ['addEventListener("sync"', "megan-offline-messages", "clients.matchAll", "MEGAN_BACKGROUND_SYNC"]) assert.ok(sw.includes(feature));
  const app = await read("megan-command-center/src/App.tsx");
  for (const feature of ["syncManager?.register", "megan:background-sync", "addEventListener('online'"]) assert.ok(app.includes(feature));
});

test("native bridge forwards shared content only to the ready same-origin workspace", async () => {
  const payload = new URLSearchParams({ share_title: "A note", share_text: "Review this", share_url: "https://example.com/path" }).toString();
  const bridge = await bootBridge("?" + payload);
  const result = await bridge;
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].message.type, "MEGAN_NATIVE_ACTION");
  assert.deepEqual(JSON.parse(JSON.stringify(result.messages[0].message.detail)), { type: "share", text: "A note\nReview this\nhttps://example.com/path" });
  assert.equal(result.messages[0].origin, "https://megan.test");
  assert.equal(result.getCleanedUrl(), "/app#workspace");
});

test("native bridge validates custom protocol targets and passes file handles", async () => {
  const custom = "web+megan://open?url=" + encodeURIComponent("https://example.com/doc") + "&text=" + encodeURIComponent("Open this");
  const result = await bootBridge("?megan_url=" + encodeURIComponent(custom));
  const bridge = await result;
  assert.equal(bridge.messages.length, 1);
  assert.equal(bridge.messages[0].message.detail.type, "share");
  assert.match(bridge.messages[0].message.detail.text, /https:\/\/example.com\/doc/);
  assert.match(bridge.messages[0].message.detail.text, /Open this/);
  await bridge.launchConsumer({ files: [{ getFile: async () => new Blob(["x"]) }] });
  assert.equal(bridge.messages.length, 2);
  assert.equal(bridge.messages[1].message.detail.type, "files");
});

test("native bridge forwards background sync only to the active same-origin app frame", async () => {
  const bridge = await bootBridge();
  const handler = (bridge.serviceWorkerListeners.get("message") || [])[0];
  handler({ data: { type: "MEGAN_BACKGROUND_SYNC" } });
  assert.equal(bridge.messages.length, 1);
  assert.equal(bridge.messages[0].message.type, "MEGAN_BACKGROUND_SYNC");
});

test("manifest negotiates desktop window chrome modes with a safe standalone fallback", async () => {
  const manifest = JSON.parse(await read("public/manifest.webmanifest"));
  assert.deepEqual(manifest.display_override, ["tabbed", "window-controls-overlay", "standalone"]);
  const css = await read("megan-command-center/src/index.css");
  assert.match(css, /display-mode:\s*window-controls-overlay/);
  assert.match(css, /titlebar-area-height/);
});

test("widget deep links are allow-listed, forwarded to the ready workspace, and removed from browser history", async () => {
  const bridge = await bootBridge("?megan_action=notes&keep=1");
  assert.equal(bridge.messages.length, 1);
  assert.equal(bridge.messages[0].message.detail.type, "navigate");
  assert.equal(bridge.messages[0].message.detail.action, "notes");
  assert.match(bridge.getCleanedUrl(), /keep=1/);
  assert.doesNotMatch(bridge.getCleanedUrl(), /megan_action/);
});

test("manifest exposes the Notes workspace through the platform note-taking launch URL", async () => {
  const manifest = JSON.parse(await read("public/manifest.webmanifest"));
  assert.equal(manifest.note_taking.new_note_url, "/app?megan_action=new_note");
  const bridge = await bootBridge("?megan_action=new_note");
  assert.equal(bridge.messages[0].message.detail.action, "new_note");
  assert.doesNotMatch(bridge.getCleanedUrl(), /megan_action/);
});

test("public entry point registers the root-scoped service worker for installability audits without caching API/auth routes", async () => {
  const route = await read("public/route.js");
  assert.match(route, /navigator\.serviceWorker\.register\("\/app-sw\.js", \{ scope: "\/" \}\)/);
  const sw = await read("public/app-sw.js");
  assert.match(sw, /url\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(sw, /url\.pathname\.startsWith\("\/auth\/"\)/);
});

test("manifest includes a genuine desktop workspace screenshot with matching PNG dimensions", async () => {
  const manifest = JSON.parse(await read("public/manifest.webmanifest"));
  const screenshot = manifest.screenshots?.find((item) => item.src === "/screenshots/megan-workspace-desktop.png");
  assert.ok(screenshot, "desktop workspace screenshot is declared");
  assert.equal(screenshot.sizes, "1280x720");
  assert.equal(screenshot.type, "image/png");
  assert.equal(screenshot.form_factor, "wide");
  const png = await readFile(path.join(root, "public", screenshot.src.slice(1)));
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16), 1280);
  assert.equal(png.readUInt32BE(20), 720);
});
