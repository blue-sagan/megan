import { DEFAULT_JARVIS_VOICE, normalizeJarvisVoice, type KokoroBritishVoiceId } from "./jarvisVoiceProfile.js";

export type VoiceEngineStatus = "idle" | "loading" | "ready" | "fallback" | "error";

type KokoroWorkerMessage = {
  type: "status" | "audio" | "complete" | "error";
  id: number;
  status?: "loading" | "ready";
  blob?: Blob;
  message?: string;
};

class JarvisAudioEngine {
  private ctx: AudioContext | null = null;
  private worker: Worker | null = null;
  private activeRequestId = 0;
  private fallbackRequestId: number | null = null;
  private audioQueue: Blob[] = [];
  private activeSource: AudioBufferSourceNode | null = null;
  private generationDone = false;
  private activeText = "";
  private activeOnDone?: () => void;
  private statusListener?: (status: VoiceEngineStatus) => void;
  private accessToken: string | null = null;
  private serverVoiceAvailable: boolean | null = null;
  private speechAbortController: AbortController | null = null;
  public muted = false;
  private speechRate = 0.94;
  private speechPitch = 0.9;

  public setAccessToken(token: string | null) {
    this.accessToken = token ? String(token) : null;
    this.serverVoiceAvailable = null;
  }

  public setSpeechSettings(rate: number, pitch: number) {
    this.speechRate = Math.min(2, Math.max(0.5, Number(rate) || 0.94));
    this.speechPitch = Math.min(2, Math.max(0, Number(pitch) || 0.9));
  }

  public setStatusListener(listener?: (status: VoiceEngineStatus) => void) {
    this.statusListener = listener;
  }

  private setStatus(status: VoiceEngineStatus) {
    this.statusListener?.(status);
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume().catch(() => undefined);
      return this.ctx;
    } catch {
      return null;
    }
  }

  public unlock() {
    const ctx = this.ensureContext();
    if (ctx?.state === "suspended") void ctx.resume().catch(() => undefined);
  }

  public playTone(freq: number, duration = 0.08, type: OscillatorType = "sine", gainVal = 0.045) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      gain.gain.setValueAtTime(gainVal, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + duration);
    } catch {
      // Ignore audio autoplay blocks cleanly.
    }
  }

  public chimeAck() {
    this.playTone(587.33, 0.08, "sine", 0.04);
    setTimeout(() => this.playTone(880, 0.12, "sine", 0.04), 65);
  }

  public chimeListen() {
    this.playTone(523.25, 0.07, "triangle", 0.04);
    setTimeout(() => this.playTone(783.99, 0.11, "triangle", 0.04), 55);
  }

  public chimeAlert() {
    this.playTone(392, 0.1, "sawtooth", 0.025);
    setTimeout(() => this.playTone(329.63, 0.14, "sawtooth", 0.025), 110);
  }

  private stopPlayback() {
    this.audioQueue = [];
    this.generationDone = false;
    if (this.speechAbortController) {
      try { this.speechAbortController.abort(); } catch { /* ignore */ }
      this.speechAbortController = null;
    }
    if (this.activeSource) {
      try { this.activeSource.stop(); } catch { /* The source may already have ended. */ }
      this.activeSource.disconnect();
      this.activeSource = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  private ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL("./kokoroTts.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<KokoroWorkerMessage>) => {
      const message = event.data;
      if (message.id !== this.activeRequestId || this.fallbackRequestId === message.id) return;
      if (message.type === "status") {
        this.setStatus(message.status === "ready" ? "ready" : "loading");
      } else if (message.type === "audio" && message.blob) {
        this.audioQueue.push(message.blob);
        void this.playNext(message.id);
      } else if (message.type === "complete") {
        this.generationDone = true;
        void this.playNext(message.id);
      } else if (message.type === "error") {
        this.useBrowserFallback(message.id, message.message || "The neural voice could not be loaded.");
      }
    };
    this.worker.onerror = () => {
      this.useBrowserFallback(this.activeRequestId, "The neural voice worker failed.");
    };
    return this.worker;
  }

  private async playNext(id: number) {
    if (id !== this.activeRequestId || this.fallbackRequestId === id || this.activeSource) return;
    const blob = this.audioQueue.shift();
    if (!blob) {
      if (this.generationDone) this.finish(id);
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) {
      this.useBrowserFallback(id, "Web Audio is unavailable.");
      return;
    }

    try {
      if (ctx.state === "suspended") await ctx.resume();
      const audioBuffer = await ctx.decodeAudioData(await blob.arrayBuffer());
      if (id !== this.activeRequestId || this.fallbackRequestId === id) return;
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(ctx.destination);
      this.activeSource = source;
      source.onended = () => {
        if (this.activeSource === source) this.activeSource = null;
        source.disconnect();
        void this.playNext(id);
      };
      source.start();
    } catch {
      this.useBrowserFallback(id, "The neural audio could not be decoded or played.");
    }
  }

  private finish(id: number) {
    if (id !== this.activeRequestId || this.fallbackRequestId === id) return;
    this.setStatus("ready");
    const onDone = this.activeOnDone;
    this.activeOnDone = undefined;
    onDone?.();
  }

  private useBrowserFallback(id: number, _reason: string) {
    if (id !== this.activeRequestId || this.fallbackRequestId === id || typeof window === "undefined") return;
    this.fallbackRequestId = id;
    this.stopPlayback();
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      this.setStatus("error");
      const onDone = this.activeOnDone;
      this.activeOnDone = undefined;
      onDone?.();
      return;
    }

    this.setStatus("fallback");
    const voices = window.speechSynthesis.getVoices();
    const voice = voices.find((item) => /^en-GB/i.test(item.lang) && /male|daniel|george|arthur|james|oliver/i.test(item.name))
      || voices.find((item) => /^en-GB/i.test(item.lang))
      || voices.find((item) => /^en/i.test(item.lang));
    const utterance = new SpeechSynthesisUtterance(this.activeText);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || "en-GB";
    utterance.rate = this.speechRate;
    utterance.pitch = this.speechPitch;
    utterance.volume = 0.9;
    const done = () => {
      this.setStatus("fallback");
      const onDone = this.activeOnDone;
      this.activeOnDone = undefined;
      onDone?.();
    };
    utterance.onend = done;
    utterance.onerror = done;
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      done();
    }
  }

  public stop() {
    this.activeRequestId += 1;
    this.fallbackRequestId = null;
    this.stopPlayback();
    this.activeOnDone = undefined;
    this.setStatus("idle");
  }

  public speak(text: string, onDone?: () => void, voice: KokoroBritishVoiceId = DEFAULT_JARVIS_VOICE) {
    if (this.muted || typeof window === "undefined") {
      onDone?.();
      return;
    }

    const content = String(text || "").trim().slice(0, 6000);
    if (!content) {
      onDone?.();
      return;
    }

    this.stopPlayback();
    this.activeRequestId += 1;
    const id = this.activeRequestId;
    this.fallbackRequestId = null;
    this.activeText = content;
    this.activeOnDone = onDone;
    this.setStatus("loading");

    if (this.accessToken && this.serverVoiceAvailable !== false) {
      void this.tryServerSpeech(id, content, voice);
      return;
    }

    this.startKokoroOrFallback(id, content, voice);
  }

  private async tryServerSpeech(id: number, content: string, voice: KokoroBritishVoiceId) {
    const controller = new AbortController();
    this.speechAbortController = controller;
    try {
      const response = await fetch("/api/voice/speech", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + this.accessToken,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ input: content }),
        signal: controller.signal,
        cache: "no-store"
      });
      if (this.speechAbortController === controller) this.speechAbortController = null;
      if (id !== this.activeRequestId) return;
      if (response.ok) {
        this.serverVoiceAvailable = true;
        const blob = await response.blob();
        if (id !== this.activeRequestId) return;
        this.audioQueue.push(blob);
        this.generationDone = true;
        void this.playNext(id);
        return;
      }
      if (response.status === 400) this.serverVoiceAvailable = false;
    } catch {
      // Fall back transparently to local Kokoro 82M or Web SpeechSynthesis.
    }
    if (id === this.activeRequestId) this.startKokoroOrFallback(id, content, voice);
  }

  private startKokoroOrFallback(id: number, content: string, voice: KokoroBritishVoiceId) {
    try {
      this.ensureWorker().postMessage({
        type: "generate",
        id,
        text: content,
        voice: normalizeJarvisVoice(voice)
      });
    } catch {
      this.useBrowserFallback(id, "The local neural voice could not start.");
    }
  }
}

export const jarvisAudio = new JarvisAudioEngine();
