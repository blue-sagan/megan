import { KokoroTTS, TextSplitterStream } from "kokoro-js";

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
const DEFAULT_VOICE = "bm_george";
const DEFAULT_SPEED = 0.96;

type GenerateMessage = {
  type: "generate";
  id: number;
  text: string;
  voice?: "bm_george" | "bm_fable" | "bm_daniel" | "bm_lewis";
};

const scope = self as unknown as {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (event: MessageEvent<GenerateMessage>) => void): void;
};

let modelPromise: Promise<KokoroTTS> | null = null;
let queue = Promise.resolve();

function loadModel(id: number) {
  if (!modelPromise) {
    scope.postMessage({ type: "status", id, status: "loading" });
    modelPromise = KokoroTTS.from_pretrained(MODEL_ID, {
      dtype: "q8",
      device: "wasm",
      progress_callback: () => {
        // Keep model download details out of the user-facing chat.
      }
    }).catch((error: unknown) => {
      modelPromise = null;
      throw error;
    });
  }
  return modelPromise;
}

async function generate(message: GenerateMessage) {
  const id = message.id;
  try {
    const tts = await loadModel(id);
    scope.postMessage({ type: "status", id, status: "ready" });

    const splitter = new TextSplitterStream();
    const stream = tts.stream(splitter, {
      voice: message.voice || DEFAULT_VOICE,
      speed: DEFAULT_SPEED
    });
    splitter.push(String(message.text || "").slice(0, 6000));
    splitter.close();

    let index = 0;
    for await (const part of stream) {
      scope.postMessage({
        type: "audio",
        id,
        index: index++,
        blob: part.audio.toBlob()
      });
    }
    scope.postMessage({ type: "complete", id });
  } catch (error) {
    scope.postMessage({
      type: "error",
      id,
      message: error instanceof Error ? error.message : "Kokoro could not generate speech."
    });
  }
}

scope.addEventListener("message", (event) => {
  if (event.data?.type !== "generate") return;
  const message = event.data;
  queue = queue.then(() => generate(message)).catch(() => undefined);
});
