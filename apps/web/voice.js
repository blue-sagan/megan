(() => {
  const core = window.MeganVoiceCore;
  const button = document.getElementById("voice-toggle");
  const stopButton = document.getElementById("voice-stop");
  const status = document.getElementById("voice-status");
  const language = document.getElementById("voice-language");
  const voiceChoice = document.getElementById("voice-choice");
  const voicePreview = document.getElementById("voice-preview");
  const form = document.getElementById("chat-form");
  const input = document.getElementById("chat-input");
  if (!core || !button || !form || !input) return;

  let listening = false;
  let waitingForCommand = false;
  let sessionActive = false;
  let speaking = false;
  let stream = null;
  let recorder = null;
  let segmentTimer = null;

  function setStatus(message) {
    if (status) status.textContent = message;
    const indicator = document.getElementById("chat-status");
    if (indicator) indicator.textContent = message.toUpperCase();
  }

  function selectedLanguage() {
    return language?.value || navigator.language || "en-US";
  }

  const VOICE_STORAGE_KEY = "megan-selected-speech-voice";

  function savedVoiceURI() {
    try { return localStorage.getItem(VOICE_STORAGE_KEY) || ""; } catch { return ""; }
  }

  function availableVoices() {
    try { return window.speechSynthesis?.getVoices?.() || []; } catch { return []; }
  }

  function refreshVoiceChoices() {
    if (!voiceChoice) return;
    const voices = availableVoices();
    const saved = savedVoiceURI();
    const selected = core.selectVoice(voices, selectedLanguage(), saved);
    voiceChoice.replaceChildren();
    if (!voices.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No system voices available";
      voiceChoice.append(option);
      voiceChoice.disabled = true;
      if (voicePreview) voicePreview.disabled = true;
      return;
    }
    voiceChoice.disabled = false;
    if (voicePreview) voicePreview.disabled = false;
    for (const voice of voices) {
      const option = document.createElement("option");
      option.value = voice.voiceURI || "";
      option.textContent = core.voiceOptionLabel(voice);
      voiceChoice.append(option);
    }
    if (selected?.voiceURI) voiceChoice.value = selected.voiceURI;
    if (!voiceChoice.value && voices[0]) voiceChoice.value = voices[0].voiceURI || "";
  }

  function selectedVoice() {
    return core.selectVoice(availableVoices(), selectedLanguage(), voiceChoice?.value || savedVoiceURI());
  }

  function setLaunchLabel(value) {
    const label = document.getElementById("voice-launch-label");
    if (label) label.textContent = value;
  }

  function stopListening() {
    listening = false;
    waitingForCommand = false;
    sessionActive = false;
    clearTimeout(segmentTimer);
    segmentTimer = null;
    const activeRecorder = recorder;
    recorder = null;
    if (activeRecorder && activeRecorder.state !== "inactive") {
      try { activeRecorder.stop(); } catch {}
    }
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      stream = null;
    }
    button.classList.remove("is-listening");
    button.setAttribute("aria-pressed", "false");
    setLaunchLabel("Start talking");
    setStatus("Voice is off");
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
    if (!blob || !blob.size || !listening) return;
    if (blob.size > 2 * 1024 * 1024) {
      setStatus("That recording was too large. Please speak in shorter phrases.");
      return;
    }
    setStatus("Megan is listening…");
    const response = await fetch("/api/voice/transcribe", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": blob.type || "audio/webm",
        "X-Megan-Voice-Language": selectedLanguage()
      },
      body: blob
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Cloud voice transcription failed (HTTP " + response.status + ").");
    const transcript = typeof data.text === "string" ? data.text.trim() : "";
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
    if (!listening || !stream) return;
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
      if (listening) {
        stopListening();
        setStatus("Microphone recording failed. Check microphone access and try again.");
      }
    };
    nextRecorder.onstop = async () => {
      if (recorder === nextRecorder) recorder = null;
      try {
        if (listening && chunks.length) await transcribe(new Blob(chunks, { type: nextRecorder.mimeType || "audio/webm" }));
      } catch (error) {
        if (listening) {
          stopListening();
          setStatus(error.message || "Megan's cloud voice service is unavailable. You can still use text chat.");
          window.dispatchEvent(new CustomEvent("megan:chat-error", { detail: { message: error.message } }));
        }
        return;
      }
      if (listening) startSegment();
    };
    try {
      nextRecorder.start();
      segmentTimer = setTimeout(() => {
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
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      listening = true;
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

  function speak(text) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance || !text) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = selectedLanguage();
    const preferred = selectedVoice();
    if (preferred) utterance.voice = preferred;
    utterance.onstart = () => { speaking = true; setStatus("Megan is speaking…"); };
    utterance.onend = () => {
      speaking = false;
      if (listening) {
        waitingForCommand = true;
        setStatus('Voice conversation active · speak your next request');
      }
    };
    utterance.onerror = () => { speaking = false; };
    window.speechSynthesis.speak(utterance);
  }

  button.addEventListener("click", () => listening ? stopListening() : startListening());
  voiceChoice?.addEventListener("change", () => {
    try { localStorage.setItem(VOICE_STORAGE_KEY, voiceChoice.value); } catch {}
    setStatus("Megan’s speaking voice saved on this device.");
  });
  voicePreview?.addEventListener("click", () => speak("Hello. I'm Megan. This is the voice you selected for me."));
  refreshVoiceChoices();
  window.speechSynthesis?.addEventListener?.("voiceschanged", refreshVoiceChoices);
  if (window.speechSynthesis && !availableVoices().length) {
    window.setTimeout?.(refreshVoiceChoices, 500);
  }
  stopButton?.addEventListener("click", () => {
    window.speechSynthesis?.cancel();
    speaking = false;
    if (listening) {
      waitingForCommand = true;
      setStatus("Megan stopped speaking. I'm listening.");
    }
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
    window.speechSynthesis?.cancel();
  });
})();