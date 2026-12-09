import { useState } from 'react';
import {
  Activity,
  Brain,
  ExternalLink,
  Globe,
  Pin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { BrowserSessionFrame, MemoryNode, SubAgent } from '../types/megan';

interface RightRailProps {
  browserSession: BrowserSessionFrame;
  memoryNodes: MemoryNode[];
  selectedAgent: SubAgent;
  telemetryHistory: number[];
  onRefreshSnapshot: () => void;
  onTogglePinMemory: (id: string) => void;
  onAddMemory: (key: string, value: string) => void;
  onRemoveMemory: (id: string) => void;
}

type InspectorTab = 'OPS' | 'MEMORY' | 'SYSTEM';

export function RightRail({
  browserSession,
  memoryNodes,
  selectedAgent,
  telemetryHistory,
  onRefreshSnapshot,
  onTogglePinMemory,
  onAddMemory,
  onRemoveMemory,
}: RightRailProps) {
  const [tab, setTab] = useState<InspectorTab>('OPS');
  const [memKey, setMemKey] = useState('');
  const [memVal, setMemVal] = useState('');

  const handleAddMemory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!memKey.trim() || !memVal.trim()) return;
    onAddMemory(memKey.trim(), memVal.trim());
    setMemKey('');
    setMemVal('');
  };

  // Build SVG sparkline polyline points
  const width = 260;
  const height = 56;
  const points = telemetryHistory
    .map((val, idx) => {
      const x = (idx / Math.max(telemetryHistory.length - 1, 1)) * width;
      const y = height - (Math.min(Math.max(val, 5), 100) / 100) * (height - 8) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <aside className="hud-panel flex flex-col min-h-0 rounded-xl overflow-hidden">
      {/* Tab Bar */}
      <div className="grid grid-cols-3 border-b border-sky-400/15 bg-slate-950/60 p-1 gap-1">
        {(
          [
            { id: 'OPS', label: 'LIVE OPS', icon: Globe },
            { id: 'MEMORY', label: 'MEMORY', icon: Brain },
            { id: 'SYSTEM', label: 'TELEMETRY', icon: Activity },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-mono text-[10px] font-semibold tracking-wider transition cursor-pointer ${
                active
                  ? 'bg-sky-500/20 text-cyan-200 border border-cyan-400/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Icon className="h-3 w-3" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto hud-scroll p-3.5 space-y-3">
        {tab === 'OPS' && (
          <>
            {/* Selected Sub-Agent Focus */}
            <div className="rounded-lg border border-sky-400/20 bg-slate-950/70 p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] text-cyan-300">FOCUSED SUB-AGENT</span>
                <span className="font-mono text-[10px] text-slate-400">
                  {selectedAgent.toolCount} TOOLS
                </span>
              </div>
              <p className="mt-1 font-display text-xs font-semibold text-slate-100">
                {selectedAgent.codename} — {selectedAgent.role}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">{selectedAgent.currentTask}</p>
            </div>

            {/* Browserbase Live Session Viewport */}
            <div className="rounded-xl border border-cyan-400/25 bg-slate-950/80 overflow-hidden">
              <div className="flex items-center justify-between border-b border-sky-400/15 px-3 py-2 bg-slate-900/70">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                  <span className="font-mono text-[10px] text-cyan-200 truncate">
                    {browserSession.sessionId}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onRefreshSnapshot}
                  className="flex items-center gap-1 rounded border border-sky-400/25 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] text-cyan-200 hover:bg-sky-500/25 transition cursor-pointer"
                >
                  <RefreshCw className="h-2.5 w-2.5" />
                  SNAPSHOT
                </button>
              </div>

              <div className="p-2.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900/90 px-2 py-1 font-mono text-[10px] text-slate-300">
                  <span className="truncate">{browserSession.url}</span>
                  <ExternalLink className="h-3 w-3 text-slate-500 shrink-0" />
                </div>

                {/* DOM Accessibility Refs */}
                <div>
                  <p className="mb-1.5 font-mono text-[10px] text-slate-400">
                    ACCESSIBILITY SNAPSHOT REFS
                  </p>
                  <div className="space-y-1">
                    {browserSession.refs.map((r) => (
                      <div
                        key={r.ref}
                        className="flex items-center justify-between gap-2 rounded border border-sky-400/10 bg-slate-900/60 px-2 py-1 font-mono text-[10px]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="rounded bg-cyan-500/15 px-1 text-cyan-300">
                            {r.ref}
                          </span>
                          <span className="text-slate-200 truncate">{r.label}</span>
                        </div>
                        <span className="text-slate-500 shrink-0">{r.kind}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Session Action Stream */}
                <div>
                  <p className="mb-1.5 font-mono text-[10px] text-slate-400">DRIVER LOG</p>
                  <div className="space-y-1 font-mono text-[10px]">
                    {browserSession.logs.map((log, i) => (
                      <div key={i} className="flex gap-1.5 text-slate-300">
                        <span className="text-slate-500 shrink-0">{log.time}</span>
                        <span className="text-cyan-300 shrink-0">{log.action}</span>
                        <span className="text-slate-400 truncate">{log.detail}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {tab === 'MEMORY' && (
          <>
            <form onSubmit={handleAddMemory} className="space-y-2 rounded-lg border border-sky-400/15 bg-slate-950/60 p-2.5">
              <p className="font-mono text-[10px] text-cyan-300">INJECT MEMORY VECTOR</p>
              <input
                type="text"
                value={memKey}
                onChange={(e) => setMemKey(e.target.value)}
                placeholder="Key (e.g. Deploy Target)"
                className="w-full rounded border border-sky-400/20 bg-slate-900/80 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none"
              />
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={memVal}
                  onChange={(e) => setMemVal(e.target.value)}
                  placeholder="Value / directive..."
                  className="flex-1 rounded border border-sky-400/20 bg-slate-900/80 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none"
                />
                <button
                  type="submit"
                  className="flex items-center justify-center rounded border border-cyan-400/40 bg-cyan-500/20 px-2.5 text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
                  title="Store memory node"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>

            <div className="space-y-2">
              {memoryNodes.map((node) => (
                <div
                  key={node.id}
                  className="rounded-lg border border-sky-400/15 bg-slate-950/65 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-semibold text-cyan-300">
                      {node.key}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onTogglePinMemory(node.id)}
                        className={`p-1 rounded hover:bg-slate-800 cursor-pointer ${
                          node.pinned ? 'text-amber-300' : 'text-slate-500'
                        }`}
                        title={node.pinned ? 'Unpin memory' : 'Pin memory'}
                      >
                        <Pin className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveMemory(node.id)}
                        className="p-1 rounded text-slate-500 hover:text-rose-300 hover:bg-slate-800 cursor-pointer"
                        title="Remove memory"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-slate-200 leading-snug">{node.value}</p>
                  <div className="mt-1.5 flex items-center justify-between font-mono text-[9px] text-slate-500">
                    <span>{node.category}</span>
                    <span>UPD {node.updatedAt}</span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'SYSTEM' && (
          <>
            <div className="rounded-xl border border-sky-400/20 bg-slate-950/75 p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="font-mono text-[10px] text-cyan-300">NEURAL THROUGHPUT</span>
                <span className="font-mono text-[11px] font-semibold text-emerald-300">
                  {telemetryHistory[telemetryHistory.length - 1] ?? 48}% LOAD
                </span>
              </div>
              <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-14 overflow-visible">
                <polyline
                  fill="none"
                  stroke="#22d3ee"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  points={points}
                />
              </svg>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-sky-400/15 bg-slate-950/65 p-2.5">
                <span className="font-mono text-[9px] text-slate-400">CONTEXT WINDOW</span>
                <p className="mt-1 font-display text-sm font-bold text-sky-100">128K / 1M</p>
                <span className="font-mono text-[9px] text-cyan-300">12.8% UTILIZED</span>
              </div>
              <div className="rounded-lg border border-sky-400/15 bg-slate-950/65 p-2.5">
                <span className="font-mono text-[9px] text-slate-400">FIGMA SYNC</span>
                <p className="mt-1 font-display text-sm font-bold text-emerald-300">LINKED</p>
                <span className="font-mono text-[9px] text-slate-400 truncate block">
                  KuRhHU...qS4O5
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/10 p-2.5 flex items-start gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" />
              <div>
                <p className="font-mono text-[10px] font-semibold text-emerald-200">
                  GUARDRAIL MATRIX ACTIVE
                </p>
                <p className="mt-0.5 text-[11px] text-slate-300">
                  Prompt injection shield, external-write gatekeeping, and sandbox isolation verified.
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
