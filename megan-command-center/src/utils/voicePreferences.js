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
  if (!target || !String(userId || "").trim()) return true;
  try {
    // Microphone is on by default; only an explicit user opt-out disables it.
    return target.getItem(MICROPHONE_STORAGE_PREFIX + String(userId).trim()) !== "false";
  } catch {
    return true;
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
