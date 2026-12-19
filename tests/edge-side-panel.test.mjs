import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createMeganUrl, MEGAN_ORIGIN } from "../edge-side-panel/sidepanel.js";

const read = (name) => readFile(new URL(name, import.meta.url), "utf8");

test("Edge side panel is registered with the native Side Panel API", async () => {
  const manifest = JSON.parse(await read("../edge-side-panel/manifest.json"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.equal(manifest.side_panel.default_path, "sidepanel.html");
  assert.equal(manifest.background.service_worker, "service-worker.js");
  assert.ok(!manifest.permissions.includes("cookies"));
  assert.ok(!manifest.permissions.includes("scripting"));
});

test("Edge side panel exposes only supported Megan workspace destinations", async () => {
  assert.equal(createMeganUrl("workspace"), MEGAN_ORIGIN + "/app");
  assert.equal(createMeganUrl("new-chat"), MEGAN_ORIGIN + "/app?megan_action=new_chat");
  assert.equal(createMeganUrl("notes"), MEGAN_ORIGIN + "/app?megan_action=notes");
  assert.equal(createMeganUrl("sign-in"), MEGAN_ORIGIN + "/login");
  assert.throws(() => createMeganUrl("https://attacker.example"), /Unsupported Megan action/);
});

test("side panel UI uses explicit actions and documents manual installation", async () => {
  const html = await read("../edge-side-panel/sidepanel.html");
  const docs = await read("../edge-side-panel/README.md");
  for (const action of ["workspace", "new-chat", "notes", "sign-in"]) assert.ok(html.includes(`data-megan-action="${action}"`));
  assert.match(html, /sidepanel\.js/);
  assert.match(docs, /edge:\/\/extensions/);
  assert.match(docs, /Developer mode/);
});
