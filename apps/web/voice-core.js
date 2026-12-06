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

  function splitSpeechText(value, maxChars = 900) {
    const text = String(value ?? "").replace(/\s+/g, " ").trim();
    if (!text) return [];
    const limit = Number.isSafeInteger(maxChars) ? Math.max(80, Math.min(2000, maxChars)) : 900;
    if (text.length <= limit) return [text];
    const chunks = [];
    let remaining = text;
    while (remaining.length > limit) {
      const window = remaining.slice(0, limit);
      const sentenceMatches = [...window.matchAll(/[.!?。！？](?=\s|$)/g)];
      const sentenceEnd = sentenceMatches.length ? sentenceMatches[sentenceMatches.length - 1].index + 1 : 0;
      let boundary = sentenceEnd >= Math.floor(limit * 0.55) ? sentenceEnd : window.lastIndexOf(" ");
      if (boundary < 1) boundary = limit;
      chunks.push(remaining.slice(0, boundary).trim());
      remaining = remaining.slice(boundary).trim();
    }
    if (remaining) chunks.push(remaining);
    return chunks;
  }

  const DEFAULT_OPEN_VOICE = "elevenlabs:wiF43F1vngB3iRFsbWhJ";
  const ELEVENLABS_VOICE_CATALOG = Object.freeze([
    { id: "wiF43F1vngB3iRFsbWhJ", name: "Nathaniel · British Assistant", accent: "British RP", style: "Crisp, confident, polished assistant" },
    { id: "sIivXWc5MTlPIP3kJXhg", name: "Hayes · Calm British", accent: "British English", style: "Calm, warm, composed assistant" },
    { id: "KLON7Nwan8mJxpF2R8Yw", name: "Frederick Surrey", accent: "British English", style: "Well-spoken, measured, professional" },
    { id: "P6bTNc9ZMZitpFPNJFbo", name: "Cedric · Slow Burn", accent: "British English", style: "Slow-paced, reflective, expressive" },
    { id: "Fahco4VZzobUeiPqni1S", name: "Archer", accent: "British English", style: "Conversational male" },
    { id: "VsQmyFHffusQDewmHB5v", name: "Edward Sterling", accent: "British English", style: "Mature, precise, authoritative male" },
    { id: "s87qk6FXMZ7DioZFB0a8", name: "Alden", accent: "Received Pronunciation", style: "Warm, thoughtful, measured male" }
  ].map(item => Object.freeze({ ...item })));

  function elevenLabsVoiceCatalog() {
    return ELEVENLABS_VOICE_CATALOG.map(item => ({ ...item }));
  }

  function resolveSavedVoiceId(value) {
    const saved = String(value || "").trim();
    if (!saved) return DEFAULT_OPEN_VOICE;
    return saved;
  }

  const OPEN_VOICE_CATALOG = Object.freeze([
    { id: "af_heart", name: "Heart", language: "en-US", accent: "American English", style: "Warm, natural female" },
    { id: "af_bella", name: "Bella", language: "en-US", accent: "American English", style: "Expressive female" },
    { id: "af_nicole", name: "Nicole", language: "en-US", accent: "American English", style: "Clear female" },
    { id: "af_kore", name: "Kore", language: "en-US", accent: "American English", style: "Bright female" },
    { id: "af_sarah", name: "Sarah", language: "en-US", accent: "American English", style: "Conversational female" },
    { id: "af_aoede", name: "Aoede", language: "en-US", accent: "American English", style: "Smooth female" },
    { id: "am_fenrir", name: "Fenrir", language: "en-US", accent: "American English", style: "Deep male" },
    { id: "am_michael", name: "Michael", language: "en-US", accent: "American English", style: "Natural male" },
    { id: "am_puck", name: "Puck", language: "en-US", accent: "American English", style: "Lively male" },
    { id: "am_onyx", name: "Onyx", language: "en-US", accent: "American English", style: "Low male" },
    { id: "am_liam", name: "Liam", language: "en-US", accent: "American English", style: "Relaxed male" },
    { id: "am_echo", name: "Echo", language: "en-US", accent: "American English", style: "Balanced male" },
    { id: "bf_emma", name: "Emma", language: "en-GB", accent: "British English", style: "Warm female" },
    { id: "bf_isabella", name: "Isabella", language: "en-GB", accent: "British English", style: "Refined female" },
    { id: "bf_alice", name: "Alice", language: "en-GB", accent: "British English", style: "Clear female" },
    { id: "bm_george", name: "JARVIS", language: "en-GB", accent: "British English", style: "Refined, measured male" },
    { id: "bm_fable", name: "Fable", language: "en-GB", accent: "British English", style: "Expressive male" },
    { id: "ef_dora", name: "Dora", language: "es-ES", accent: "Spanish", style: "Female" },
    { id: "ff_siwis", name: "Siwis", language: "fr-FR", accent: "French", style: "Female" },
    { id: "hm_omega", name: "Omega", language: "hi-IN", accent: "Hindi", style: "Male" },
    { id: "af_sky", name: "Sky", language: "en-US", accent: "American English", style: "Bright female" },
    { id: "am_adam", name: "Adam", language: "en-US", accent: "American English", style: "Deep male" },
    { id: "bm_lewis", name: "Lewis", language: "en-GB", accent: "British English", style: "Natural male" },
    { id: "em_alex", name: "Alex", language: "es-ES", accent: "Spanish", style: "Male" },
    { id: "hf_alpha", name: "Alpha", language: "hi-IN", accent: "Hindi", style: "Female" },
    { id: "hf_beta", name: "Beta", language: "hi-IN", accent: "Hindi", style: "Female" },
    { id: "hm_psi", name: "Psi", language: "hi-IN", accent: "Hindi", style: "Male" },
    { id: "if_sara", name: "Sara", language: "it-IT", accent: "Italian", style: "Female" },
    { id: "im_nicola", name: "Nicola", language: "it-IT", accent: "Italian", style: "Male" },
    { id: "jf_alpha", name: "Alpha", language: "ja-JP", accent: "Japanese", style: "Female" },
    { id: "jf_gongitsune", name: "Gongitsune", language: "ja-JP", accent: "Japanese", style: "Female" },
    { id: "jf_nezumi", name: "Nezumi", language: "ja-JP", accent: "Japanese", style: "Female" },
    { id: "jf_tebukuro", name: "Tebukuro", language: "ja-JP", accent: "Japanese", style: "Female" },
    { id: "jm_kumo", name: "Kumo", language: "ja-JP", accent: "Japanese", style: "Male" },
    { id: "pf_dora", name: "Dora", language: "pt-BR", accent: "Portuguese", style: "Female" },
    { id: "pm_alex", name: "Alex", language: "pt-BR", accent: "Portuguese", style: "Male" },
    { id: "zf_xiaobei", name: "Xiaobei", language: "zh-CN", accent: "Mandarin Chinese", style: "Female" },
    { id: "zf_xiaoni", name: "Xiaoni", language: "zh-CN", accent: "Mandarin Chinese", style: "Female" },
    { id: "zf_xiaoxiao", name: "Xiaoxiao", language: "zh-CN", accent: "Mandarin Chinese", style: "Female" },
    { id: "zf_xiaoyi", name: "Xiaoyi", language: "zh-CN", accent: "Mandarin Chinese", style: "Female" },
    { id: "zm_yunxi", name: "Yunxi", language: "zh-CN", accent: "Mandarin Chinese", style: "Male" },
    { id: "zm_yunyang", name: "Yunyang", language: "zh-CN", accent: "Mandarin Chinese", style: "Male" }
  ].map(item => Object.freeze({ ...item, license: "Apache-2.0" })));

  function openVoiceCatalog() {
    return OPEN_VOICE_CATALOG.map(item => ({ ...item }));
  }

  function canCaptureMicrophone({ listening = false, speaking = false } = {}) {
    return Boolean(listening && !speaking);
  }

  function shouldApplyTranscription({ listening = false, speaking = false, aborted = false } = {}) {
    return Boolean(listening && !speaking && !aborted);
  }

  async function fetchTranscriptionWithRetry(fetchImpl, url, options = {}, wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))) {
    if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");
    let lastError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (options.signal?.aborted) {
        throw new DOMException("Voice transcription was cancelled.", "AbortError");
      }
      let response;
      try {
        response = await fetchImpl(url, options);
      } catch (error) {
        if (options.signal?.aborted || error?.name === "AbortError") throw error;
        lastError = error instanceof Error ? error : new Error("Voice transcription network request failed.");
        lastError.retryable = true;
        if (attempt === 0) {
          await wait(500);
          continue;
        }
        throw lastError;
      }
      if (response?.ok) return response;
      let detail = "";
      try {
        const payload = await response.clone().json();
        detail = typeof payload?.detail === "string" ? payload.detail : "";
      } catch {}
      const status = Number(response?.status) || 0;
      const retryable = [408, 425, 429, 500, 502, 503, 504].includes(status);
      lastError = new Error(detail || "Cloud voice transcription failed (HTTP " + status + ").");
      lastError.status = status;
      lastError.retryable = retryable;
      if (attempt === 0 && retryable) {
        await wait(500);
        continue;
      }
      throw lastError;
    }
    throw lastError || new Error("Cloud voice transcription failed.");
  }

  function shouldContinueSpeech(generation, activeGeneration) {
    return Number.isInteger(generation) && generation === activeGeneration;
  }

  function kokoroLanguageForVoice(voiceId) {
    const voice = OPEN_VOICE_CATALOG.find(item => item.id === voiceId);
    if (!voice) return null;
    return ({ "en-US": "en-us", "en-GB": "en-gb", "es-ES": "es", "fr-FR": "fr-fr", "hi-IN": "hi", "it-IT": "it", "ja-JP": "ja", "pt-BR": "pt-br", "zh-CN": "zh" })[voice.language] || null;
  }

  function canUseKokoroVoice(voiceId, language) {
    const voice = OPEN_VOICE_CATALOG.find(item => item.id === voiceId);
    if (!voice) return false;
    const requested = String(language || "").toLowerCase().split("-")[0];
    const supported = voice.language.toLowerCase().split("-")[0];
    return Boolean(requested && requested === supported);
  }

  const api = Object.freeze({ DEFAULT_OPEN_VOICE, elevenLabsVoiceCatalog, resolveSavedVoiceId, normalizeSpeech, parseWakePhrase, isSupported, selectVoice, voiceOptionLabel, openVoiceCatalog, splitSpeechText, canCaptureMicrophone, shouldApplyTranscription, shouldContinueSpeech, kokoroLanguageForVoice, canUseKokoroVoice, fetchTranscriptionWithRetry });
  root.MeganVoiceCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
