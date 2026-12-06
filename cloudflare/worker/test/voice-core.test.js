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

test("exposes forty-two curated open Kokoro voices across nine voice locales", () => {
  const catalog = voice.openVoiceCatalog();
  assert.equal(catalog.length, 42);
  assert.equal(new Set(catalog.map(item => item.id)).size, 42);
  assert.ok(catalog.some(item => item.id === "af_heart" && item.language === "en-US"));
  assert.ok(catalog.some(item => item.id === "ff_siwis" && item.language === "fr-FR"));
  assert.ok(catalog.some(item => item.id === "jf_alpha" && item.language === "ja-JP"));
  assert.ok(catalog.some(item => item.id === "if_sara" && item.language === "it-IT"));
  assert.ok(catalog.some(item => item.id === "pf_dora" && item.language === "pt-BR"));
  assert.ok(catalog.some(item => item.id === "zf_xiaobei" && item.language === "zh-CN"));
  assert.ok(catalog.every(item => item.license === "Apache-2.0"));
});

test("does not capture microphone audio while Megan is speaking", () => {
  assert.equal(voice.canCaptureMicrophone({ listening: true, speaking: false }), true);
  assert.equal(voice.canCaptureMicrophone({ listening: false, speaking: false }), false);
  assert.equal(voice.canCaptureMicrophone({ listening: true, speaking: true }), false);
});

test("maps Kokoro voice identifiers to their supported speech locales", () => {
  assert.equal(voice.kokoroLanguageForVoice("af_heart"), "en-us");
  assert.equal(voice.kokoroLanguageForVoice("bf_emma"), "en-gb");
  assert.equal(voice.kokoroLanguageForVoice("ef_dora"), "es");
  assert.equal(voice.kokoroLanguageForVoice("ff_siwis"), "fr-fr");
  assert.equal(voice.kokoroLanguageForVoice("hm_omega"), "hi");
  assert.equal(voice.kokoroLanguageForVoice("if_sara"), "it");
  assert.equal(voice.kokoroLanguageForVoice("jf_alpha"), "ja");
  assert.equal(voice.kokoroLanguageForVoice("pf_dora"), "pt-br");
  assert.equal(voice.kokoroLanguageForVoice("zf_xiaobei"), "zh");
  assert.equal(voice.kokoroLanguageForVoice("unknown"), null);
});

test("uses a Kokoro voice only when it matches the selected speech language", () => {
  assert.equal(voice.canUseKokoroVoice("af_heart", "en-KE"), true);
  assert.equal(voice.canUseKokoroVoice("bf_emma", "en-GB"), true);
  assert.equal(voice.canUseKokoroVoice("ef_dora", "es-ES"), true);
  assert.equal(voice.canUseKokoroVoice("af_heart", "sw-KE"), false);
  assert.equal(voice.canUseKokoroVoice("ff_siwis", "en-US"), false);
  assert.equal(voice.canUseKokoroVoice("jf_alpha", "ja-JP"), true);
  assert.equal(voice.canUseKokoroVoice("if_sara", "it-IT"), true);
  assert.equal(voice.canUseKokoroVoice("pf_dora", "pt-BR"), true);
  assert.equal(voice.canUseKokoroVoice("zf_xiaobei", "zh-CN"), true);
});


test("does not apply a voice transcription after the voice session stops or playback begins", () => {
  assert.equal(voice.shouldApplyTranscription({ listening: true, speaking: false, aborted: false }), true);
  assert.equal(voice.shouldApplyTranscription({ listening: false, speaking: false, aborted: false }), false);
  assert.equal(voice.shouldApplyTranscription({ listening: true, speaking: true, aborted: false }), false);
  assert.equal(voice.shouldApplyTranscription({ listening: true, speaking: false, aborted: true }), false);
});

test("cancels pending speech generation when a newer stop or reply supersedes it", () => {
  assert.equal(voice.shouldContinueSpeech(4, 4), true);
  assert.equal(voice.shouldContinueSpeech(4, 5), false);
  assert.equal(voice.shouldContinueSpeech("4", 4), false);
});


test("splits long voice replies into bounded chunks without dropping words", () => {
  const source = ("Megan should finish every sentence clearly. ").repeat(80);
  const chunks = voice.splitSpeechText(source, 120);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(chunk => chunk.length <= 120));
  assert.equal(chunks.join(" "), source.trim());
});

test("returns no speech chunks for empty input and preserves short replies", () => {
  assert.deepEqual(voice.splitSpeechText("   "), []);
  assert.deepEqual(voice.splitSpeechText("Hello Megan.", 120), ["Hello Megan."]);
});


test("retries transient voice transcription HTTP failures once and returns the successful response", async () => {
  let calls = 0;
  const waits = [];
  const response = await voice.fetchTranscriptionWithRetry(async () => {
    calls += 1;
    return calls === 1
      ? new Response(JSON.stringify({ detail: "Temporary overload" }), { status: 503 })
      : new Response(JSON.stringify({ text: "Hello Megan" }), { status: 200 });
  }, "/api/voice/transcribe", {}, async ms => waits.push(ms));
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(waits, [500]);
});

test("retries a transient network failure but does not retry permanent authorization errors", async () => {
  let calls = 0;
  const response = await voice.fetchTranscriptionWithRetry(async () => {
    calls += 1;
    if (calls === 1) throw new TypeError("Network unavailable");
    return new Response(JSON.stringify({ text: "Recovered" }), { status: 200 });
  }, "/api/voice/transcribe", {}, async () => {});
  assert.equal(response.status, 200);
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(() => voice.fetchTranscriptionWithRetry(async () => {
    calls += 1;
    return new Response(JSON.stringify({ detail: "Sign in again" }), { status: 401 });
  }, "/api/voice/transcribe", {}, async () => {}), error => error.status === 401 && error.retryable === false);
  assert.equal(calls, 1);
});

test("does not retry voice transcription after the user aborts the request", async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  await assert.rejects(() => voice.fetchTranscriptionWithRetry(async () => {
    calls += 1;
    throw new DOMException("Aborted", "AbortError");
  }, "/api/voice/transcribe", { signal: controller.signal }, async () => {}));
  assert.equal(calls, 0);
});

test("uses the British assistant ElevenLabs voice by default while preserving explicit user choices", () => {
  assert.equal(voice.DEFAULT_OPEN_VOICE, "elevenlabs:wiF43F1vngB3iRFsbWhJ");
  assert.equal(voice.resolveSavedVoiceId(""), "elevenlabs:wiF43F1vngB3iRFsbWhJ");
  assert.equal(voice.resolveSavedVoiceId("kokoro:af_heart"), "kokoro:af_heart");
  assert.equal(voice.resolveSavedVoiceId("kokoro:bm_fable"), "kokoro:bm_fable");
  assert.equal(voice.resolveSavedVoiceId("system:my-custom-voice"), "system:my-custom-voice");
  const jarvis = voice.openVoiceCatalog().find(item => item.id === "bm_george");
  assert.equal(jarvis.name, "JARVIS");
  assert.match(jarvis.style, /refined/i);
  assert.equal(jarvis.language, "en-GB");
});

test("offers curated British assistant voices from the connected ElevenLabs voice library", () => {
  const catalog = voice.elevenLabsVoiceCatalog();
  assert.ok(catalog.some(item => item.id === "wiF43F1vngB3iRFsbWhJ" && /Nathaniel/.test(item.name) && /RP/i.test(item.accent)));
  assert.ok(catalog.some(item => item.id === "sIivXWc5MTlPIP3kJXhg" && /Hayes/.test(item.name)));
  assert.ok(catalog.some(item => item.id === "KLON7Nwan8mJxpF2R8Yw" && /Frederick/.test(item.name)));
  assert.equal(new Set(catalog.map(item => item.id)).size, catalog.length);
});
