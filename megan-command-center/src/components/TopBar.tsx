import { useEffect, useState } from 'react';
import {
  Activity,
  Command,
  Cpu,
  Lock,
  Radio,
  ShieldAlert,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CoreState, OperationalMode } from '../types/megan';

interface TopBarProps {
  mode: OperationalMode;
  coreState: CoreState;
  muted: boolean;
  voiceEnabled: boolean;
  pendingGatesCount: number;
  onModeChange: (mode: OperationalMode) => void;
  onToggleMute: () => void;
  onToggleVoiceReply: () => void;
  onOpenPalette: () => void;
}

const MODES: { id: OperationalMode; label: string }[] = [
  { id: 'AUTONOMOUS', label: 'AUTONOMOUS' },
  { id: 'SUPERVISED', label: 'SUPERVISED' },
  { id: 'STANDBY', label: 'STANDBY' },
  { id: 'LOCKDOWN', label: 'LOCKDOWN' },
];

export function TopBar({
  mode,
  coreState,
  muted,
  voiceEnabled,
  pendingGatesCount,
  onModeChange,
  onToggleMute,
  onToggleVoiceReply,
  onOpenPalette,
}: TopBarProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const utcTime = now.toISOString().slice(11, 19);

  return (
    <header className="hud-panel flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl">
      {/* Left: Brand & Identity */}
      <div className="flex items-center gap-3">
        <div className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-sky-400/40 bg-sky-500/10 shadow-[0_0_16px_rgba(34,211,238,0.22)]">
          <Cpu className="h-4.5 w-4.5 text-cyan-300" />
          <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="font-display text-sm font-bold tracking-[0.16em] text-sky-100">
              M.E.G.A.N.
            </span>
            <span className="rounded border border-cyan-400/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
              CORE v4.2
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 rounded border border-emerald-400/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
              <Radio className="h-2.5 w-2.5 animate-pulse" />
              {coreState.replace('_', ' ')}
            </span>
          </div>
          <p className="font-mono text-[10px] tracking-wider text-slate-400">
            MODULAR EXECUTIVE GENERALIST &amp; AUTONOMOUS NAVIGATOR
          </p>
        </div>
      </div>

      {/* Center: Operational Mode Selector */}
      <div className="flex items-center gap-1 rounded-lg border border-sky-400/20 bg-slate-950/70 p-1">
        {MODES.map((item) => {
          const active = mode === item.id;
          const isLockdown = item.id === 'LOCKDOWN';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onModeChange(item.id)}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-[10px] font-medium tracking-wider transition-all cursor-pointer ${
                active
                  ? isLockdown
                    ? 'bg-rose-500/25 text-rose-200 border border-rose-400/50 shadow-[0_0_12px_rgba(244,63,94,0.25)]'
                    : 'bg-sky-500/20 text-cyan-200 border border-cyan-400/45 shadow-[0_0_12px_rgba(34,211,238,0.2)]'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {isLockdown && <Lock className="h-2.5 w-2.5" />}
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Right: Telemetry, Gates, Command Palette & Audio */}
      <div className="flex items-center gap-2.5">
        {pendingGatesCount > 0 && (
          <div className="hidden md:flex items-center gap-1.5 rounded-md border border-amber-400/35 bg-amber-500/10 px-2.5 py-1 font-mono text-[10px] text-amber-300">
            <ShieldAlert className="h-3.5 w-3.5 animate-pulse" />
            <span>{pendingGatesCount} GATE{pendingGatesCount > 1 ? 'S' : ''} PENDING</span>
          </div>
        )}

        <div className="hidden xl:flex items-center gap-3 rounded-md border border-sky-400/15 bg-slate-950/60 px-3 py-1 font-mono text-[11px] text-slate-300">
          <span className="flex items-center gap-1.5 text-cyan-300">
            <Activity className="h-3.5 w-3.5" />
            72ms
          </span>
          <span className="text-slate-600">|</span>
          <span>UTC {utcTime}</span>
        </div>

        <button
          type="button"
          onClick={onOpenPalette}
          className="flex items-center gap-1.5 rounded-lg border border-sky-400/25 bg-sky-500/10 px-2.5 py-1.5 font-mono text-[11px] text-sky-200 hover:border-cyan-400/60 hover:bg-sky-500/20 transition cursor-pointer"
          title="Open Command Palette (Ctrl+K)"
        >
          <Command className="h-3.5 w-3.5 text-cyan-300" />
          <span className="hidden sm:inline">PALETTE</span>
          <kbd className="rounded bg-slate-900/90 px-1 text-[10px] text-slate-400">⌘K</kbd>
        </button>

        <button
          type="button"
          onClick={onToggleVoiceReply}
          className={`rounded-lg border px-2.5 py-1.5 font-mono text-[10px] transition cursor-pointer ${
            voiceEnabled
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
              : 'border-slate-700 bg-slate-900/60 text-slate-400 hover:text-slate-200'
          }`}
          title="Toggle Megan spoken TTS replies"
        >
          TTS {voiceEnabled ? 'ON' : 'OFF'}
        </button>

        <button
          type="button"
          onClick={onToggleMute}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-400/20 bg-slate-900/70 text-slate-300 hover:border-cyan-400/50 hover:text-cyan-200 transition cursor-pointer"
          title={muted ? 'Unmute HUD Audio' : 'Mute HUD Audio'}
        >
          {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-cyan-300" />}
        </button>
      </div>
    </header>
  );
}
