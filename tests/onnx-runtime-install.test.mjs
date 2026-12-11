import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

test("the browser TTS worker selects the web WASM runtime, not a Node GPU backend", () => {
  const worker = readFileSync(`${root}/megan-command-center/src/utils/kokoroTts.worker.ts`, "utf8");
  assert.match(worker, /device:\s*["']wasm["']/);
  assert.match(worker, /from\s+["']kokoro-js["']/);
});

test("ONNX install skips only the optional CUDA provider without weakening TLS", () => {
  const npmrc = readFileSync(`${root}/megan-command-center/.npmrc`, "utf8");
  assert.match(npmrc, /^onnxruntime-node-install-cuda=skip$/m);
  assert.doesNotMatch(npmrc, /strict-ssl\s*=\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*0/i);
  assert.match(npmrc, /bundled CPU Node runtime/i);
});
