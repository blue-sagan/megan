import { Mic, MicOff, Sparkles, Zap } from 'lucide-react';
import type { CoreState, OperationalMode } from '../types/megan';

interface JarvisOrbProps {
  coreState: CoreState;
  mode: OperationalMode;
  isListening: boolean;
  micEnabled: boolean;
  onToggleListen: () => void;
  onQuickPulse: (prompt: string) => void;
}

const STATE_META: Record<
  CoreState,
  { label: string; sub: string; accent: string; ringColor: string }
> = {
  IDLE: {
    label: 'NEURAL CORE // READY',
    sub: 'Ready for a conversation or a task',
    accent: 'text-cyan-300',
    ringColor: '#22d3ee',
  },
  LISTENING: {
    label: 'VOICE UPLINK // LISTENING',
    sub: 'Capturing acoustic stream — speak directive',
    accent: 'text-emerald-300',
    ringColor: '#34d399',
  },
  REASONING: {
    label: 'SYNTHESIS // REASONING',
    sub: 'Understanding your request and preparing a response',
    accent: 'text-sky-300',
    ringColor: '#38bdf8',
  },
  EXECUTING: {
    label: 'GENERATING // RESPONSE',
    sub: 'Preparing a response with your connected models and skills',
    accent: 'text-amber-300',
    ringColor: '#fbbf24',
  },
  AWAITING_APPROVAL: {
    label: 'GATE LOCK // CONFIRMATION REQUIRED',
    sub: 'Human-in-the-loop sign-off pending',
    accent: 'text-rose-300',
    ringColor: '#fb7185',
  },
};

const QUICK_DIRECTIVES = [
  { label: 'Plan my day', prompt: 'Help me plan my day and choose the most important priorities.' },
  { label: 'Continue my work', prompt: 'Help me continue the most important project I have been working on.' },
  { label: 'Reflect with me', prompt: 'Help me reflect on my progress and identify a useful next step.' },
];

export function JarvisOrb({
  coreState,
  mode,
  isListening,
  micEnabled,
  onToggleListen,
  onQuickPulse,
}: JarvisOrbProps) {
  const effectiveState: CoreState = isListening ? 'LISTENING' : coreState;
  const meta = STATE_META[effectiveState];
  const isLockdown = mode === 'LOCKDOWN';
  const strokeColor = isLockdown ? '#f43f5e' : meta.ringColor;

  return (
    <section className="hud-panel flex flex-col sm:flex-row items-center justify-between gap-4 px-5 py-3.5 rounded-xl overflow-hidden">
      {/* Left: Holographic Arc Reactor Orb */}
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={onToggleListen}
          title={`Toggle Megan microphone · Ctrl+Alt+Space`}
          aria-label={micEnabled ? 'Turn Megan microphone off (Ctrl+Alt+Space)' : 'Turn Megan microphone on (Ctrl+Alt+Space)'}
          className="relative flex h-24 w-24 shrink-0 items-center justify-center rounded-full focus:outline-none group cursor-pointer"
        >
          <svg
            viewBox="0 0 160 160"
            className="h-24 w-24 overflow-visible"
            aria-label="Megan Neural Core Orb"
          >
            <defs>
              <radialGradient id="meganCoreGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor={strokeColor} stopOpacity="0.95" />
                <stop offset="45%" stopColor={strokeColor} stopOpacity="0.32" />
                <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* Ambient Halo */}
            <circle cx="80" cy="80" r="68" fill="url(#meganCoreGlow)" opacity="0.45" />

            {/* Pulse Ripple when active */}
            {(isListening || coreState === 'EXECUTING' || coreState === 'REASONING') && (
              <circle
                cx="80"
                cy="80"
                r="52"
                fill="none"
                stroke={strokeColor}
                strokeWidth="1.2"
                className="orb-ripple"
              />
            )}

            {/* Outer Dashed Telemetry Ring */}
            <circle
              cx="80"
              cy="80"
              r="70"
              fill="none"
              stroke={strokeColor}
              strokeOpacity="0.35"
              strokeWidth="1.5"
              strokeDasharray="6 6 18 6"
              className="orb-ring-cw"
            />

            {/* Middle Segmented Arc Ring */}
            <circle
              cx="80"
              cy="80"
              r="57"
              fill="none"
              stroke={strokeColor}
              strokeOpacity="0.7"
              strokeWidth="2.5"
              strokeDasharray="48 18 22 18"
              strokeLinecap="round"
              className="orb-ring-ccw"
            />

            {/* Inner Gyroscope Ring */}
            <circle
              cx="80"
              cy="80"
              r="43"
              fill="none"
              stroke={strokeColor}
              strokeOpacity="0.5"
              strokeWidth="1.25"
              strokeDasharray="10 8"
              className={
                coreState === 'REASONING' || coreState === 'EXECUTING'
                  ? 'orb-ring-fast'
                  : 'orb-ring-cw'
              }
            />

            {/* Core Reactor Disc */}
            <circle
              cx="80"
              cy="80"
              r="28"
              fill="#061224"
              stroke={strokeColor}
              strokeWidth="2"
              className="orb-core-pulse"
            />
            <circle
              cx="80"
              cy="80"
              r="14"
              fill={strokeColor}
              fillOpacity="0.28"
              className="orb-core-pulse"
            />
          </svg>

          <span className="absolute inset-0 flex items-center justify-center">
            {isListening ? (
              <Mic className="h-5 w-5 text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
            ) : (
              <Sparkles className="h-4.5 w-4.5 text-cyan-200 group-hover:scale-110 transition-transform" />
            )}
          </span>
        </button>

        {/* Center Status + Audio Spectrum */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className={`font-display text-xs font-bold tracking-[0.14em] ${isLockdown ? 'text-rose-300' : meta.accent}`}>
              {isLockdown ? 'LOCKDOWN // TOOLS FROZEN' : meta.label}
            </span>
          </div>
          <p className="text-xs text-slate-300 max-w-md">
            {isLockdown
              ? 'All autonomous tool calls and Browserbase dispatches are suspended.'
              : meta.sub}
          </p>

          {/* Animated Acoustic Spectrum Bars */}
          <div className="flex items-end gap-1 h-4 pt-0.5" aria-hidden="true">
            {Array.from({ length: 18 }).map((_, idx) => {
              const activeWave = isListening || coreState === 'EXECUTING' || coreState === 'REASONING';
              const delay = `${(idx % 6) * 0.11}s`;
              const baseHeight = activeWave ? 100 : 32 + ((idx * 17) % 35);
              return (
                <span
                  key={idx}
                  style={{
                    height: `${baseHeight}%`,
                    animation: activeWave ? `waveBar 0.75s ease-in-out ${delay} infinite` : 'none',
                    backgroundColor: strokeColor,
                    opacity: activeWave ? 0.85 : 0.35,
                  }}
                  className="w-1 rounded-full transition-all"
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Right: Voice Trigger + Quick Directives */}
      <div className="flex flex-wrap sm:flex-col items-end gap-2 w-full sm:w-auto justify-between">
        <button
          type="button"
          onClick={onToggleListen}
          className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-[11px] font-medium transition cursor-pointer ${
            isListening
              ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200 shadow-[0_0_16px_rgba(16,185,129,0.28)]'
              : 'border-cyan-400/35 bg-cyan-500/10 text-cyan-200 hover:border-cyan-300/70 hover:bg-cyan-500/20'
          }`}
        >
          {micEnabled ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
          {micEnabled ? (isListening ? 'MIC ON · LISTENING' : 'MIC ON · RETRY') : 'MIC OFF'}
        </button>
        <span className="font-mono text-[9px] tracking-[0.12em] text-slate-500">TALK TO MEGAN · CTRL+ALT+SPACE</span>

        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {QUICK_DIRECTIVES.map((item) => (
            <button
              key={item.prompt}
              type="button"
              onClick={() => onQuickPulse(item.prompt)}
              className="flex items-center gap-1 rounded-md border border-sky-400/20 bg-slate-900/80 px-2 py-1 font-mono text-[10px] text-slate-300 hover:border-cyan-400/50 hover:text-cyan-200 transition cursor-pointer"
            >
              <Zap className="h-2.5 w-2.5 text-cyan-400" />
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
