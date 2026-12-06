(() => {
  const core = window.MeganVoiceCore;
  const button = document.getElementById("voice-toggle");
  const stopButton = document.getElementById("voice-stop");
  const status = document.getElementById("voice-status");
  const language = document.getElementById("voice-language");
  const voiceChoice = document.getElementById("voice-choice");
  const voicePreview = document.getElementById("voice-preview");
  const voiceProviderCheck = document.getElementById("voice-provider-check");
  const form = document.getElementById("chat-form");
  const input = document.getElementById("chat-input");
  if (!core || !button || !form || !input) return;

  const VOICE_STORAGE_KEY = "megan-selected-speech-voice";
  const DEFAULT_OPEN_VOICE = core.DEFAULT_OPEN_VOICE;
  const KOKORO_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
  const KOKORO_MODULE = "https://esm.sh/kokoro-js@1.2.1?bundle";
  const discardedRecorders = new WeakSet();

  let listening = false;
  let waitingForCommand = false;
  let sessionActive = false;
  let speaking = false;
  let stream = null;
  let recorder = null;
  let segmentTimer = null;
  let resumeTimer = null;
  let kokoroPromise = null;
  let kokoro = null;
  let speechAudioContext = null;
  let speechAudioSource = null;
  let elevenLabsAudio = null;
  let elevenLabsAudioUrl = "";
  let speechGeneration = 0;
  let transcriptionController = null;
  let transcriptionFailureCount = 0;
  let microphoneAnalyser = null;
  let microphoneSource = null;
  let microphoneMeterFrame = 0;

  function setStatus(message) {
    if (status) status.textContent = message;
    const indicator = document.getElementById("chat-status");
    if (indicator) indicator.textContent = message.toUpperCase();
    const normalized = String(message || "").toLowerCase();
    const state = normalized.includes("stopped speaking")
      ? (normalized.includes("listening") ? "listening" : "standby")
      : normalized.includes("speaking") ? "speaking"
      : normalized.includes("listening") || normalized.includes("voice active") || normalized.includes("conversation active") || normalized.includes("microphone") || normalized.includes("permission") ? "listening"
      : normalized.includes("sending") || normalized.includes("preparing") || normalized.includes("loading") || normalized.includes("transcrib") ? "thinking"
      : "standby";
    window.dispatchEvent(new CustomEvent("megan:voice-state", { detail: { state } }));
  }

  function stopMicrophoneMeter() {
    if (microphoneMeterFrame) cancelAnimationFrame(microphoneMeterFrame);
    microphoneMeterFrame = 0;
    try { microphoneSource?.disconnect(); } catch {}
    try { microphoneAnalyser?.disconnect(); } catch {}
    microphoneSource = null;
    microphoneAnalyser = null;
    document.querySelectorAll("#dashboard-waveform i").forEach(bar => { bar.style.height = "8px"; });
  }

  function startMicrophoneMeter() {
    stopMicrophoneMeter();
    if (!stream) return;
    try {
      prepareAudioOutput();
      if (!speechAudioContext || speechAudioContext.state === "closed") return;
      microphoneAnalyser = speechAudioContext.createAnalyser();
      microphoneAnalyser.fftSize = 256;
      microphoneAnalyser.smoothingTimeConstant = 0.72;
      microphoneSource = speechAudioContext.createMediaStreamSource(stream);
      microphoneSource.connect(microphoneAnalyser);
      const samples = new Uint8Array(microphoneAnalyser.fftSize);
      const bars = Array.from(document.querySelectorAll("#dashboard-waveform i"));
      const draw = () => {
        if (!microphoneAnalyser || !listening || speaking) return;
        microphoneAnalyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) {
          const value = (sample - 128) / 128;
          sum += value * value;
        }
        const level = Math.sqrt(sum / samples.length);
        const count = Math.max(1, bars.length);
        bars.forEach((bar, index) => {
          const position = Math.abs(index - (count - 1) / 2) / Math.max(1, (count - 1) / 2);
          const height = 5 + Math.min(1, level * 5) * (1 - position * 0.48) * 35;
          bar.style.height = height.toFixed(1) + "px";
        });
        microphoneMeterFrame = requestAnimationFrame(draw);
      };
      microphoneMeterFrame = requestAnimationFrame(draw);
    } catch (error) {
      console.warn("Megan microphone level meter unavailable:", error);
      stopMicrophoneMeter();
    }
  }

  function selectedLanguage() {
    return language?.value || navigator.language || "en-US";
  }

  function savedVoiceId() {
    try { return core.resolveSavedVoiceId(localStorage.getItem(VOICE_STORAGE_KEY)); }
    catch { return DEFAULT_OPEN_VOICE; }
  }

  function availableVoices() {
    try { return window.speechSynthesis?.getVoices?.() || []; }
    catch { return []; }
  }

  function refreshVoiceChoices() {
    if (!voiceChoice) return;
    const saved = savedVoiceId();
    const catalog = core.openVoiceCatalog();
    const systemVoices = availableVoices();
    voiceChoice.replaceChildren();

    const premiumGroup = document.createElement("optgroup");
    premiumGroup.label = "Cloud neural voice · ElevenLabs";
    for (const voice of core.elevenLabsVoiceCatalog()) {
      const option = document.createElement("option");
      option.value = "elevenlabs:" + voice.id;
      option.textContent = voice.name + " · " + voice.accent + " · " + voice.style;
      premiumGroup.append(option);
    }
    voiceChoice.append(premiumGroup);

    const openGroup = document.createElement("optgroup");
    openGroup.label = "Open-source neural voices · Kokoro";
    for (const voice of catalog) {
      const option = document.createElement("option");
      option.value = "kokoro:" + voice.id;
      option.textContent = voice.name + " · " + voice.accent + " · " + voice.style;
      openGroup.append(option);
    }
    voiceChoice.append(openGroup);

    const systemGroup = document.createElement("optgroup");
    systemGroup.label = "Device voices";
    for (const voice of systemVoices) {
      const option = document.createElement("option");
      option.value = "system:" + (voice.voiceURI || voice.name);
      option.textContent = core.voiceOptionLabel(voice) + " · device";
      systemGroup.append(option);
    }
    if (systemVoices.length) voiceChoice.append(systemGroup);

    const legacySystem = systemVoices.find(voice => voice.voiceURI === saved);
    voiceChoice.value = legacySystem ? "system:" + (legacySystem.voiceURI || legacySystem.name) : saved;
    if (!voiceChoice.value) voiceChoice.value = DEFAULT_OPEN_VOICE;
    if (voicePreview) voicePreview.disabled = false;
  }

  function selectedVoiceSetting() {
    return voiceChoice?.value || savedVoiceId();
  }

  function selectedSystemVoice() {
    const setting = selectedVoiceSetting();
    const uri = setting.startsWith("system:") ? setting.slice(7) : "";
    return availableVoices().find(voice => voice.voiceURI === uri || voice.name === uri)
      || core.selectVoice(availableVoices(), selectedLanguage(), "");
  }

  function prepareAudioOutput() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!speechAudioContext || speechAudioContext.state === "closed") speechAudioContext = new AudioContextClass();
    if (speechAudioContext.state === "suspended") speechAudioContext.resume().catch(() => {});
  }

  function setLaunchLabel(value) {
    const label = document.getElementById("voice-launch-label");
    if (label) label.textContent = value;
  }

  function canCaptureMicrophone() {
    return core.canCaptureMicrophone({ listening, speaking });
  }

  function stopListening() {
    speechGeneration += 1;
    listening = false;
    waitingForCommand = false;
    sessionActive = false;
    speaking = false;
    if (transcriptionController) {
      const activeTranscription = transcriptionController;
      transcriptionController = null;
      activeTranscription.abort();
    }
    clearTimeout(segmentTimer);
    clearTimeout(resumeTimer);
    segmentTimer = null;
    resumeTimer = null;
    window.speechSynthesis?.cancel();
    if (elevenLabsAudio) { elevenLabsAudio.pause(); elevenLabsAudio.src = ""; elevenLabsAudio = null; }
    if (elevenLabsAudioUrl) { URL.revokeObjectURL(elevenLabsAudioUrl); elevenLabsAudioUrl = ""; }
    if (speechAudioSource) {
      try { speechAudioSource.stop(); } catch {}
      speechAudioSource = null;
    }
    const activeRecorder = recorder;
    recorder = null;
    if (activeRecorder && activeRecorder.state !== "inactive") {
      discardedRecorders.add(activeRecorder);
      try { activeRecorder.stop(); } catch {}
    }
    stopMicrophoneMeter();
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      stream = null;
    }
    button.classList.remove("is-listening");
    button.setAttribute("aria-pressed", "false");
    setLaunchLabel("Start talking");
    setStatus("Voice is off");
  }

  function pauseMicrophoneForSpeech() {
    speaking = true;
    waitingForCommand = false;
    clearTimeout(segmentTimer);
    segmentTimer = null;
    // Disable the actual microphone track before synthesis. Megan's generated speech
    // cannot enter a new recording while the output is playing.
    if (stream) stream.getAudioTracks().forEach(track => { track.enabled = false; });
    const activeRecorder = recorder;
    recorder = null;
    if (activeRecorder && activeRecorder.state !== "inactive") {
      discardedRecorders.add(activeRecorder);
      try { activeRecorder.stop(); } catch {}
    }
  }

  function resumeMicrophoneAfterSpeech(delay = 450) {
    clearTimeout(resumeTimer);
    resumeTimer = window.setTimeout(() => {
      speaking = false;
      if (!listening || !stream) {
        setStatus("Voice is off");
        return;
      }
      stream.getAudioTracks().forEach(track => { track.enabled = true; });
      waitingForCommand = true;
      setStatus("Voice conversation active · speak your next request");
      startSegment();
    }, delay);
  }

  function submitVoiceCommand(command) {
    const clean = String(command || "").trim();
    if (!clean) return;
    waitingForCommand = false;
    sessionActive = true;
    input.value = clean;
    setStatus("Sending your request to Megan…");
    form.requestSubmit();
  }

  async function transcribe(blob) {
    if (!blob || !blob.size || !listening || speaking) return;
    if (blob.size > 2 * 1024 * 1024) {
      setStatus("That recording was too large. Please speak in shorter phrases.");
      return;
    }
    setStatus("Megan is listening…");
    const controller = new AbortController();
    transcriptionController = controller;
    let data;
    try {
      const response = await core.fetchTranscriptionWithRetry(fetch, "/api/voice/transcribe", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": blob.type || "audio/webm",
          "X-Megan-Voice-Language": selectedLanguage()
        },
        body: blob,
        signal: controller.signal
      }, milliseconds => new Promise(resolve => window.setTimeout(resolve, milliseconds)));
      data = await response.json().catch(() => ({}));
      transcriptionFailureCount = 0;
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError") return;
      throw error;
    } finally {
      if (transcriptionController === controller) transcriptionController = null;
    }
    if (!core.shouldApplyTranscription({
      listening,
      speaking,
      aborted: controller.signal.aborted
    })) return;
    const transcript = typeof data?.text === "string" ? data.text.trim() : "";
    if (!transcript) return;
    const wake = core.parseWakePhrase(transcript);
    if (wake.activated) {
      sessionActive = true;
      if (wake.command) submitVoiceCommand(wake.command);
      else {
        waitingForCommand = true;
        setStatus("I'm listening. What would you like me to do?");
      }
      return;
    }
    if (sessionActive && waitingForCommand) {
      submitVoiceCommand(transcript);
      return;
    }
    if (!sessionActive) setStatus('Listening for "Hey Megan"…');
  }

  function startSegment() {
    if (!canCaptureMicrophone() || !stream) return;
    if (recorder && recorder.state !== "inactive") return;
    if (!window.MediaRecorder) {
      stopListening();
      setStatus("Audio recording is not supported in this browser. Try the latest Chrome or Edge.");
      return;
    }
    let nextRecorder;
    try {
      const preferredType = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"]
        .find(type => MediaRecorder.isTypeSupported?.(type));
      nextRecorder = preferredType ? new MediaRecorder(stream, { mimeType: preferredType }) : new MediaRecorder(stream);
    } catch (error) {
      stopListening();
      setStatus("Could not start audio recording: " + error.message);
      return;
    }
    recorder = nextRecorder;
    const chunks = [];
    nextRecorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
    nextRecorder.onerror = () => {
      if (listening && !speaking) {
        stopListening();
        setStatus("Microphone recording failed. Check microphone access and try again.");
      }
    };
    nextRecorder.onstop = async () => {
      clearTimeout(segmentTimer);
      segmentTimer = null;
      if (recorder === nextRecorder) recorder = null;
      try {
        if (!discardedRecorders.has(nextRecorder) && canCaptureMicrophone() && chunks.length) {
          await transcribe(new Blob(chunks, { type: nextRecorder.mimeType || "audio/webm" }));
        }
      } catch (error) {
        if (error?.retryable && listening && !speaking) {
          transcriptionFailureCount += 1;
          const delay = Math.min(30_000, 1_000 * (2 ** Math.min(transcriptionFailureCount - 1, 5)));
          setStatus("Cloud voice is temporarily unavailable. Retrying in " + Math.ceil(delay / 1000) + " seconds…");
          clearTimeout(resumeTimer);
          resumeTimer = window.setTimeout(() => {
            if (canCaptureMicrophone()) startSegment();
          }, delay);
          return;
        }
        if (listening && !speaking) {
          stopListening();
          setStatus(error.message || "Megan's cloud voice service is unavailable. You can still use text chat.");
          window.dispatchEvent(new CustomEvent("megan:chat-error", { detail: { message: error.message } }));
        }
        return;
      }
      if (canCaptureMicrophone()) startSegment();
    };
    try {
      nextRecorder.start();
      segmentTimer = window.setTimeout(() => {
        if (nextRecorder.state !== "inactive") nextRecorder.stop();
      }, 4500);
    } catch (error) {
      stopListening();
      setStatus("Could not record audio: " + error.message);
    }
  }

  async function startListening() {
    if (!window.isSecureContext) {
      setStatus("Voice requires a secure HTTPS connection.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setStatus("This browser cannot record microphone audio. Update Chrome or Edge, or use text chat.");
      return;
    }
    if (listening) return;
    try {
      setStatus("Requesting microphone permission…");
      prepareAudioOutput();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      listening = true;
      startMicrophoneMeter();
      waitingForCommand = false;
      sessionActive = false;
      button.classList.add("is-listening");
      button.setAttribute("aria-pressed", "true");
      setLaunchLabel("Listening · tap to stop");
      setStatus('Cloud voice active · say "Hey Megan"');
      startSegment();
    } catch (error) {
      stopListening();
      if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
        setStatus("Microphone permission was denied. Allow microphone access for megan.melyqratech.site.");
      } else if (error?.name === "NotFoundError") {
        setStatus("No microphone was found. Connect a microphone or use text chat.");
      } else {
        setStatus("Could not access the microphone: " + (error.message || "Unknown error"));
      }
    }
  }

  async function loadKokoro() {
    if (kokoro) return kokoro;
    if (!kokoroPromise) {
      kokoroPromise = (async () => {
        setStatus("Loading Kokoro open-source voice engine. First use downloads the model to this device…");
        const { KokoroTTS } = await import(KOKORO_MODULE);
        const device = navigator.gpu ? "webgpu" : "wasm";
        try {
          kokoro = await KokoroTTS.from_pretrained(KOKORO_MODEL, { dtype: "q8", device });
        } catch (error) {
          if (device !== "webgpu") throw error;
          setStatus("Switching to the compatible local CPU/WASM voice engine…");
          kokoro = await KokoroTTS.from_pretrained(KOKORO_MODEL, { dtype: "q8", device: "wasm" });
        }
        return kokoro;
      })().catch(error => {
        kokoroPromise = null;
        throw error;
      });
    }
    return kokoroPromise;
  }

  async function playKokoroAudio(generated) {
    const samples = generated?.audio;
    const sampleRate = Number(generated?.sampling_rate) || 24000;
    if (!(samples instanceof Float32Array) || !samples.length) {
      throw new Error("The open-source voice engine returned an empty audio result.");
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error("This device does not support local audio playback.");
    if (!speechAudioContext || speechAudioContext.state === "closed") speechAudioContext = new AudioContextClass();
    if (speechAudioContext.state === "suspended") await speechAudioContext.resume();
    const buffer = speechAudioContext.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = speechAudioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(speechAudioContext.destination);
    speechAudioSource = source;
    await new Promise((resolve, reject) => {
      source.onended = () => {
        if (speechAudioSource === source) speechAudioSource = null;
        resolve();
      };
      try { source.start(); } catch (error) { reject(error); }
    });
  }


  async function playElevenLabsAudio(text, generation) {
    const response = await fetch("/api/voice/synthesize", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voiceId: selectedVoiceSetting().slice("elevenlabs:".length) })
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload?.detail || "The selected ElevenLabs voice is unavailable.");
    }
    const blob = await response.blob();
    if (!blob.size || !core.shouldContinueSpeech(generation, speechGeneration)) return;
    if (elevenLabsAudioUrl) URL.revokeObjectURL(elevenLabsAudioUrl);
    elevenLabsAudioUrl = URL.createObjectURL(blob);
    const audio = new Audio(elevenLabsAudioUrl);
    elevenLabsAudio = audio;
    audio.preload = "auto";
    const selectedName = core.elevenLabsVoiceCatalog().find(voice => "elevenlabs:" + voice.id === selectedVoiceSetting())?.name || "ElevenLabs";
    setStatus("Megan is speaking with " + selectedName + "…");
    await new Promise((resolve, reject) => {
      audio.onended = resolve;
      audio.onpause = () => resolve();
      audio.onerror = () => reject(new Error("Archer audio playback failed."));
      audio.play().catch(reject);
    });
    if (elevenLabsAudio === audio) elevenLabsAudio = null;
    if (elevenLabsAudioUrl) { URL.revokeObjectURL(elevenLabsAudioUrl); elevenLabsAudioUrl = ""; }
  }

  async function speakWithKokoro(text, voiceId, generation) {
    if (!core.kokoroLanguageForVoice(voiceId) || !core.canUseKokoroVoice(voiceId, selectedLanguage())) {
      throw new Error("The local fallback voice does not match the selected language.");
    }
    setStatus("Preparing Megan's local Kokoro fallback…");
    const engine = await loadKokoro();
    if (!core.shouldContinueSpeech(generation, speechGeneration)) return;
    for (const chunk of core.splitSpeechText(text, 900)) {
      if (!core.shouldContinueSpeech(generation, speechGeneration)) return;
      const generated = await engine.generate(chunk, { voice: voiceId });
      if (!core.shouldContinueSpeech(generation, speechGeneration)) return;
      await playKokoroAudio(generated);
    }
  }

  function speakWithSystemVoice(text) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      throw new Error("No device speech engine is available.");
    }
    return new Promise((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = selectedLanguage();
      const setting = selectedVoiceSetting();
      const uri = setting.startsWith("system:") ? setting.slice(7) : "";
      const preferred = availableVoices().find(voice => voice.voiceURI === uri || voice.name === uri)
        || core.selectVoice(availableVoices(), selectedLanguage(), "");
      if (preferred) utterance.voice = preferred;
      utterance.onstart = () => setStatus("Megan is speaking…");
      utterance.onend = resolve;
      utterance.onerror = event => reject(new Error(event.error || "Device speech playback failed."));
      window.speechSynthesis.speak(utterance);
    });
  }

  async function speak(text) {
    if (!text) return;
    const generation = ++speechGeneration;
    window.speechSynthesis?.cancel();
    if (elevenLabsAudio) { elevenLabsAudio.pause(); elevenLabsAudio.src = ""; elevenLabsAudio = null; }
    if (elevenLabsAudioUrl) { URL.revokeObjectURL(elevenLabsAudioUrl); elevenLabsAudioUrl = ""; }
    if (speechAudioSource) {
      try { speechAudioSource.stop(); } catch {}
      speechAudioSource = null;
    }
    pauseMicrophoneForSpeech();
    try {
      const setting = selectedVoiceSetting();
      if (setting.startsWith("elevenlabs:")) {
        for (const chunk of core.splitSpeechText(text, 900)) {
          if (!core.shouldContinueSpeech(generation, speechGeneration)) return;
          await playElevenLabsAudio(chunk, generation);
        }
      } else if (setting.startsWith("kokoro:")) {
        await speakWithKokoro(text, setting.slice(7), generation);
      } else {
        for (const chunk of core.splitSpeechText(text, 900)) {
          if (!core.shouldContinueSpeech(generation, speechGeneration)) return;
          await speakWithSystemVoice(chunk);
        }
      }
    } catch (error) {
      if (generation !== speechGeneration) return;
      console.warn("Megan selected voice failed; using local/device fallback:", error);
      if (selectedVoiceSetting().startsWith("elevenlabs:")) setStatus("Selected ElevenLabs voice unavailable: " + (error.message || "unknown error") + " Using local Kokoro fallback.");
      try {
        if (selectedVoiceSetting().startsWith("elevenlabs:")) {
          await speakWithKokoro(text, "bm_george", generation);
        } else {
          setStatus("Selected voice unavailable. Using your device voice instead…");
          await speakWithSystemVoice(text);
        }
      } catch (fallbackError) {
        try {
          setStatus("Local voice unavailable. Using your device voice instead…");
          await speakWithSystemVoice(text);
        } catch (deviceError) {
          setStatus(deviceError.message || fallbackError.message || error.message || "Speech playback is unavailable.");
        }
      }
    } finally {
      if (generation === speechGeneration) resumeMicrophoneAfterSpeech(500);
    }
  }

  function cancelSpeech(resumeMicrophone = true) {
    speechGeneration += 1;
    window.speechSynthesis?.cancel();
    if (elevenLabsAudio) { elevenLabsAudio.pause(); elevenLabsAudio.src = ""; elevenLabsAudio = null; }
    if (elevenLabsAudioUrl) { URL.revokeObjectURL(elevenLabsAudioUrl); elevenLabsAudioUrl = ""; }
    if (speechAudioSource) {
      const source = speechAudioSource;
      speechAudioSource = null;
      try { source.stop(); } catch {}
    }
    if (resumeMicrophone && speaking) resumeMicrophoneAfterSpeech(250);
  }

  button.addEventListener("click", () => listening ? stopListening() : startListening());
  voiceChoice?.addEventListener("change", () => {
    try { localStorage.setItem(VOICE_STORAGE_KEY, voiceChoice.value); } catch {}
    setStatus(voiceChoice.value.startsWith("elevenlabs:")
      ? "ElevenLabs voice selected. Cloud speech is used when configured; Kokoro remains the fallback."
      : "Megan’s voice selection saved on this device.");
  });
  voiceProviderCheck?.addEventListener("click", async () => {
    voiceProviderCheck.disabled = true;
    setStatus("Checking ElevenLabs connection without generating speech…");
    try {
      const response = await fetch("/api/voice/elevenlabs/status", { credentials: "same-origin" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result?.detail || "Connection check failed.");
      setStatus(result.message || "ElevenLabs connection check completed.");
    } catch (error) {
      setStatus(error.message || "Could not check the ElevenLabs connection.");
    } finally {
      voiceProviderCheck.disabled = false;
    }
  });
  voicePreview?.addEventListener("click", () => { prepareAudioOutput(); speak("Hello. I'm Megan. This is the voice you selected for me."); });
  refreshVoiceChoices();
  window.speechSynthesis?.addEventListener?.("voiceschanged", refreshVoiceChoices);
  if (window.speechSynthesis && !availableVoices().length) {
    window.setTimeout?.(refreshVoiceChoices, 500);
  }
  stopButton?.addEventListener("click", () => {
    cancelSpeech(false);
    clearTimeout(resumeTimer);
    speaking = false;
    if (listening) {
      stream?.getAudioTracks().forEach(track => { track.enabled = true; });
      startMicrophoneMeter();
      waitingForCommand = true;
      setStatus("Megan stopped speaking. I'm listening.");
      startSegment();
    } else setStatus("Megan stopped speaking");
  });
  language?.addEventListener("change", () => {
    if (listening) {
      stopListening();
      startListening();
    }
  });
  window.addEventListener("megan:reply", event => {
    if (listening && event.detail?.reply) speak(event.detail.reply);
  });
  window.addEventListener("megan:chat-error", event => {
    if (listening && event.detail?.message) {
      waitingForCommand = true;
      setStatus(event.detail.message);
    }
  });
  window.addEventListener("beforeunload", () => {
    stopListening();
    cancelSpeech(false);
    if (speechAudioContext && speechAudioContext.state !== "closed") speechAudioContext.close();
  });
})();
