(() => {
  const core = window.MeganVoiceCore;
  const button = document.getElementById("voice-toggle");
  const stopButton = document.getElementById("voice-stop");
  const status = document.getElementById("voice-status");
  const language = document.getElementById("voice-language");
  const personality = document.getElementById("assistant-personality");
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
      recognition.stop();
      recognition = null;
    }
    button?.classList.remove("is-listening");
    button?.setAttribute("aria-pressed", "false");
    if (status) setStatus("Voice is off");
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
    setStatus('Listening for "Hey Megan"…');

    recognition.onresult = (event) => {
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = result?.[0]?.transcript || "";
        if (!transcript.trim()) continue;
        if (speaking) {
          window.speechSynthesis?.cancel();
          speaking = false;
        }
        if (!result.isFinal) {
          const wake = core.parseWakePhrase(transcript);
          if (wake.activated) setStatus(wake.command ? "Preparing your request…" : "Megan is listening…");
          continue;
        }

        if (sessionActive) {
          const wake = core.parseWakePhrase(transcript);
          if (wake.activated) {
            if (wake.command) submitVoiceCommand(wake.command);
            else {
              waitingForCommand = true;
              setStatus("I'm listening. What would you like me to do?");
            }
            continue;
          }
          const command = core.normalizeSpeech(transcript);
          if (command && (waitingForCommand || command !== "hey megan")) submitVoiceCommand(command);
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
        }
      }
    };

    recognition.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        stopListening();
        setStatus("Microphone permission was denied. Allow microphone access in your browser.");
      } else if (event.error === "no-speech") {
        setStatus('Still listening for "Hey Megan"…');
      } else if (event.error !== "aborted") {
        setStatus("Voice recognition stopped: " + event.error);
      }
    };

    recognition.onend = () => {
      if (listening && recognition) {
        try { recognition.start(); } catch { /* Browser may already be restarting recognition. */ }
      }
    };

    try {
      recognition.start();
    } catch (error) {
      stopListening();
      setStatus("Could not start the microphone: " + error.message);
    }
  }

  function submitVoiceCommand(command) {
    waitingForCommand = false;
    sessionActive = true;
    input.value = command;
    setStatus("Sending your request to Megan…");
    form.requestSubmit();
  }

  function speak(text) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance || !text) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = selectedLanguage();
    const voices = window.speechSynthesis.getVoices();
    const preferred = voices.find((voice) => voice.lang.toLowerCase() === utterance.lang.toLowerCase())
      || voices.find((voice) => voice.lang.toLowerCase().startsWith(utterance.lang.split("-")[0].toLowerCase()));
    if (preferred) utterance.voice = preferred;
    utterance.onstart = () => { speaking = true; setStatus("Megan is speaking…"); };
    utterance.onend = () => { speaking = false; if (listening) setStatus("Voice conversation active · speak your next request"); };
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
  window.addEventListener("megan:reply", (event) => {
    if (listening && event.detail?.reply) speak(event.detail.reply);
  });
  window.addEventListener("beforeunload", () => {
    stopListening();
    window.speechSynthesis?.cancel();
  });
  if (!Recognition) {
    button.disabled = true;
    button.title = "Voice recognition is not supported in this browser";
    setStatus("Voice recognition requires a supported browser such as Chrome or Edge.");
  }
  if (personality) personality.addEventListener("change", () => {
    personality.setAttribute("aria-label", "Assistant personality");
  });
})();
