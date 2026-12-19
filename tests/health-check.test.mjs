import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");

test("workspace health indicator performs a live health check during startup", () => {
  const initStart = app.indexOf("async function init()");
  const initEnd = app.indexOf('$("googleSignIn")', initStart);
  assert.notEqual(initStart, -1, "app startup function exists");
  assert.notEqual(initEnd, -1, "app startup function has a clear boundary");
  const initBody = app.slice(initStart, initEnd);
  assert.match(initBody, /checkHealth\(\)/);
});
