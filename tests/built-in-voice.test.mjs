import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

test("Megan Voice uses built-in device voices without a remote TTS setup form", () => {
  assert.match(html, /Built-in voices/i);
  assert.match(html, /id="voiceSelect"/);
  assert.doesNotMatch(html, /id="voiceUrl"|id="voiceKey"|Open-source Jarvis voice|self-hosted Kokoro/i);
});

test("Megan speaks with the browser Speech Synthesis API and persists local voice preferences", () => {
  assert.match(app, /SpeechSynthesisUtterance/);
  assert.match(app, /speechSynthesis\.getVoices\(\)/);
  assert.match(app, /voiceschanged/);
  assert.match(app, /if \(previous && \[\.\.\.select\.options\]/, "the first available English voice should be selected instead of retaining an empty system-default value");
  assert.match(app, /localStorage/);
  assert.doesNotMatch(app, /\/api\/voice\/speech/);
});
