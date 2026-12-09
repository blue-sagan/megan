import { useCallback, useEffect, useRef, useState } from 'react';
import { AgenticStream } from './components/AgenticStream';
import { CommandPalette } from './components/CommandPalette';
import { JarvisOrb } from './components/JarvisOrb';
import { LeftRail } from './components/LeftRail';
import { RightRail } from './components/RightRail';
import { TopBar } from './components/TopBar';
import {
  INITIAL_BROWSER_SESSION,
  INITIAL_GATES,
  INITIAL_MEMORY,
  INITIAL_MESSAGES,
  INITIAL_SUBAGENTS,
  INITIAL_TASKS,
} from './data/initialState';
import type {
  ApprovalGate,
  BrowserSessionFrame,
  ChatMessage,
  CoreState,
  MemoryNode,
  MissionTask,
  OperationalMode,
  SubAgent,
} from './types/megan';
import { jarvisAudio } from './utils/jarvisAudio';

function formatNow(): string {
  return new Date().toTimeString().slice(0, 8);
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function App() {
  const [mode, setMode] = useState<OperationalMode>('SUPERVISED');
  const [coreState, setCoreState] = useState<CoreState>('IDLE');
  const [muted, setMuted] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [inputValue, setInputValue] = useState('');

  const [subAgents, setSubAgents] = useState<SubAgent[]>(INITIAL_SUBAGENTS);
  const [gates, setGates] = useState<ApprovalGate[]>(INITIAL_GATES);
  const [tasks, setTasks] = useState<MissionTask[]>(INITIAL_TASKS);
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES);
  const [browserSession, setBrowserSession] = useState<BrowserSessionFrame>(
    INITIAL_BROWSER_SESSION,
  );
  const [memoryNodes, setMemoryNodes] = useState<MemoryNode[]>(INITIAL_MEMORY);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(INITIAL_SUBAGENTS[0].id);
  const [telemetryHistory, setTelemetryHistory] = useState<number[]>([
    34, 41, 38, 52, 47, 63, 58, 49, 54, 46,
  ]);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const pendingGatesCount = gates.filter((g) => g.status === 'PENDING').length;
  const selectedAgent =
    subAgents.find((a) => a.id === selectedAgentId) ?? subAgents[0];

  // Global Ctrl+K / Cmd+K Command Palette shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Subtle live telemetry heartbeat
  useEffect(() => {
    const interval = setInterval(() => {
      setTelemetryHistory((prev) => {
        const base =
          coreState === 'EXECUTING' ? 74 : coreState === 'REASONING' ? 62 : 42;
        const nextVal = Math.max(
          18,
          Math.min(96, base + Math.round((Math.random() - 0.5) * 18)),
        );
        return [...prev.slice(1), nextVal];
      });
    }, 2600);
    return () => clearInterval(interval);
  }, [coreState]);

  const appendSystemNote = useCallback((content: string) => {
    setMessages((prev) => [
      ...prev,
      {
        id: `sys-${Date.now()}`,
        sender: 'SYSTEM',
        timestamp: formatNow(),
        content,
      },
    ]);
  }, []);

  const handleModeChange = useCallback(
    (nextMode: OperationalMode) => {
      setMode(nextMode);
      if (nextMode === 'LOCKDOWN') {
        jarvisAudio.chimeAlert();
        setCoreState('AWAITING_APPROVAL');
        appendSystemNote('TACTICAL LOCKDOWN ENGAGED — External tool execution halted.');
      } else {
        jarvisAudio.chimeAck();
        setCoreState(pendingGatesCount > 0 && nextMode === 'SUPERVISED' ? 'IDLE' : 'IDLE');
        appendSystemNote(`Operational policy switched to ${nextMode}.`);
      }
    },
    [appendSystemNote, pendingGatesCount],
  );

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      jarvisAudio.muted = next;
      return next;
    });
  }, []);

  const handleRefreshSnapshot = useCallback(() => {
    jarvisAudio.chimeAck();
    const t = formatNow();
    setBrowserSession((prev) => ({
      ...prev,
      logs: [
        ...prev.logs.slice(-4),
        {
          time: t,
          action: 'browse.snapshot',
          detail: `Refreshed ${prev.refs.length} interactive DOM refs`,
        },
      ],
    }));
    appendSystemNote('Browserbase snapshot refreshed for session sess_megan_01.');
  }, [appendSystemNote]);

  const handleResolveGate = useCallback(
    (gateId: string, decision: 'APPROVED' | 'DENIED') => {
      const targetGate = gates.find((g) => g.id === gateId);
      setGates((prev) =>
        prev.map((g) => (g.id === gateId ? { ...g, status: decision } : g)),
      );
      if (decision === 'APPROVED') {
        jarvisAudio.chimeAck();
      } else {
        jarvisAudio.chimeAlert();
      }
      if (targetGate) {
        setMessages((prev) => [
          ...prev,
          {
            id: `megan-gate-${Date.now()}`,
            sender: 'MEGAN',
            timestamp: formatNow(),
            confidence: 99.6,
            content:
              decision === 'APPROVED'
                ? `Authorization confirmed for "${targetGate.title}". Dispatched ${targetGate.tool} to ${targetGate.target}.`
                : `Gate "${targetGate.title}" denied. Action aborted and logged to Sentinel audit trail.`,
            tools:
              decision === 'APPROVED'
                ? [
                    {
                      id: `tool-gate-${Date.now()}`,
                      name: targetGate.tool,
                      status: 'COMPLETED',
                      durationMs: 184,
                      summary: `Executed against ${targetGate.target}`,
                      payload: `{"gateId":"${gateId}","decision":"APPROVED","target":"${targetGate.target}"}`,
                    },
                  ]
                : undefined,
          },
        ]);
      }
    },
    [gates],
  );

  const handleSelectAgent = useCallback((agent: SubAgent) => {
    setSelectedAgentId(agent.id);
    jarvisAudio.playTone(660, 0.06);
  }, []);

  const executeDirective = useCallback(
    (rawText: string) => {
      const directive = rawText.trim();
      if (!directive) return;
      setInputValue('');

      const userMsg: ChatMessage = {
        id: `user-${Date.now()}`,
        sender: 'USER',
        timestamp: formatNow(),
        content: directive,
      };
      setMessages((prev) => [...prev, userMsg]);

      if (directive.toLowerCase() === '/lockdown') {
        handleModeChange(mode === 'LOCKDOWN' ? 'SUPERVISED' : 'LOCKDOWN');
        return;
      }

      if (mode === 'LOCKDOWN') {
        jarvisAudio.chimeAlert();
        setMessages((prev) => [
          ...prev,
          {
            id: `megan-lock-${Date.now()}`,
            sender: 'MEGAN',
            timestamp: formatNow(),
            content:
              'Cannot dispatch sub-agent tools while LOCKDOWN mode is active. Switch to SUPERVISED or AUTONOMOUS to resume execution.',
          },
        ]);
        return;
      }

      jarvisAudio.chimeAck();
      setCoreState('REASONING');

      setTimeout(() => {
        setCoreState('EXECUTING');
      }, 450);

      setTimeout(() => {
        const lower = directive.toLowerCase();
        const nowTime = formatNow();
        let replyText = '';
        let reasoningSteps: string[] = [];
        let tools: ChatMessage['tools'] = [];

        if (lower.startsWith('/briefing')) {
          replyText = `Executive Briefing ready: ${subAgents.length} sub-agents online, ${pendingGatesCount} approval gate(s) pending, and Browserbase session sess_megan_01 live. Recommended next move: review the Figma sync gate or run a Browserbase DOM audit.`;
          reasoningSteps = [
            'Aggregated telemetry from ATLAS-BROWSE, VULCAN-FORGE, HERMES-COMMS, and SENTINEL-GATE',
            `Counted ${pendingGatesCount} unresolved approval gate(s) requiring operator confirmation`,
            'Verified memory vector alignment with active workspace targets',
          ];
          tools = [
            {
              id: `tool-brief-${Date.now()}`,
              name: 'megan.compile_briefing',
              status: 'COMPLETED',
              durationMs: 136,
              summary: 'Synthesized 4 fleet streams & 3 mission tasks',
              payload: `{"agents":4,"pendingGates":${pendingGatesCount},"mode":"${mode}"}`,
            },
          ];
        } else if (lower.startsWith('/browse-audit')) {
          replyText =
            'ATLAS-BROWSE completed an accessibility & DOM snapshot sweep on console.megan.ai. All 4 primary interactive refs (@0-4 through @0-21) are responsive with zero console errors.';
          reasoningSteps = [
            'Attached to Browserbase session sess_megan_01',
            'Captured fresh accessibility tree and verified interactive refs',
            'Confirmed zero blocking overlays or network 4xx/5xx responses',
          ];
          tools = [
            {
              id: `tool-browse-${Date.now()}`,
              name: 'browse.snapshot',
              status: 'COMPLETED',
              durationMs: 248,
              summary: 'Captured 18 DOM nodes • 4 pinned refs verified',
              payload: '{"session":"sess_megan_01","refs":["@0-4","@0-9","@0-14","@0-21"]}',
            },
          ];
          setBrowserSession((prev) => ({
            ...prev,
            logs: [
              ...prev.logs.slice(-4),
              {
                time: nowTime,
                action: 'browse.audit',
                detail: 'Zero console errors • 4 refs verified',
              },
            ],
          }));
        } else if (lower.startsWith('/spawn-swarm')) {
          const newTask: MissionTask = {
            id: `task-${Date.now()}`,
            title: 'Parallel Swarm Synthesis',
            owner: 'ATLAS + VULCAN',
            progress: 42,
            status: 'RUNNING',
            eta: '19s',
          };
          setTasks((prev) => [newTask, ...prev.slice(0, 3)]);
          setSubAgents((prev) =>
            prev.map((a) =>
              a.id === 'agent-atlas' || a.id === 'agent-vulcan'
                ? { ...a, status: 'PROCESSING', load: Math.min(92, a.load + 18) }
                : a,
            ),
          );
          replyText =
            'Swarm deployed: ATLAS-BROWSE and VULCAN-FORGE are executing in parallel workspace shards. Progress is streaming in the Mission Queue.';
          reasoningSteps = [
            'Partitioned directive across Browserbase exploration and Code synthesis lanes',
            'Allocated isolated context shards to prevent ref collisions',
          ];
          tools = [
            {
              id: `tool-swarm-${Date.now()}`,
              name: 'swarm.dispatch',
              status: 'COMPLETED',
              durationMs: 164,
              summary: '2 parallel sub-agents assigned to mission queue',
              payload: '{"workers":["ATLAS-BROWSE","VULCAN-FORGE"],"isolation":"share"}',
            },
          ];
        } else if (lower.startsWith('/diagnostics')) {
          replyText =
            'Deep neural diagnostics passed: 72ms average sub-agent RTT, 12.8% context window utilization, and Sentinel guardrail matrix verified green.';
          reasoningSteps = [
            'Probed memory vector integrity across 4 pinned/active nodes',
            'Validated sandbox boundaries and human-gate enforcement',
          ];
          tools = [
            {
              id: `tool-diag-${Date.now()}`,
              name: 'sentinel.diagnostics',
              status: 'COMPLETED',
              durationMs: 95,
              summary: 'All subsystems nominal • 0 policy violations',
              payload: '{"latencyMs":72,"memoryIntegrity":"OK","guardrails":"ACTIVE"}',
            },
          ];
        } else {
          replyText = `Directive received: "${directive}". I have mapped the request across ${selectedAgent.codename} and updated working context. Tell me if you want me to stage an approval gate or run a Browserbase trace for this target.`;
          reasoningSteps = [
            `Parsed operator intent and routed context to ${selectedAgent.codename}`,
            `Cross-checked ${memoryNodes.length} active memory nodes for constraints`,
            'Prepared tool execution plan compliant with current operational mode',
          ];
          tools = [
            {
              id: `tool-exec-${Date.now()}`,
              name: 'megan.orchestrate',
              status: 'COMPLETED',
              durationMs: 173,
              summary: `Routed via ${selectedAgent.codename} under ${mode} policy`,
              payload: JSON.stringify({
                agent: selectedAgent.codename,
                mode,
                directive,
              }),
            },
          ];
        }

        const meganMsg: ChatMessage = {
          id: `megan-${Date.now()}`,
          sender: 'MEGAN',
          timestamp: nowTime,
          content: replyText,
          confidence: 98.7,
          reasoningSteps,
          tools,
        };

        setMessages((prev) => [...prev, meganMsg]);
        setCoreState('IDLE');
        if (voiceEnabled) {
          jarvisAudio.speak(replyText);
        }
      }, 950);
    },
    [
      handleModeChange,
      memoryNodes.length,
      mode,
      pendingGatesCount,
      selectedAgent.codename,
      subAgents.length,
      voiceEnabled,
    ],
  );

  const handleToggleListen = useCallback(() => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      setCoreState('IDLE');
      return;
    }

    jarvisAudio.chimeListen();
    const SpeechRecCtor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike })
        .webkitSpeechRecognition;

    if (!SpeechRecCtor) {
      setIsListening(true);
      setCoreState('LISTENING');
      setTimeout(() => {
        setIsListening(false);
        executeDirective('/briefing');
      }, 1300);
      return;
    }

    try {
      const rec = new SpeechRecCtor();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript ?? '';
        setIsListening(false);
        setCoreState('IDLE');
        if (transcript.trim()) {
          executeDirective(transcript);
        }
      };
      rec.onerror = () => {
        setIsListening(false);
        setCoreState('IDLE');
        appendSystemNote(
          'Microphone capture unavailable in this browser context — use text or slash directives.',
        );
      };
      rec.onend = () => {
        setIsListening(false);
      };
      recognitionRef.current = rec;
      setIsListening(true);
      setCoreState('LISTENING');
      rec.start();
    } catch {
      setIsListening(false);
      setCoreState('IDLE');
    }
  }, [appendSystemNote, executeDirective, isListening]);

  return (
    <div className="hud-backdrop flex h-screen w-screen flex-col gap-3 p-3 overflow-hidden max-[1120px]:h-auto max-[1120px]:min-h-screen max-[1120px]:overflow-visible">
      <TopBar
        mode={mode}
        coreState={coreState}
        muted={muted}
        voiceEnabled={voiceEnabled}
        pendingGatesCount={pendingGatesCount}
        onModeChange={handleModeChange}
        onToggleMute={handleToggleMute}
        onToggleVoiceReply={() => setVoiceEnabled((v) => !v)}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      <main className="grid flex-1 min-h-0 gap-3 grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)_320px]">
        <LeftRail
          subAgents={subAgents}
          gates={gates}
          tasks={tasks}
          selectedAgentId={selectedAgent.id}
          onSelectAgent={handleSelectAgent}
          onResolveGate={handleResolveGate}
        />

        <div className="flex flex-col gap-3 min-h-0">
          <JarvisOrb
            coreState={coreState}
            mode={mode}
            isListening={isListening}
            onToggleListen={handleToggleListen}
            onQuickPulse={executeDirective}
          />

          <AgenticStream
            messages={messages}
            coreState={coreState}
            isListening={isListening}
            inputValue={inputValue}
            onInputChange={setInputValue}
            onSubmit={executeDirective}
            onToggleListen={handleToggleListen}
          />
        </div>

        <RightRail
          browserSession={browserSession}
          memoryNodes={memoryNodes}
          selectedAgent={selectedAgent}
          telemetryHistory={telemetryHistory}
          onRefreshSnapshot={handleRefreshSnapshot}
          onTogglePinMemory={(id) =>
            setMemoryNodes((prev) =>
              prev.map((m) => (m.id === id ? { ...m, pinned: !m.pinned } : m)),
            )
          }
          onAddMemory={(key, value) =>
            setMemoryNodes((prev) => [
              {
                id: `mem-${Date.now()}`,
                key,
                value,
                category: 'CONTEXT',
                pinned: true,
                updatedAt: formatNow().slice(0, 5),
              },
              ...prev,
            ])
          }
          onRemoveMemory={(id) =>
            setMemoryNodes((prev) => prev.filter((m) => m.id !== id))
          }
        />
      </main>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onExecuteCommand={executeDirective}
        onSetMode={handleModeChange}
      />
    </div>
  );
}

export default App;
