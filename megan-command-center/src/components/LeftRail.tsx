import {
  Bot,
  Check,
  Clock,
  Globe,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import type { ApprovalGate, MissionTask, SubAgent } from '../types/megan';

interface LeftRailProps {
  subAgents: SubAgent[];
  gates: ApprovalGate[];
  tasks: MissionTask[];
  selectedAgentId: string;
  onSelectAgent: (agent: SubAgent) => void;
  onResolveGate: (gateId: string, decision: 'APPROVED' | 'DENIED') => void;
}

const STATUS_BADGE: Record<SubAgent['status'], string> = {
  ACTIVE: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300',
  PROCESSING: 'border-cyan-400/40 bg-cyan-500/15 text-cyan-300',
  STANDBY: 'border-slate-600/60 bg-slate-800/70 text-slate-300',
  ALERT: 'border-amber-400/45 bg-amber-500/15 text-amber-300',
};

const RISK_COLOR: Record<ApprovalGate['risk'], string> = {
  LOW: 'text-emerald-300 border-emerald-400/30 bg-emerald-500/10',
  MEDIUM: 'text-amber-300 border-amber-400/35 bg-amber-500/10',
  HIGH: 'text-rose-300 border-rose-400/40 bg-rose-500/15',
};

export function LeftRail({
  subAgents,
  gates,
  tasks,
  selectedAgentId,
  onSelectAgent,
  onResolveGate,
}: LeftRailProps) {
  const pendingGates = gates.filter((g) => g.status === 'PENDING');

  return (
    <aside className="flex flex-col gap-3 min-h-0 overflow-y-auto hud-scroll pr-0.5">
      {/* Sub-Agent Fleet */}
      <div className="hud-panel rounded-xl p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-cyan-300" />
            <h2 className="font-display text-xs font-semibold tracking-[0.12em] text-sky-100">
              AGENTIC FLEET
            </h2>
          </div>
          <span className="font-mono text-[10px] text-cyan-300">{subAgents.length} ONLINE</span>
        </div>

        <div className="space-y-2">
          {subAgents.map((agent) => {
            const selected = agent.id === selectedAgentId;
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => onSelectAgent(agent)}
                className={`w-full text-left rounded-lg border p-2.5 transition cursor-pointer ${
                  selected
                    ? 'border-cyan-400/55 bg-sky-500/12 shadow-[0_0_16px_rgba(34,211,238,0.12)]'
                    : 'border-sky-400/15 bg-slate-950/55 hover:border-sky-400/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {agent.codename.includes('BROWSE') ? (
                      <Globe className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                    ) : (
                      <Terminal className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                    )}
                    <span className="font-mono text-[11px] font-semibold text-sky-100 truncate">
                      {agent.codename}
                    </span>
                  </div>
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono text-[9px] ${STATUS_BADGE[agent.status]}`}
                  >
                    {agent.status}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400 line-clamp-1">{agent.currentTask}</p>
                <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-slate-400">
                  <span>LOAD {agent.load}%</span>
                  <span>{agent.latencyMs}ms</span>
                </div>
                <div className="mt-1 h-1 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-sky-500 transition-all"
                    style={{ width: `${agent.load}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Approval Gates */}
      <div className="hud-panel rounded-xl p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-300" />
            <h2 className="font-display text-xs font-semibold tracking-[0.12em] text-sky-100">
              APPROVAL GATES
            </h2>
          </div>
          <span className="font-mono text-[10px] text-amber-300">
            {pendingGates.length} PENDING
          </span>
        </div>

        {gates.length === 0 ? (
          <p className="text-xs text-slate-400">No approval gates queued.</p>
        ) : (
          <div className="space-y-2">
            {gates.map((gate) => (
              <div
                key={gate.id}
                className="rounded-lg border border-sky-400/15 bg-slate-950/65 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-cyan-300">
                    {gate.agentCodename}
                  </span>
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono text-[9px] ${RISK_COLOR[gate.risk]}`}
                  >
                    {gate.risk} RISK
                  </span>
                </div>
                <p className="mt-1 text-xs font-medium text-slate-100">{gate.title}</p>
                <p className="mt-0.5 text-[11px] text-slate-400 leading-snug">
                  {gate.description}
                </p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="font-mono text-[9px] text-slate-500 truncate">{gate.tool}</span>
                  {gate.status === 'PENDING' ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onResolveGate(gate.id, 'APPROVED')}
                        className="flex items-center gap-1 rounded border border-emerald-400/45 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-200 hover:bg-emerald-500/30 transition cursor-pointer"
                      >
                        <Check className="h-3 w-3" />
                        ALLOW
                      </button>
                      <button
                        type="button"
                        onClick={() => onResolveGate(gate.id, 'DENIED')}
                        className="flex items-center gap-1 rounded border border-rose-400/40 bg-rose-500/10 px-2 py-0.5 font-mono text-[10px] text-rose-200 hover:bg-rose-500/25 transition cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                        DENY
                      </button>
                    </div>
                  ) : (
                    <span
                      className={`font-mono text-[10px] ${
                        gate.status === 'APPROVED' ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {gate.status}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Mission Queue */}
      <div className="hud-panel rounded-xl p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-sky-300" />
            <h2 className="font-display text-xs font-semibold tracking-[0.12em] text-sky-100">
              MISSION QUEUE
            </h2>
          </div>
          <span className="font-mono text-[10px] text-slate-400">{tasks.length} TASKS</span>
        </div>

        <div className="space-y-2">
          {tasks.map((task) => (
            <div
              key={task.id}
              className="rounded-lg border border-sky-400/10 bg-slate-950/55 px-2.5 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-200 truncate">
                  {task.title}
                </span>
                <span className="font-mono text-[10px] text-cyan-300 shrink-0">{task.eta}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <div className="h-1 flex-1 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      task.status === 'DONE'
                        ? 'bg-emerald-400'
                        : task.status === 'GATE'
                          ? 'bg-amber-400'
                          : 'bg-cyan-400'
                    }`}
                    style={{ width: `${task.progress}%` }}
                  />
                </div>
                <span className="font-mono text-[9px] text-slate-400">{task.progress}%</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
