import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("../../../apps/web/service-mode.js", import.meta.url));

function loadServiceMode() {
  const sandbox = { window: {} };
  runInNewContext(readFileSync(scriptPath, "utf8"), sandbox);
  return sandbox.window.MeganServiceMode;
}

test("labels the authenticated online service accurately", () => {
  const serviceMode = loadServiceMode();
  assert.equal(
    serviceMode.getServiceDetail("cloudflare"),
    "Authenticated Cloudflare Worker connected"
  );
  assert.equal(
    serviceMode.getServiceDetail("unavailable"),
    "Megan's secure cloud service is unavailable"
  );
});
