import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeSpeech, parseWakePhrase } from "../../../apps/web/voice-core.js";

test("recognizes Hey Megan case-insensitively and extracts an inline command", () => {
  assert.deepEqual(parseWakePhrase("Hey Megan"), { activated: true, command: "" });
  assert.deepEqual(parseWakePhrase("HEY MEGAN, open my tasks"), { activated: true, command: "open my tasks" });
});

test("does not activate on partial or embedded wake phrases", () => {
  assert.equal(parseWakePhrase("maybe Megan can help").activated, false);
  assert.equal(parseWakePhrase("hey meg").activated, false);
});

test("normalizes punctuation and repeated whitespace", () => {
  assert.equal(normalizeSpeech("  Hello,   Megan!  "), "hello megan");
});
