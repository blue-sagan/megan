import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const workerSource = readFileSync(join(root, "worker.js"), "utf8");
const marker = "const STATIC_FILES = ";
const markerIndex = workerSource.indexOf(marker);

assert.notEqual(markerIndex, -1, "Worker must embed its public root assets");
const jsonStart = markerIndex + marker.length;
const jsonEnd = workerSource.indexOf(";\n", jsonStart);
assert.notEqual(jsonEnd, -1, "Worker static asset manifest must be a JSON object");
const staticFiles = JSON.parse(workerSource.slice(jsonStart, jsonEnd));
const assetSyncSource = readFileSync(join(root, "scripts", "sync-worker-static-assets.mjs"), "utf8");

test("asset sync keeps the Worker fallback manifest root-only and leaves nested assets to Wrangler", () => {
  assert.match(assetSyncSource, /root-level fallback assets/);
  assert.match(assetSyncSource, /readdirSync\(publicRoot, \{ withFileTypes: true \}\)/);
  assert.match(assetSyncSource, /urlPath\.slice\(1\)\.includes\("\/"\)/);
  assert.match(readFileSync(join(root, "package.json"), "utf8"), /assets:sync/);
});

test("Worker embeds every root-level public file with the exact repository contents", () => {
  const rootFiles = readdirSync(publicDir, { withFileTypes: true }).filter(entry => entry.isFile());
  assert.ok(rootFiles.length > 0, "public directory should contain root assets");

  for (const entry of rootFiles) {
    const assetPath = "/" + entry.name;
    const filePath = join(publicDir, entry.name);
    const asset = staticFiles[assetPath];

    assert.ok(asset, `Worker static manifest is missing ${assetPath}`);
    assert.equal(typeof asset.contentType, "string", `${assetPath} needs a content type`);

    const sourceBytes = readFileSync(filePath);
    if (asset.encoding === "base64") {
      const decoded = Buffer.from(asset.body, "base64");
      assert.deepEqual(decoded, sourceBytes, `${assetPath} must match the source binary`);
    } else {
      assert.equal(asset.body, sourceBytes.toString("utf8"), `${assetPath} must match the source text`);
    }
  }
});

test("Worker retains the persistent desktop execution engine", () => {
  assert.match(workerSource, /from ["']\.\/src\/desktop\/api\.js["']/);
  assert.match(workerSource, /runExecutionScheduler/);
  assert.match(workerSource, /handleDesktopApi/);
  assert.match(workerSource, /run_desktop_task/);
});

test("Worker decodes base64 binary assets before returning embedded override files", () => {
  assert.ok(workerSource.includes('overrideAsset.encoding === "base64"'));
  assert.ok(workerSource.includes("Uint8Array.from(atob(overrideAsset.body)"));
});
