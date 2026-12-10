import { DEFAULT_JARVIS_VOICE, normalizeJarvisVoice } from "./jarvisVoiceProfile.js";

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
  private audioQueue: Blob[] = [];
  private activeAudio: HTMLAudioElement | null = null;
  private activeObjectUrl: string | null = null;
  private generationDone = false;
  private activeText = "";
  private activeVoice = DEFAULT_JARVIS_VOICE;
  private activeOnDone?: () => void;
  private statusListener?: (status: VoiceEngineStatus) => void;
  public muted = false;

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
      if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
      return this.ctx;
    } catch {
      return null;
    }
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
    if (this.activeAudio) {
      this.activeAudio.pause();
      this.activeAudio.removeAttribute("src");
      this.activeAudio.load();
      this.activeAudio = null;
    }
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  private ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL("./kokoroTts.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<KokoroWorkerMessage>) => {
      const message = event.data;
      if (message.id !== this.activeRequestId) return;
      if (message.type === "status") {
        this.setStatus(message.status === "ready" ? "ready" : "loading");
      } else if (message.type === "audio" && message.blob) {
        this.audioQueue.push(message.blob);
        this.playNext(message.id);
      } else if (message.type === "complete") {
        this.generationDone = true;
        this.playNext(message.id);
      } else if (message.type === "error") {
        this.useBrowserFallback(message.id, message.message || "The neural voice could not be loaded.");
      }
    };
    this.worker.onerror = () => {
      this.useBrowserFallback(this.activeRequestId, "The neural voice worker failed.");
    };
    return this.worker;
  }

  private playNext(id: number) {
    if (id !== this.activeRequestId || this.activeAudio) return;
    const blob = this.audioQueue.shift();
    if (!blob) {
      if (this.generationDone) this.finish(id);
      return;
    }

    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.preload = "auto";
    this.activeObjectUrl = url;
    this.activeAudio = audio;

    const cleanup = () => {
      if (this.activeAudio === audio) this.activeAudio = null;
      if (this.activeObjectUrl === url) this.activeObjectUrl = null;
      URL.revokeObjectURL(url);
    };
    audio.onended = () => {
      cleanup();
      this.playNext(id);
    };
    audio.onerror = () => {
      cleanup();
      this.useBrowserFallback(id, "The neural audio could not be played.");
    };
    void audio.play().catch(() => {
      cleanup();
      this.useBrowserFallback(id, "Browser autoplay blocked the neural audio.");
    });
  }

  private finish(id: number) {
    if (id !== this.activeRequestId) return;
    this.setStatus("ready");
    const onDone = this.activeOnDone;
    this.activeOnDone = undefined;
    onDone?.();
  }

  private useBrowserFallback(id: number, _reason: string) {
    if (id !== this.activeRequestId || typeof window === "undefined") return;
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
    utterance.rate = 0.94;
    utterance.pitch = 0.9;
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
    this.stopPlayback();
    this.activeOnDone = undefined;
    this.setStatus("idle");
  }

  public speak(text: string, onDone?: () => void, voice = DEFAULT_JARVIS_VOICE) {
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
    this.activeText = content;
    this.activeVoice = normalizeJarvisVoice(voice);
    this.activeOnDone = onDone;
    this.setStatus("loading");

    try {
      this.ensureWorker().postMessage({
        type: "generate",
        id,
        text: content,
        voice: this.activeVoice
      });
    } catch {
      this.useBrowserFallback(id, "The local neural voice could not start.");
    }
  }
}

export const jarvisAudio = new JarvisAudioEngine();
