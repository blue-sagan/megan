import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("../../../apps/web/service-mode.js", import.meta.url));

function loadServiceMode() {
  const sandbox = { window: {} };
  runInNewContext(readFileSync(scriptPath, "utf8"), sandbox);
  return sandbox.window.MelyqraServiceMode;
}

test("labels the active local or Cloudflare API accurately", () => {
  const serviceMode = loadServiceMode();
  assert.equal(serviceMode.getServiceDetail("local-only"), "Local approval engine connected");
  assert.equal(serviceMode.getServiceDetail("cloudflare"), "Cloudflare Worker connected");
});

test("does not claim the cloud Windows companion executed an app launch", () => {
  const serviceMode = loadServiceMode();
  assert.equal(
    serviceMode.appApprovalMessage("cloudflare"),
    "Approved. The cloud Windows companion is not connected yet, so no app was launched."
  );
  assert.equal(
    serviceMode.appApprovalMessage("local-only"),
    "Approved. The Windows companion may now launch the selected app."
  );
});
