import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const voice = require("../../../apps/web/voice-core.js");

test("recognizes the Hey Megan wake phrase and extracts a trailing command", () => {
  assert.deepEqual(voice.parseWakePhrase("Hey Megan"), { activated: true, command: "" });
  assert.deepEqual(voice.parseWakePhrase("HEY MEGAN, open my tasks"), { activated: true, command: "open my tasks" });
});

test("does not activate on partial or embedded wake phrases", () => {
  assert.equal(voice.parseWakePhrase("maybe Megan can help").activated, false);
  assert.equal(voice.parseWakePhrase("hey meg").activated, false);
});

test("normalizes punctuation and whitespace in recognized speech", () => {
  assert.deepEqual(voice.parseWakePhrase(" Hey Megan! Research   Cloudflare. "), {
    activated: true,
    command: "research cloudflare"
  });
});

test("detects browser speech recognition support", () => {
  assert.equal(voice.isSupported({ SpeechRecognition: function () {} }), true);
  assert.equal(voice.isSupported({ webkitSpeechRecognition: function () {} }), true);
  assert.equal(voice.isSupported({}), false);
});

test("selects the user's saved voice before falling back to the selected language", () => {
  const voices = [
    { name: "English Default", lang: "en-KE", voiceURI: "en-default", default: true },
    { name: "My Megan Voice", lang: "en-US", voiceURI: "custom-megan", default: false }
  ];
  assert.equal(voice.selectVoice(voices, "en-KE", "custom-megan").voiceURI, "custom-megan");
  assert.equal(voice.selectVoice(voices, "en-KE", "").voiceURI, "en-default");
});

test("voice selection falls back to a matching language and labels voices clearly", () => {
  const voices = [{ name: "English UK Voice", lang: "en-GB", voiceURI: "en-gb", default: false }];
  assert.equal(voice.selectVoice(voices, "en-US", "").voiceURI, "en-gb");
  assert.equal(voice.voiceOptionLabel(voices[0]), "English UK Voice — en-GB");
  assert.equal(voice.selectVoice([], "en-US", ""), null);
});
