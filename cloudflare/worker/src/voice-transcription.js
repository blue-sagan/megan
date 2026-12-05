const WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo";
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;

function base64FromBytes(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export async function transcribeAudio({ audio, contentType, language, ai }) {
  if (!(audio instanceof ArrayBuffer) || audio.byteLength === 0) {
    throw Object.assign(new Error("Record a short voice message before sending."), { status: 422 });
  }
  if (audio.byteLength > MAX_AUDIO_BYTES) {
    throw Object.assign(new Error("Voice recording is too large. Keep each recording under two megabytes."), { status: 413 });
  }
  if (typeof contentType !== "string" || !/^audio\/(webm|ogg|wav|mpeg|mp4|mp3)(?:\s*;|$)/i.test(contentType)) {
    throw Object.assign(new Error("Unsupported audio format. Use WebM, OGG, WAV, MP3 or MP4 audio."), { status: 415 });
  }
  if (!ai || typeof ai.run !== "function") {
    throw Object.assign(new Error("Cloudflare voice transcription is not enabled for this deployment."), { status: 503 });
  }

  const languageCode = typeof language === "string" ? language.split("-")[0].toLowerCase() : "";
  const bytes = new Uint8Array(audio);
  const input = { audio: base64FromBytes(bytes), task: "transcribe", vad_filter: true };
  if (/^[a-z]{2}$/.test(languageCode)) input.language = languageCode;

  let result;
  try {
    result = await ai.run(WHISPER_MODEL, input);
  } catch (cause) {
    console.error("Cloudflare Whisper transcription failed:", cause instanceof Error ? cause.message : "unknown error");
    throw Object.assign(new Error("Megan's cloud voice service could not transcribe that recording. Please try again."), { status: 502 });
  }
  const text = typeof result?.text === "string" ? result.text.trim() : "";
  if (!text) {
    throw Object.assign(new Error("No speech was detected. Please speak a little closer to the microphone and try again."), { status: 422 });
  }
  return { text, model: WHISPER_MODEL };
}

export { MAX_AUDIO_BYTES, WHISPER_MODEL };
