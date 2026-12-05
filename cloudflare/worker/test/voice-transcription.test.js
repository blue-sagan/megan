import test from "node:test";
import assert from "node:assert/strict";
import { transcribeAudio } from "../src/voice-transcription.js";

test("transcribes bounded audio through Cloudflare Whisper and returns text", async () => {
  let received;
  const result = await transcribeAudio({
    audio: new Uint8Array([1, 2, 3]).buffer,
    contentType: "audio/webm;codecs=opus",
    language: "en-KE",
    ai: { run: async (model, input) => { received = { model, input }; return { text: "Hello Megan" }; } }
  });
  assert.equal(result.text, "Hello Megan");
  assert.equal(received.model, "@cf/openai/whisper-large-v3-turbo");
  assert.equal(received.input.language, "en");
  assert.equal(atob(received.input.audio), String.fromCharCode(1, 2, 3));
});
test("rejects missing audio", async () => assert.rejects(() => transcribeAudio({audio:new ArrayBuffer(0),contentType:"audio/webm",ai:{run:async()=>({text:"x"})}}), e=>e.status===422));
test("rejects non-audio uploads", async () => assert.rejects(() => transcribeAudio({audio:new Uint8Array([1]).buffer,contentType:"text/plain",ai:{run:async()=>({text:"x"})}}), e=>e.status===415));
test("rejects oversized audio before inference", async () => assert.rejects(() => transcribeAudio({audio:new ArrayBuffer(2*1024*1024+1),contentType:"audio/webm",ai:{run:async()=>({text:"x"})}}), e=>e.status===413));
test("reports missing Workers AI binding", async () => assert.rejects(() => transcribeAudio({audio:new Uint8Array([1]).buffer,contentType:"audio/webm",ai:null}), e=>e.status===503));
test("returns an empty transcript for silence without breaking continuous listening", async () => {
  const result = await transcribeAudio({audio:new Uint8Array([1]).buffer,contentType:"audio/webm",ai:{run:async()=>({text:" "})}});
  assert.equal(result.text, "");
});


test("lets Whisper auto-detect the spoken language when the user selects Auto", async () => {
  let received;
  const result = await transcribeAudio({
    audio: new Uint8Array([4, 5, 6]).buffer,
    contentType: "audio/webm",
    language: "auto",
    ai: { run: async (_model, input) => { received = input; return { text: "Habari Megan" }; } }
  });
  assert.equal(result.text, "Habari Megan");
  assert.equal(Object.hasOwn(received, "language"), false);
});
