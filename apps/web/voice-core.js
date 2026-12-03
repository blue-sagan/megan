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
    return Boolean(rootObject && rootObject.SpeechRecognition || rootObject && rootObject.webkitSpeechRecognition);
  }

  const api = Object.freeze({ normalizeSpeech, parseWakePhrase, isSupported });
  root.MeganVoiceCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
