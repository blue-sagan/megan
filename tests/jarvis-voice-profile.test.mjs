import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_JARVIS_VOICE,
  KOKORO_VOICE_OPTIONS,
  normalizeJarvisVoice
} from "../megan-command-center/src/utils/jarvisVoiceProfile.js";

test("Megan defaults to the British male George voice", () => {
  assert.equal(DEFAULT_JARVIS_VOICE, "bm_george");
  assert.equal(normalizeJarvisVoice(""), "bm_george");
});

test("the voice selector only accepts supported British male Kokoro voices", () => {
  assert.deepEqual(KOKORO_VOICE_OPTIONS.map((voice) => voice.id), [
    "bm_george",
    "bm_fable",
    "bm_daniel",
    "bm_lewis"
  ]);
  assert.equal(normalizeJarvisVoice("bm_fable"), "bm_fable");
  assert.equal(normalizeJarvisVoice("am_onyx"), "bm_george");
  assert.equal(normalizeJarvisVoice("bm_daniel<script>"), "bm_george");
});

test("the production speech path is a lazy, off-main-thread Kokoro worker", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../megan-command-center/src/utils/kokoroTts.worker.ts", import.meta.url), "utf8");
  const engine = await readFile(new URL("../megan-command-center/src/utils/jarvisAudio.ts", import.meta.url), "utf8");
  assert.match(worker, /KokoroTTS/);
  assert.match(worker, /TextSplitterStream/);
  assert.match(worker, /bm_george/);
  assert.match(engine, /new Worker\(new URL\(['"]\.\/kokoroTts\.worker\.ts/);
  assert.match(engine, /SpeechSynthesisUtterance/);
  assert.match(worker, /toBlob\(\)/);
});

test("dashboard voice is user-selectable and the choice is persisted per signed-in user", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../megan-command-center/src/App.tsx", import.meta.url), "utf8");
  const topBar = await readFile(new URL("../megan-command-center/src/components/TopBar.tsx", import.meta.url), "utf8");
  assert.match(app, /readJarvisVoicePreference/);
  assert.match(app, /writeJarvisVoicePreference/);
  assert.match(topBar, /voiceProfile/);
  assert.match(topBar, /KOKORO_VOICE_OPTIONS/);
  assert.match(topBar, /onPreviewVoice/);
});

test("voice preview pauses the microphone until speech has finished", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../megan-command-center/src/App.tsx", import.meta.url), "utf8");
  const preview = app.slice(app.indexOf("const previewVoice"), app.indexOf("const updateVoiceProfile"));
  assert.match(preview, /pauseForSpeechRef\.current\s*=\s*true/);
  assert.match(preview, /recognitionRef\.current\?\.stop\(\)/);
  assert.match(preview, /jarvisAudio\.speak\([\s\S]*?startListeningRef\.current\(\)/);
  assert.match(preview, /pauseForSpeechRef\.current\s*=\s*false/);
});


test("microphone starts off until the user grants explicit opt-in", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../megan-command-center/src/App.tsx", import.meta.url), "utf8");
  const preferences = await readFile(new URL("../megan-command-center/src/utils/voicePreferences.js", import.meta.url), "utf8");
  assert.ok(app.includes("const [micEnabled, setMicEnabled] = useState(false);"));
  assert.ok(app.includes("const micEnabledRef = useRef(false);"));
  assert.ok(preferences.includes('return target.getItem(MICROPHONE_STORAGE_PREFIX + String(userId).trim()) === "true";'));
});
