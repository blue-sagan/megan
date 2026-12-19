import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createMeganUrl, MEGAN_ORIGIN } from "../edge-extension/links.js";

const read = (name) => readFile(new URL(name, import.meta.url), "utf8");

test("Microsoft Edge side panel uses the native Manifest V3 Side Panel API", async () => {
  const manifest = JSON.parse(await read("../edge-extension/manifest.json"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.equal(manifest.side_panel.default_path, "sidepanel.html");
  assert.equal(manifest.background.service_worker, "background.js");
  assert.ok(!manifest.permissions.includes("cookies"));
  assert.ok(!manifest.permissions.includes("scripting"));
});

test("side panel links resolve only to approved Megan destinations", () => {
  assert.equal(createMeganUrl("workspace"), MEGAN_ORIGIN + "/app");
  assert.equal(createMeganUrl("new-chat"), MEGAN_ORIGIN + "/app?megan_action=new_chat");
  assert.equal(createMeganUrl("notes"), MEGAN_ORIGIN + "/app?megan_action=notes");
  assert.equal(createMeganUrl("sign-in"), MEGAN_ORIGIN + "/login");
  assert.throws(() => createMeganUrl("https://attacker.example"), /Unsupported Megan action/);
});

test("side panel retains local quick notes and exposes Megan workspace shortcuts", async () => {
  const html = await read("../edge-extension/sidepanel.html");
  const script = await read("../edge-extension/sidepanel.js");
  const docs = await read("../edge-extension/README.md");
  for (const action of ["workspace", "new-chat", "notes", "sign-in"]) assert.ok(html.includes(`data-megan-action="${action}"`));
  for (const id of ["noteTitle", "noteContent", "saveNote", "notes"]) assert.ok(html.includes(`id="${id}"`));
  assert.match(script, /localStorage/);
  assert.match(script, /chrome\.tabs\.create/);
  assert.match(docs, /edge:\/\/extensions/);
});
