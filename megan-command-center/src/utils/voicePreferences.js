const STORAGE_PREFIX = "megan.voice.reply.enabled.";

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function storageKey(userId) {
  return STORAGE_PREFIX + String(userId || "").trim();
}

export function readVoiceReplyPreference(userId, storage) {
  const target = resolveStorage(storage);
  if (!target || !String(userId || "").trim()) return true;
  try {
    // Only an explicit saved "false" disables TTS. Missing, invalid, or
    // inaccessible preferences always fall back to the default-on behaviour.
    return target.getItem(storageKey(userId)) !== "false";
  } catch {
    return true;
  }
}

export function writeVoiceReplyPreference(userId, enabled, storage) {
  const target = resolveStorage(storage);
  if (!target || !String(userId || "").trim()) return;
  try {
    target.setItem(storageKey(userId), enabled ? "true" : "false");
  } catch {
    // Speech remains enabled in memory even when the browser blocks storage.
  }
}

const MICROPHONE_STORAGE_PREFIX = "megan.microphone.enabled.";

export function readMicrophonePreference(userId, storage) {
  const target = resolveStorage(storage);
  if (!target || !String(userId || "").trim()) return false;
  try {
    // Microphone input is opt-in. Only an explicit saved "true" enables listening.
    return target.getItem(MICROPHONE_STORAGE_PREFIX + String(userId).trim()) === "true";
  } catch {
    // Storage failures must never turn the microphone on without consent.
    return false;
  }
}

export function writeMicrophonePreference(userId, enabled, storage) {
  const target = resolveStorage(storage);
  if (!target || !String(userId || "").trim()) return;
  try {
    target.setItem(MICROPHONE_STORAGE_PREFIX + String(userId).trim(), enabled ? "true" : "false");
  } catch {
    // Keep the in-memory setting even if browser storage is unavailable.
  }
}

const JARVIS_VOICE_STORAGE_PREFIX = "megan.voice.profile.";

export function readJarvisVoicePreference(userId, storage) {
  const target = resolveStorage(storage);
  if (!target || !String(userId || "").trim()) return "bm_george";
  try {
    const value = target.getItem(JARVIS_VOICE_STORAGE_PREFIX + String(userId).trim());
    return ["bm_george", "bm_fable", "bm_daniel", "bm_lewis"].includes(value) ? value : "bm_george";
  } catch {
    return "bm_george";
  }
}

export function writeJarvisVoicePreference(userId, voice, storage) {
  const target = resolveStorage(storage);
  if (!target || !String(userId || "").trim()) return;
  const value = ["bm_george", "bm_fable", "bm_daniel", "bm_lewis"].includes(String(voice || "")) ? String(voice) : "bm_george";
  try {
    target.setItem(JARVIS_VOICE_STORAGE_PREFIX + String(userId).trim(), value);
  } catch {
    // Keep the in-memory profile even if browser storage is unavailable.
  }
}
