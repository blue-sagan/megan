export const DEFAULT_JARVIS_VOICE = "bm_george";

export const KOKORO_VOICE_OPTIONS = Object.freeze([
  Object.freeze({ id: "bm_george", label: "George · British English" }),
  Object.freeze({ id: "bm_fable", label: "Fable · British English" }),
  Object.freeze({ id: "bm_daniel", label: "Daniel · British English" }),
  Object.freeze({ id: "bm_lewis", label: "Lewis · British English" })
]);

const SUPPORTED_VOICES = new Set(KOKORO_VOICE_OPTIONS.map((voice) => voice.id));

export function normalizeJarvisVoice(value) {
  const candidate = String(value || "").trim();
  return SUPPORTED_VOICES.has(candidate) ? candidate : DEFAULT_JARVIS_VOICE;
}
