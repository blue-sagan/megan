import test from "node:test";
import assert from "node:assert/strict";
import { synthesizeArcherSpeech, ARCHER_VOICE_ID } from "../src/elevenlabs-tts.js";

test("sends bounded text to the configured Archer voice and returns MP3 audio", async () => {
  let request;
  const audio = new Uint8Array([73, 68, 51]);
  const response = await synthesizeArcherSpeech({
    text: "Hello. I'm Megan.",
    apiKey: "test-secret",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return new Response(audio, { status: 200, headers: { "Content-Type": "audio/mpeg" } });
    }
  });
  assert.equal(request.url, "https://api.elevenlabs.io/v1/text-to-speech/" + ARCHER_VOICE_ID + "?output_format=mp3_44100_128");
  assert.equal(request.options.headers["xi-api-key"], "test-secret");
  const payload = JSON.parse(request.options.body);
  assert.equal(payload.text, "Hello. I'm Megan.");
  assert.equal(payload.model_id, "eleven_multilingual_v2");
  assert.equal(response.headers.get("Content-Type"), "audio/mpeg");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), audio);
});

test("rejects empty, oversized, and unconfigured synthesis requests before calling ElevenLabs", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return new Response(new Uint8Array([1])); };
  await assert.rejects(() => synthesizeArcherSpeech({ text: " ", apiKey: "secret", fetchImpl }), error => error.status === 422);
  await assert.rejects(() => synthesizeArcherSpeech({ text: "x".repeat(4001), apiKey: "secret", fetchImpl }), error => error.status === 413);
  await assert.rejects(() => synthesizeArcherSpeech({ text: "Hello", apiKey: "", fetchImpl }), error => error.status === 503);
  assert.equal(calls, 0);
});

test("does not expose provider response bodies or credentials when synthesis fails", async () => {
  await assert.rejects(() => synthesizeArcherSpeech({
    text: "Hello",
    apiKey: "test-secret",
    fetchImpl: async () => new Response("private provider diagnostics", { status: 401 })
  }), error => error.status === 502 && !error.message.includes("private provider diagnostics") && !error.message.includes("test-secret"));
});
