class JarvisAudioEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public playTone(freq: number, duration = 0.08, type: OscillatorType = 'sine', gainVal = 0.045) {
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
      // Ignore audio autoplay blocks cleanly
    }
  }

  public chimeAck() {
    this.playTone(587.33, 0.08, 'sine', 0.04);
    setTimeout(() => this.playTone(880, 0.12, 'sine', 0.04), 65);
  }

  public chimeListen() {
    this.playTone(523.25, 0.07, 'triangle', 0.04);
    setTimeout(() => this.playTone(783.99, 0.11, 'triangle', 0.04), 55);
  }

  public chimeAlert() {
    this.playTone(392, 0.1, 'sawtooth', 0.025);
    setTimeout(() => this.playTone(329.63, 0.14, 'sawtooth', 0.025), 110);
  }

  public speak(text: string, onDone?: () => void) {
    if (this.muted || typeof window === 'undefined' || !('speechSynthesis' in window)) { onDone?.(); return; }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.06;
      utterance.pitch = 1.02;
      utterance.volume = 0.72;
      utterance.onend = () => onDone?.();
      utterance.onerror = () => onDone?.();
      window.speechSynthesis.speak(utterance);
    } catch {
      onDone?.();
      // Ignore speech synthesis errors
    }
  }
}

export const jarvisAudio = new JarvisAudioEngine();
