(function (root) {
  function normalizeSpeech(value) {
    return String(value ?? "").toLocaleLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}' ]/gu, " ").replace(/\s+/g, " ").trim();
  }

  function parseWakePhrase(value, wakePhrase = "hey megan") {
    const normalized = normalizeSpeech(value);
    const wake = normalizeSpeech(wakePhrase);
    if (!normalized || !wake) return { activated: false, command: "" };
    if (normalized === wake) return { activated: true, command: "" };
    if (normalized.startsWith(wake + " ")) {
      return { activated: true, command: normalized.slice(wake.length).trim() };
    }
    return { activated: false, command: "" };
  }

  function isSupported(rootObject = root) {
    return Boolean(rootObject && (rootObject.SpeechRecognition || rootObject.webkitSpeechRecognition));
  }

  function selectVoice(voices, language, preferredVoiceURI = "") {
    const available = Array.isArray(voices) ? voices : [];
    if (!available.length) return null;
    if (preferredVoiceURI) {
      const saved = available.find(voice => voice && voice.voiceURI === preferredVoiceURI);
      if (saved) return saved;
    }
    const target = String(language || "").toLowerCase();
    const exact = available.find(voice => String(voice?.lang || "").toLowerCase() === target);
    if (exact) return exact;
    const base = target.split("-")[0];
    return available.find(voice => String(voice?.lang || "").toLowerCase().split("-")[0] === base) || null;
  }

  function voiceOptionLabel(voice) {
    const name = String(voice?.name || "System voice").trim();
    const locale = String(voice?.lang || "unknown locale").trim();
    return name + " — " + locale;
  }

  const api = Object.freeze({ normalizeSpeech, parseWakePhrase, isSupported, selectVoice, voiceOptionLabel });
  root.MeganVoiceCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
