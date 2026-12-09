import type {
  ApprovalGate,
  BrowserSessionFrame,
  ChatMessage,
  MemoryNode,
  MissionTask,
  SubAgent,
} from '../types/megan';

export const INITIAL_SUBAGENTS: SubAgent[] = [
  {
    id: 'agent-atlas',
    codename: 'ATLAS-BROWSE',
    role: 'Browserbase Cloud Navigator',
    status: 'ACTIVE',
    currentTask: 'Monitoring live DOM snapshots & verifying target workflows',
    load: 42,
    latencyMs: 118,
    toolCount: 6,
  },
  {
    id: 'agent-vulcan',
    codename: 'VULCAN-FORGE',
    role: 'Code & Deployment Synthesis',
    status: 'PROCESSING',
    currentTask: 'Indexing workspace diffs & running type diagnostics',
    load: 68,
    latencyMs: 84,
    toolCount: 9,
  },
  {
    id: 'agent-hermes',
    codename: 'HERMES-COMMS',
    role: 'Executive Triage & Scheduling',
    status: 'STANDBY',
    currentTask: 'Awaiting briefing dispatch for priority inbox items',
    load: 14,
    latencyMs: 62,
    toolCount: 4,
  },
  {
    id: 'agent-sentinel',
    codename: 'SENTINEL-GATE',
    role: 'Policy, Auth & Guardrail Audit',
    status: 'ALERT',
    currentTask: 'Holding 2 external actions for human confirmation',
    load: 29,
    latencyMs: 41,
    toolCount: 5,
  },
];

export const INITIAL_GATES: ApprovalGate[] = [
  {
    id: 'gate-1',
    agentCodename: 'ATLAS-BROWSE',
    title: 'Publish Figma Frame & Sync Tokens',
    description: 'Push updated command-center HUD tokens to Figma design file KuRhHUBR68y8zoARSqS4O5.',
    risk: 'MEDIUM',
    tool: 'figma.use_figma',
    target: 'KuRhHUBR68y8zoARSqS4O5',
    timestamp: '01:12:40',
    status: 'PENDING',
  },
  {
    id: 'gate-2',
    agentCodename: 'HERMES-COMMS',
    title: 'Dispatch Executive Morning Brief',
    description: 'Send compiled engineering & calendar readiness summary to #ops-command.',
    risk: 'HIGH',
    tool: 'comms.dispatch_digest',
    target: 'Slack // #ops-command',
    timestamp: '01:14:05',
    status: 'PENDING',
  },
];

export const INITIAL_TASKS: MissionTask[] = [
  {
    id: 'task-1',
    title: 'Browserbase DOM Telemetry Sync',
    owner: 'ATLAS-BROWSE',
    progress: 78,
    status: 'RUNNING',
    eta: '14s',
  },
  {
    id: 'task-2',
    title: 'Neural Memory Vector Compaction',
    owner: 'MEGAN-CORE',
    progress: 100,
    status: 'DONE',
    eta: '0s',
  },
  {
    id: 'task-3',
    title: 'Design Token Audit & Export',
    owner: 'VULCAN-FORGE',
    progress: 55,
    status: 'GATE',
    eta: 'Awaiting',
  },
];

export const INITIAL_MESSAGES: ChatMessage[] = [
  {
    id: 'msg-sys-1',
    sender: 'SYSTEM',
    timestamp: '01:10:00',
    content: 'M.E.G.A.N. CORE v4.2 initialized. Neural link calibrated. 4 sub-agents online.',
  },
  {
    id: 'msg-megan-1',
    sender: 'MEGAN',
    timestamp: '01:11:18',
    content:
      'Good evening. All command subsystems are nominal. Browserbase remote driver is staged, Figma link `KuRhHUBR68y8zoARSqS4O5` is registered, and two approval gates are awaiting your sign-off. Speak a directive or enter a `/` command below.',
    confidence: 99.2,
    reasoningSteps: [
      'Verified telemetry heartbeat across 4 active sub-agents (avg latency 76ms)',
      'Indexed 2 pending human-in-the-loop approval gates under SUPERVISED policy',
      'Prepared voice & slash-command pipeline for direct orchestration',
    ],
    tools: [
      {
        id: 'tool-init-1',
        name: 'system.telemetry_sweep',
        status: 'COMPLETED',
        durationMs: 142,
        summary: '4/4 sub-agents nominal • 0 critical faults',
        payload:
          '{"cluster":"megan-prime","agentsOnline":4,"memoryNodes":6,"policy":"SUPERVISED"}',
      },
      {
        id: 'tool-init-2',
        name: 'browse.session_probe',
        status: 'COMPLETED',
        durationMs: 215,
        summary: 'Session sess_megan_01 attached • snapshot refs ready',
        payload:
          '{"session":"sess_megan_01","viewport":"1440x900","refsCount":18,"status":"LIVE"}',
      },
    ],
  },
];

export const INITIAL_BROWSER_SESSION: BrowserSessionFrame = {
  sessionId: 'sess_megan_01',
  url: 'https://console.megan.ai/ops/telemetry',
  title: 'Browserbase Cloud Session // Live Snapshot',
  status: 'LIVE',
  refs: [
    { ref: '@0-4', label: 'Primary Command Input', kind: 'textbox' },
    { ref: '@0-9', label: 'Deploy Staging Pipeline', kind: 'button' },
    { ref: '@0-14', label: 'Verify Figma Sync Token', kind: 'button' },
    { ref: '@0-21', label: 'Export Telemetry JSON', kind: 'link' },
  ],
  logs: [
    { time: '01:11:02', action: 'browse.open', detail: 'Attached cloud session sess_megan_01' },
    { time: '01:11:09', action: 'browse.snapshot', detail: 'Captured 18 interactive DOM refs' },
    { time: '01:12:41', action: 'browse.wait', detail: 'Idle-watching network & console events' },
  ],
};

export const INITIAL_MEMORY: MemoryNode[] = [
  {
    id: 'mem-1',
    key: 'Assistant Persona',
    value: 'MEGAN — Modular Executive Generalist & Autonomous Navigator',
    category: 'CONTEXT',
    pinned: true,
    updatedAt: '01:10',
  },
  {
    id: 'mem-2',
    key: 'Execution Policy',
    value: 'Require human gate on external writes, deploys, and outbound comms',
    category: 'DIRECTIVE',
    pinned: true,
    updatedAt: '01:10',
  },
  {
    id: 'mem-3',
    key: 'Figma File Target',
    value: 'KuRhHUBR68y8zoARSqS4O5 (MEGAN Command Center)',
    category: 'CONTEXT',
    pinned: false,
    updatedAt: '01:12',
  },
  {
    id: 'mem-4',
    key: 'Voice Synthesis',
    value: 'Concise Jarvis-style tactical readout, low-verbosity confirmations',
    category: 'PREFERENCE',
    pinned: false,
    updatedAt: '01:11',
  },
];

export const SLASH_COMMANDS = [
  {
    cmd: '/briefing',
    label: 'Executive System Briefing',
    desc: 'Synthesize fleet status, pending gates & operational readiness',
  },
  {
    cmd: '/browse-audit',
    label: 'Run Browserbase DOM Audit',
    desc: 'Capture fresh accessibility snapshot & inspect interactive refs',
  },
  {
    cmd: '/spawn-swarm',
    label: 'Deploy Multi-Agent Swarm',
    desc: 'Spin up parallel research + build sub-agents on a target task',
  },
  {
    cmd: '/diagnostics',
    label: 'Deep Neural Diagnostics',
    desc: 'Sweep latency, memory vectors, and guardrail policies',
  },
  {
    cmd: '/lockdown',
    label: 'Toggle Tactical Lockdown',
    desc: 'Freeze all external tool executions immediately',
  },
];
