import test from "node:test";
import assert from "node:assert/strict";
import { synthesizeArcherSpeech, checkElevenLabsConnection, ARCHER_VOICE_ID } from "../src/elevenlabs-tts.js";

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

test("uses the configured Megan assistant voice when no voice ID is supplied", async () => {
  let requestedUrl = "";
  const response = await (await import("../src/elevenlabs-tts.js")).synthesizeSpeech({
    text: "Good morning. All systems are ready.",
    apiKey: "test-secret",
    fetchImpl: async url => {
      requestedUrl = url;
      return new Response(new Uint8Array([73, 68, 51]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
    }
  });
  assert.match(requestedUrl, /wiF43F1vngB3iRFsbWhJ/);
  assert.equal(response.status, 200);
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
  }), error => error.status === 503 && !error.message.includes("private provider diagnostics") && !error.message.includes("test-secret"));
});


test("checks ElevenLabs credentials without generating speech or consuming characters", async () => {
  let request;
  const result = await checkElevenLabsConnection({
    apiKey: "test-secret",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return Response.json({ user_id: "private-id", subscription: { tier: "creator" } });
    }
  });
  assert.equal(request.url, "https://api.elevenlabs.io/v1/user");
  assert.equal(request.options.method, "GET");
  assert.equal(request.options.headers["xi-api-key"], "test-secret");
  assert.deepEqual(result, { configured: true, connected: true, message: "ElevenLabs connection is ready." });
});

test("reports invalid credentials without exposing provider details", async () => {
  const result = await checkElevenLabsConnection({
    apiKey: "test-secret",
    fetchImpl: async () => new Response("private provider response", { status: 401 })
  });
  assert.deepEqual(result, { configured: true, connected: false, message: "ElevenLabs rejected the API key. Check that the key is active and has text-to-speech access." });
});

test("allows only the approved Edward Sterling and Alden library voices", async () => {
  const { synthesizeSpeech, APPROVED_ELEVENLABS_VOICES } = await import("../src/elevenlabs-tts.js");
  assert.equal(APPROVED_ELEVENLABS_VOICES["VsQmyFHffusQDewmHB5v"], "Edward Sterling");
  assert.equal(APPROVED_ELEVENLABS_VOICES["s87qk6FXMZ7DioZFB0a8"], "Alden");
  let requestedUrl = "";
  const fetchImpl = async url => {
    requestedUrl = url;
    return new Response(new Uint8Array([73, 68, 51]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
  };
  await synthesizeSpeech({ text: "Hello", voiceId: "VsQmyFHffusQDewmHB5v", apiKey: "secret", fetchImpl });
  assert.match(requestedUrl, /VsQmyFHffusQDewmHB5v/);
  await assert.rejects(() => synthesizeSpeech({ text: "Hello", voiceId: "unapproved-voice", apiKey: "secret", fetchImpl }), error => error.status === 400);
});

test("allows the selected British assistant voices returned by the connected ElevenLabs catalogue", async () => {
  const { synthesizeSpeech, APPROVED_ELEVENLABS_VOICES } = await import("../src/elevenlabs-tts.js");
  const approved = {
    "wiF43F1vngB3iRFsbWhJ": "Nathaniel - Natural, Stylish Assistant",
    "sIivXWc5MTlPIP3kJXhg": "Hayes M - Calm British AI Customer Care",
    "KLON7Nwan8mJxpF2R8Yw": "Frederick Surrey Conversational"
  };
  for (const [voiceId, name] of Object.entries(approved)) {
    assert.equal(APPROVED_ELEVENLABS_VOICES[voiceId], name);
    let requestedUrl = "";
    const audio = await synthesizeSpeech({
      text: "Good morning. All systems are ready.",
      voiceId,
      apiKey: "test-secret",
      fetchImpl: async url => {
        requestedUrl = url;
        return new Response(new Uint8Array([73, 68, 51]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
      }
    });
    assert.match(requestedUrl, new RegExp(voiceId));
    assert.equal(audio.status, 200);
  }
});
