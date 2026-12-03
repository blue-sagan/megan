import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const voice = require("../../../../apps/web/voice-core.js");

test("recognizes the Megan wake phrase without requiring exact capitalization", () => {
  assert.deepEqual(voice.parseWakePhrase("Hey Megan"), { activated: true, command: "" });
  assert.deepEqual(voice.parseWakePhrase("HEY MEGAN, open my tasks"), { activated: true, command: "open my tasks" });
});

test("does not activate on partial or embedded wake phrases", () => {
  assert.equal(voice.parseWakePhrase("maybe Megan can help").activated, false);
  assert.equal(voice.parseWakePhrase("hey meg").activated, false);
});

test("normalizes punctuation and whitespace in recognized speech", () => {
  assert.deepEqual(voice.parseWakePhrase("  Hey Megan!  Research   Cloudflare. "), {
    activated: true,
    command: "research cloudflare"
  });
});

test("reports browser speech recognition support accurately", () => {
  assert.equal(voice.isSupported({ SpeechRecognition: function () {} }), true);
  assert.equal(voice.isSupported({ webkitSpeechRecognition: function () {} }), true);
  assert.equal(voice.isSupported({}), false);
});
