(() => {
  const core = window.MeganVoiceCore;
  const button = document.getElementById("voice-toggle");
  const stopButton = document.getElementById("voice-stop");
  const status = document.getElementById("voice-status");
  const language = document.getElementById("voice-language");
  const form = document.getElementById("chat-form");
  const input = document.getElementById("chat-input");
  if (!core || !button || !form || !input) return;

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let listening = false;
  let waitingForCommand = false;
  let sessionActive = false;
  let speaking = false;

  function setStatus(message) {
    if (status) status.textContent = message;
  }

  function selectedLanguage() {
    return language?.value || navigator.language || "en-US";
  }

  function stopListening() {
    listening = false;
    waitingForCommand = false;
    sessionActive = false;
    if (recognition) {
      recognition.onend = null;
      try { recognition.stop(); } catch {}
      recognition = null;
    }
    button.classList.remove("is-listening");
    button.setAttribute("aria-pressed", "false");
    const label = document.getElementById("voice-launch-label");
    if (label) label.textContent = "Start talking";
    setStatus("Voice is off");
  }

  function submitVoiceCommand(command) {
    waitingForCommand = false;
    sessionActive = true;
    input.value = command;
    setStatus("Sending your request to Megan…");
    form.requestSubmit();
  }

  function startListening() {
    if (!Recognition) {
      setStatus("Voice recognition is not supported in this browser. Try Chrome or Edge.");
      return;
    }
    if (!window.isSecureContext) {
      setStatus("Voice requires a secure HTTPS connection.");
      return;
    }
    if (listening) return;

    recognition = new Recognition();
    recognition.lang = selectedLanguage();
    recognition.continuous = true;
    recognition.interimResults = true;
    listening = true;
    waitingForCommand = false;
    sessionActive = false;
    button.classList.add("is-listening");
    button.setAttribute("aria-pressed", "true");
    const label = document.getElementById("voice-launch-label");
    if (label) label.textContent = "Listening · tap to stop";
    setStatus('Listening for "Hey Megan"…');

    recognition.onresult = (event) => {
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        if (speaking) continue;
        const result = event.results[index];
        const transcript = result?.[0]?.transcript || "";
        if (!transcript.trim()) continue;
        if (!result.isFinal) {
          const wake = core.parseWakePhrase(transcript);
          if (wake.activated) setStatus(wake.command ? "Preparing your request…" : "Megan is listening…");
          continue;
        }
        const wake = core.parseWakePhrase(transcript);
        if (wake.activated) {
          sessionActive = true;
          if (wake.command) submitVoiceCommand(wake.command);
          else {
            waitingForCommand = true;
            setStatus("I'm listening. What would you like me to do?");
          }
          continue;
        }
        if (sessionActive && waitingForCommand) {
          const command = core.normalizeSpeech(transcript);
          if (command) submitVoiceCommand(command);
        }
      }
    };

    recognition.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        stopListening();
        setStatus("Microphone permission was denied. Allow microphone access in your browser.");
      } else if (event.error === "no-speech") {
        setStatus('Still listening for "Hey Megan"…');
      } else if (event.error === "network") {
        stopListening();
        setStatus("Your browser voice service is unavailable. Check internet access or use text chat while it reconnects.");
      } else if (event.error !== "aborted") {
        setStatus("Voice recognition stopped: " + event.error);
      }
    };

    recognition.onend = () => {
      if (listening && recognition) {
        try { recognition.start(); } catch {}
      }
    };

    try {
      recognition.start();
    } catch (error) {
      stopListening();
      setStatus("Could not start the microphone: " + error.message);
    }
  }

  function speak(text) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance || !text) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = selectedLanguage();
    const voices = window.speechSynthesis.getVoices();
    const preferred = voices.find(voice => voice.lang.toLowerCase() === utterance.lang.toLowerCase())
      || voices.find(voice => voice.lang.toLowerCase().startsWith(utterance.lang.split("-")[0].toLowerCase()));
    if (preferred) utterance.voice = preferred;
    utterance.onstart = () => { speaking = true; setStatus("Megan is speaking…"); };
    utterance.onend = () => { speaking = false; if (listening) setStatus('Voice conversation active · say "Hey Megan" for another request'); };
    utterance.onerror = () => { speaking = false; };
    window.speechSynthesis.speak(utterance);
  }

  button.addEventListener("click", () => listening ? stopListening() : startListening());
  stopButton?.addEventListener("click", () => {
    window.speechSynthesis?.cancel();
    speaking = false;
    if (listening) setStatus('Listening for "Hey Megan"…');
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
  window.addEventListener("megan:chat-error", event => { if (listening && event.detail?.message) setStatus(event.detail.message); });
  window.addEventListener("beforeunload", () => {
    stopListening();
    window.speechSynthesis?.cancel();
  });

  if (!Recognition) {
    button.disabled = true;
    button.title = "Voice recognition is not supported in this browser";
    setStatus("Voice recognition requires a supported browser such as Chrome or Edge.");
  }
})();
