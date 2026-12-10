import test from "node:test";
import assert from "node:assert/strict";
import {
  readVoiceReplyPreference,
  writeVoiceReplyPreference
} from "../megan-command-center/src/utils/voicePreferences.js";

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    snapshot() { return Object.fromEntries(values); }
  };
}

test("TTS defaults to ON for a user who has never changed the setting", () => {
  const storage = createStorage();
  assert.equal(readVoiceReplyPreference("user-a", storage), true);
});

test("a manually disabled TTS preference stays OFF after it is saved", () => {
  const storage = createStorage();
  writeVoiceReplyPreference("user-a", false, storage);
  assert.equal(readVoiceReplyPreference("user-a", storage), false);
});

test("a manually enabled TTS preference is restored as ON", () => {
  const storage = createStorage();
  writeVoiceReplyPreference("user-a", true, storage);
  assert.equal(readVoiceReplyPreference("user-a", storage), true);
});

test("TTS preferences remain separate for different signed-in Megan users", () => {
  const storage = createStorage();
  writeVoiceReplyPreference("user-a", false, storage);
  assert.equal(readVoiceReplyPreference("user-a", storage), false);
  assert.equal(readVoiceReplyPreference("user-b", storage), true);
});

test("missing or unavailable browser storage never turns default TTS off", () => {
  assert.equal(readVoiceReplyPreference("user-a", null), true);
  const brokenStorage = {
    getItem() { throw new Error("storage disabled"); },
    setItem() { throw new Error("storage disabled"); }
  };
  assert.equal(readVoiceReplyPreference("user-a", brokenStorage), true);
  assert.doesNotThrow(() => writeVoiceReplyPreference("user-a", false, brokenStorage));
});

test("neural voice profile defaults to George and is isolated per signed-in user", async () => {
  const { readJarvisVoicePreference, writeJarvisVoicePreference } = await import("../megan-command-center/src/utils/voicePreferences.js");
  const storage = createStorage();
  assert.equal(readJarvisVoicePreference("user-a", storage), "bm_george");
  writeJarvisVoicePreference("user-a", "bm_fable", storage);
  assert.equal(readJarvisVoicePreference("user-a", storage), "bm_fable");
  assert.equal(readJarvisVoicePreference("user-b", storage), "bm_george");
  writeJarvisVoicePreference("user-b", "am_onyx", storage);
  assert.equal(readJarvisVoicePreference("user-b", storage), "bm_george");
});
