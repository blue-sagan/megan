export type CoreState = 'IDLE' | 'LISTENING' | 'REASONING' | 'EXECUTING' | 'AWAITING_APPROVAL';

export type OperationalMode = 'AUTONOMOUS' | 'SUPERVISED' | 'STANDBY' | 'LOCKDOWN';

export interface SubAgent {
  id: string;
  codename: string;
  role: string;
  status: 'ACTIVE' | 'STANDBY' | 'PROCESSING' | 'ALERT';
  currentTask: string;
  load: number;
  latencyMs: number;
  toolCount: number;
}

export interface ApprovalGate {
  id: string;
  agentCodename: string;
  title: string;
  description: string;
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  tool: string;
  target: string;
  timestamp: string;
  status: 'PENDING' | 'APPROVED' | 'DENIED';
}

export interface ToolInvocation {
  id: string;
  name: string;
  status: 'RUNNING' | 'COMPLETED' | 'BLOCKED';
  durationMs: number;
  summary: string;
  payload: string;
}

export interface ChatAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface PendingAction {
  id: string;
  tool_slug: string;
  description: string;
  arguments: Record<string, unknown>;
  expires_at: string;
  status?: string;
  result?: unknown;
  task_id?: string;
}

export interface ChatMessage {
  id: string;
  sender: 'USER' | 'MEGAN' | 'SYSTEM';
  timestamp: string;
  content: string;
  reasoningSteps?: string[];
  tools?: ToolInvocation[];
  confidence?: number;
  routing?: string;
  appliedSkills?: string[];
  appliedMemories?: Array<{id:string;category:string;content:string}>;
  contextSummary?: string;
  pendingActions?: PendingAction[];
  deliveryStatus?: 'queued' | 'sent';
  isPinned?: boolean;
  attachments?: ChatAttachment[];
}

export interface BrowserSessionFrame {
  sessionId: string;
  url: string;
  title: string;
  status: 'LIVE' | 'PAUSED' | 'IDLE';
  refs: { ref: string; label: string; kind: string }[];
  logs: { time: string; action: string; detail: string }[];
}

export interface MemoryNode {
  id: string;
  key: string;
  value: string;
  category: 'DIRECTIVE' | 'PREFERENCE' | 'CONTEXT' | 'CREDENTIAL';
  pinned: boolean;
  updatedAt: string;
}

export interface MissionTask {
  id: string;
  title: string;
  owner: string;
  progress: number;
  status: 'RUNNING' | 'QUEUED' | 'DONE' | 'GATE';
  eta: string;
}
