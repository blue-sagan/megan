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
const lfJsonEnd = workerSource.indexOf(";\n", jsonStart);
const crlfJsonEnd = workerSource.indexOf(";\r\n", jsonStart);
const jsonEnd = [lfJsonEnd, crlfJsonEnd].filter(index => index >= 0).sort((a, b) => a - b)[0] ?? -1;
assert.notEqual(jsonEnd, -1, "Worker static asset manifest must be a JSON object");
const staticFiles = JSON.parse(workerSource.slice(jsonStart, jsonEnd));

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
      if (/^(text\/|application\/(?:javascript|json|manifest\+json))/i.test(asset.contentType)) {
        assert.equal(decoded.toString("utf8").replace(/\r\n/g, "\n"), sourceBytes.toString("utf8").replace(/\r\n/g, "\n"), `${assetPath} must match the source text`);
      } else {
        assert.deepEqual(decoded, sourceBytes, `${assetPath} must match the source binary`);
      }
    } else {
      assert.equal(asset.body.replace(/\r\n/g, "\n"), sourceBytes.toString("utf8").replace(/\r\n/g, "\n"), `${assetPath} must match the source text`);
    }
  }
});

test("Worker retains the persistent execution engine module", () => {
  assert.match(workerSource, /from ["']\.\/execution\.js["']/);
  assert.match(workerSource, /runExecutionScheduler/);
});

test("Worker decodes base64 binary assets before returning embedded override files", () => {
  assert.ok(workerSource.includes('overrideAsset.encoding === "base64"'));
  assert.ok(workerSource.includes("Uint8Array.from(atob(overrideAsset.body)"));
});
