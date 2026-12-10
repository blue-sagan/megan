import { useCallback, useEffect, useRef, useState } from 'react';
import { AgenticStream } from './components/AgenticStream';
import { AgentWorkspacePanel, type AgentProject, type AgentRoutine } from './components/AgentWorkspacePanel';
import { VideoStudioPanel, type VideoJob } from './components/VideoStudioPanel';
import { CommandPalette } from './components/CommandPalette';
import { ExecutionCenter, type ExecutionJob, type ExecutionDevice, type McpServer } from './components/ExecutionCenter';
import { JarvisOrb } from './components/JarvisOrb';
import { LeftRail } from './components/LeftRail';
import { RightRail, type RightRailTab } from './components/RightRail';
import { TopBar } from './components/TopBar';
import type { ChatAttachment, ChatMessage, CoreState, OperationalMode } from './types/megan';
import { jarvisAudio, type VoiceEngineStatus } from './utils/jarvisAudio';
import { DEFAULT_JARVIS_VOICE, normalizeJarvisVoice, type KokoroBritishVoiceId } from './utils/jarvisVoiceProfile.js';
import { clearOfflineSnapshot, enqueueOfflineMessage, readOfflineSnapshot, removeOfflineMessage, saveOfflineConversation, writeOfflineSnapshot } from './utils/offlineStore';
import { readVoiceReplyPreference, writeVoiceReplyPreference, readMicrophonePreference, writeMicrophonePreference, readJarvisVoicePreference, writeJarvisVoicePreference } from './utils/voicePreferences.js';

type Provider = { provider: string; display_name: string; protocol: string; key_hint?: string; base_url?: string; model_profiles?: Record<string,string>; last_used_at?: string | null };
type WorkspaceView = 'companion'|'projects'|'routines'|'skills'|'video'|'models'|'memory'|'apps';
type ModelOption = { id: string; label: string; provider: string; profile: string };
type ModelPreferences = { default_model_id: string; profile_models: { fast: string; reasoning: string; coding: string; vision: string }; fallback_models: string[] };
const EMPTY_MODEL_PREFERENCES: ModelPreferences = { default_model_id: 'auto', profile_models: { fast: 'auto', reasoning: 'auto', coding: 'auto', vision: 'auto' }, fallback_models: [] };
type Skill = { id: string; name: string; description?: string; source_url?: string; enabled: boolean };
type SkillPreview = {name:string;description:string;source_url:string;markdown:string;findings:string[];safe_to_import:boolean};
type Thread = { id: string; title: string; updated_at: string; is_pinned?: boolean; folder_name?: string | null };
type Memory = { id: string; content: string; category: string; importance: number; is_active?: boolean; created_at: string };
type ConnectedApp = { id: string; alias: string; toolkit: string; status: string; policy?: 'ask_all'|'ask_write'|'auto' };
type Toolkit = { slug: string; name: string; description?: string };
type ProviderInput = { provider: string; display_name: string; protocol: string; base_url: string; api_key: string };
type PendingChatFile = { id: string; file: File; previewDataUrl?: string };
type ChatStorageUsage = { used_bytes: number; quota_bytes: number; available_bytes: number };
const CHAT_FILE_MAX_BYTES = 70 * 1024 * 1024;
const CHAT_FILE_PART_BYTES = 16 * 1024 * 1024;
const CHAT_IMAGE_PREVIEW_MAX_BYTES = 4 * 1024 * 1024;
function readFilePreview(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Megan could not read this image.'));
    reader.onerror = () => reject(new Error('Megan could not read this image.'));
    reader.readAsDataURL(file);
  });
}
function displayFileSize(bytes: number): string {
  const value = Math.max(0, Number(bytes) || 0);
  return value < 1024 * 1024 ? (value / 1024).toFixed(0) + ' KB' : (value / (1024 * 1024)).toFixed(2) + ' MB';
}
type Health = { ok?: boolean; version?: string; services?: Record<string,boolean> };
type UsageSummary = { input_tokens:number; output_tokens:number; total_tokens:number; events:number; monthly_token_budget:number|null; by_provider:Array<{provider:string;input_tokens:number;output_tokens:number;total_tokens:number}> };
const EMPTY_USAGE_SUMMARY:UsageSummary={input_tokens:0,output_tokens:0,total_tokens:0,events:0,monthly_token_budget:null,by_provider:[]};
type MessagePayload = { type: string; accessToken?: string | null; user?: { id?: string; email?: string } };

declare global { interface Window { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike; } }
interface SpeechRecognitionLike {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event?: { error?: string }) => void) | null; onend: (() => void) | null;
  start: () => void; stop: () => void;
}
let sessionToken = '';
function shouldUseAgentMode(text:string):boolean {
  const value=String(text||"").trim().toLowerCase();
  if(!value)return false;
  const multiStep=/\\b(first|second|then|after that|before that|finally|step \\d|next,? (?:also|please)|and then)\\b/.test(value);
  const action=/\\b(build|create|make|send|schedule|book|deploy|implement|fix|debug|test|write|edit|update|delete|publish|research|investigate|compare|analy[sz]e|search|generate|upload|download|configure|connect|run|install|migrate|refactor|summari[sz]e|prepare)\\b/.test(value);
  const toolCue=/\\b(email|gmail|calendar|slack|github|drive|cloudflare|supabase|browser|website|image|video|file|repository|database|server|app|api|spreadsheet|document|report|project|code|script)\\b/.test(value);
  return multiStep || (action && toolCue) || (action && value.length > 240);
}

async function streamAgentRun(payload: {goal:string;project_id:string|null;conversation_id:string|null;messages:Array<{role:string;content:any}>}, onEvent:(event:any)=>void) {
  if (!sessionToken) throw new Error("Your Megan session is not ready. Refresh the workspace.");
  const response = await fetch("/api/agent/runs", {
    method: "POST",
    headers: { authorization: "Bearer " + sessionToken, "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(payload),
    cache: "no-store"
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "Megan could not start the agent run.");
  }
  if (!response.body) throw new Error("The browser did not expose the agent event stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: any = null;
  const consume = (block:string) => {
    for (const line of block.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const raw = line.slice(5).trim();
      if (!raw) continue;
      let event:any;
      try { event = JSON.parse(raw); } catch { continue; }
      onEvent(event);
      if (event.type === "agent_result") result = event;
      if (event.type === "agent_error") throw new Error(String(event.message || "The agent run failed."));
    }
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() || "";
    for (const block of blocks) consume(block);
  }
  buffer += decoder.decode();
  if (buffer.trim()) consume(buffer);
  if (!result) throw new Error("The agent event stream ended without a final result.");
  return result;
}

async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  if (!sessionToken) throw new Error('Your Megan session is not ready. Refresh the workspace.');
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', 'Bearer ' + sessionToken);
  if (typeof options.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...options, headers, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Megan could not complete that request.');
  return data as T;
}
function nowTime() { return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
function toMessage(row: any): ChatMessage {
  return {
    id: String(row.id),
    sender: row.role === 'user' ? 'USER' : 'MEGAN',
    timestamp: new Date(row.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    content: String(row.content || ''),
    routing: row.model ? String(row.model) : undefined,
    isPinned: Boolean(row.is_pinned),
    attachments: Array.isArray(row.attachments) ? row.attachments.map((item: any) => ({
      id: String(item.id),
      fileName: String(item.fileName || item.file_name || 'Attachment'),
      mimeType: String(item.mimeType || item.mime_type || 'application/octet-stream'),
      sizeBytes: Number(item.sizeBytes ?? item.size_bytes ?? 0)
    })) : []
  };
}
function App() {
  const [tokenReady, setTokenReady] = useState(false);
  const [sessionRevision, setSessionRevision] = useState(0);
  const sessionRevisionRef = useRef(0);
  const [userEmail, setUserEmail] = useState('');
  const [accountId, setAccountId] = useState('');
  const accountIdRef = useRef('');
  const [offlineQueue, setOfflineQueue] = useState<Array<{id:string;text:string;conversationId:string|null;createdAt:string}>>([]);
  const [isOffline, setIsOffline] = useState(typeof navigator !== 'undefined' ? !navigator.onLine : false);
  const [coreState, setCoreState] = useState<CoreState>('IDLE');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [speechRate,setSpeechRate]=useState(0.94);
  const [speechPitch,setSpeechPitch]=useState(0.9);
  const [voiceProfile, setVoiceProfile] = useState<KokoroBritishVoiceId>(DEFAULT_JARVIS_VOICE);
  const [voiceEngineStatus, setVoiceEngineStatus] = useState<VoiceEngineStatus>('idle');
  const voicePreferenceUserIdRef = useRef('');
  const [muted, setMuted] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [micEnabled, setMicEnabled] = useState(true);
  const micEnabledRef = useRef(true);
  const micBlockedRef = useRef(false);
  const pauseForSpeechRef = useRef(false);
  const micRestartTimerRef = useRef<number | null>(null);
  const startListeningRef = useRef<() => void>(() => {});
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [rightRailTab, setRightRailTab] = useState<RightRailTab>('SETUP');
  const [memorySearch,setMemorySearch]=useState('');
  const [inputValue, setInputValue] = useState('');
  const [pendingFiles, setPendingFiles] = useState<PendingChatFile[]>([]);
  const [storageUsage, setStorageUsage] = useState<ChatStorageUsage>({
    used_bytes: 0, quota_bytes: CHAT_FILE_MAX_BYTES, available_bytes: CHAT_FILE_MAX_BYTES
  });
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [history, setHistory] = useState<Array<{role:'user'|'assistant';content:any;id?:string;is_pinned?:boolean}>>([]);
  const [currentThreadId, setCurrentThreadId] = useState<string | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('companion');
  const [projects, setProjects] = useState<AgentProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string|null>(null);
  const [routines, setRoutines] = useState<AgentRoutine[]>([]);
  const [videoJobs, setVideoJobs] = useState<VideoJob[]>([]);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [models, setModels] = useState<ModelOption[]>([{ id: 'auto', label: 'Megan chooses automatically', provider: 'auto', profile: 'auto' }]);
  const [selectedModel, setSelectedModel] = useState('auto');
  const [modelPreferences, setModelPreferences] = useState<ModelPreferences>(EMPTY_MODEL_PREFERENCES);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [apps, setApps] = useState<ConnectedApp[]>([]);
  const [composioConfigured, setComposioConfigured] = useState(false);
  const [health, setHealth] = useState<Health>({});
  const [usageSummary, setUsageSummary] = useState<UsageSummary>(EMPTY_USAGE_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [executionOpen, setExecutionOpen] = useState(false);
  const [executionJobs, setExecutionJobs] = useState<ExecutionJob[]>([]);
  const [executionDevices, setExecutionDevices] = useState<ExecutionDevice[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServer[]>([]);
  const [deviceToken, setDeviceToken] = useState('');
  const [executionBusy, setExecutionBusy] = useState(false);
  const [executionError, setExecutionError] = useState('');
  const [agentMode, setAgentMode] = useState(false);
  const [agentStatus, setAgentStatus] = useState('');
  const [agentRunId, setAgentRunId] = useState('');
  const [agentPlan, setAgentPlan] = useState<Array<{id:string;title:string;assignedProfile:string}>>([]);
  const [agentSteps, setAgentSteps] = useState<Array<{stepId:string;index:number;title:string;status:string;result?:string}>>([]);
  const [agentRouting, setAgentRouting] = useState<{provider:string;modelId:string;taskProfile:string;isFallback:boolean;fallbackReason?:string|null}|null>(null);
  const [agentLiveText, setAgentLiveText] = useState("");
  const [agentApproval, setAgentApproval] = useState<{id:string;app_slug:string;action_name:string;risk_summary:string;expires_at:string}|null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const refreshStorageUsage = useCallback(async () => {
    const requestRevision = sessionRevisionRef.current;
    try {
      const result = await api<ChatStorageUsage>('/api/chat-files/usage');
      if (requestRevision === sessionRevisionRef.current) {
        setStorageUsage({
          used_bytes: Number(result.used_bytes) || 0,
          quota_bytes: Number(result.quota_bytes) || CHAT_FILE_MAX_BYTES,
          available_bytes: Number(result.available_bytes) || 0
        });
      }
    } catch { /* Keep the last known usage value during a temporary network issue. */ }
  }, []);

  const loadDashboard = useCallback(async () => {
    const requestRevision = sessionRevisionRef.current;
    setLoading(true);
    const results = await Promise.allSettled([
      api<{data:Provider[]}>('/api/providers'),
      api<{data:ModelOption[];errors?:any[]}>('/api/models'),
      api<{data:Skill[]}>('/api/skills'),
      api<{data:Thread[]}>('/api/threads'),
      api<{data:Memory[]}>('/api/memory'),
      api<{configured:boolean}>('/api/composio/status'),
      fetch('/api/health',{cache:'no-store',signal:AbortSignal.timeout(10000)}).then(r=>{if(!r.ok)throw new Error('Health endpoint returned '+r.status);return r.json();}),
      api<{data:ExecutionJob[]}>('/api/executions'),
      api<{data:ExecutionDevice[]}>('/api/devices'),
      api<{data:McpServer[]}>('/api/mcp/servers'),
      api<{data:ModelPreferences}>('/api/model-preferences'),
      api<{data:UsageSummary}>('/api/usage/summary'),
      api<{data:{speech_rate:number;speech_pitch:number;auto_speak:boolean}}>('/api/voice-preferences'),
      api<{data:AgentProject[]}>('/api/projects'),
      api<{data:AgentRoutine[]}>('/api/routines'),
      api<{data:VideoJob[]}>('/api/video/jobs'),
      api<{data:Array<{app_slug:string;policy_mode:'ask_all'|'ask_write'|'auto'}>}>('/api/app-action-policies'),
      api<{data:Array<{id:string;app_slug:string;action_name:string;risk_summary:string;expires_at:string}>}>('/api/tools/pending')
    ]);
    if (requestRevision !== sessionRevisionRef.current) return;
    if (results[0].status === 'fulfilled') setProviders(results[0].value.data || []);
    if (results[1].status === 'fulfilled') {
      const available = results[1].value.data || [{id:'auto',label:'Megan chooses automatically',provider:'auto',profile:'auto'}];
      setModels(available);
      setSelectedModel(current => available.some(model => model.id === current) ? current : 'auto');
    }
    if (results[2].status === 'fulfilled') setSkills(results[2].value.data || []);
    const offlineSnapshot=readOfflineSnapshot(accountIdRef.current);
    if (results[3].status === 'fulfilled') { const next=results[3].value.data||[];setThreads(next);writeOfflineSnapshot(accountIdRef.current,{threads:next}); } else setThreads(offlineSnapshot.threads);
    if (results[4].status === 'fulfilled') { const next=results[4].value.data||[];setMemories(next);writeOfflineSnapshot(accountIdRef.current,{memories:next}); } else setMemories(offlineSnapshot.memories);
    if (results[5].status === 'fulfilled') setComposioConfigured(Boolean(results[5].value.configured));
    else setComposioConfigured(false);
    if (results[5].status === 'fulfilled' && results[5].value.configured) {
      try {
        const [linked, policies] = await Promise.all([
          api<{data:ConnectedApp[]}>('/api/composio/accounts'),
          results[16].status === 'fulfilled' ? Promise.resolve(results[16].value) : api<{data:Array<{app_slug:string;policy_mode:'ask_all'|'ask_write'|'auto'}>}>('/api/app-action-policies')
        ]);
        if (requestRevision !== sessionRevisionRef.current) return;
        const policyByApp = new Map<string,'ask_all'|'ask_write'|'auto'>((policies.data || []).map(item=>[item.app_slug.toLowerCase(),item.policy_mode] as const));
        setApps((linked.data || []).map(item=>({...item,policy:policyByApp.get(item.toolkit.toLowerCase())||'ask_write'})));
      } catch { if (requestRevision === sessionRevisionRef.current) setApps([]); }
    } else setApps([]);
    if (requestRevision !== sessionRevisionRef.current) return;
    if (results[6].status === 'fulfilled') setHealth(results[6].value); else setHealth({ok:false,services:{api:false}});
    if (results[7].status === 'fulfilled') setExecutionJobs(results[7].value.data || []);
    if (results[8].status === 'fulfilled') setExecutionDevices(results[8].value.data || []);
    if (results[9].status === 'fulfilled') setMcpServers(results[9].value.data || []);
    if (results[10].status === 'fulfilled') setModelPreferences(results[10].value.data || EMPTY_MODEL_PREFERENCES);
    if (results[11].status === 'fulfilled') setUsageSummary(results[11].value.data || EMPTY_USAGE_SUMMARY);
    if (results[13].status === 'fulfilled') {
      const nextProjects = results[13].value.data || [];
      setProjects(nextProjects);
      setSelectedProjectId(current => current && nextProjects.some(project=>project.id===current) ? current : null);
    }
    if (results[14].status === 'fulfilled') setRoutines(results[14].value.data || []);
    if (results[15].status === 'fulfilled') setVideoJobs(results[15].value.data || []);
    if (results[17].status === 'fulfilled') {
      const pending = results[17].value.data?.[0];
      setAgentApproval(pending ? {id:pending.id,app_slug:pending.app_slug,action_name:pending.action_name,risk_summary:pending.risk_summary,expires_at:pending.expires_at} : null);
      if (pending) setAgentStatus('AWAITING YOUR APPROVAL');
    }
    if (results[12].status === 'fulfilled') {
      const voice=results[12].value.data;
      setSpeechRate(voice.speech_rate);setSpeechPitch(voice.speech_pitch);jarvisAudio.setSpeechSettings(voice.speech_rate,voice.speech_pitch);setVoiceEnabled(voice.auto_speak);
      writeVoiceReplyPreference(voicePreferenceUserIdRef.current,voice.auto_speak);
    }
    setLoading(false);
  }, []);

  const refreshVideoJobs = useCallback(async () => {
    const first = await api<{data:VideoJob[]}>('/api/video/jobs');
    const jobs = first.data || [];
    setVideoJobs(jobs);
    const active = jobs.filter(job => ["queued","pending","running","processing","unknown"].includes(String(job.status||"").toLowerCase()) && job.external_job_id);
    if (active.length) {
      await Promise.allSettled(active.slice(0,10).map(job =>
        api('/api/video/tasks/'+encodeURIComponent(job.external_job_id as string)+'?provider='+encodeURIComponent(job.provider)+'&model='+encodeURIComponent(job.model_id))
      ));
      const updated = await api<{data:VideoJob[]}>('/api/video/jobs');
      setVideoJobs(updated.data || []);
    }
  },[]);
  const generateVideo = useCallback(async (input:{provider:'agnes'|'modelscope';model:string;prompt:string;duration:number;size:string}) => {
    setWorkspaceBusy(true);
    try {
      await api('/api/video/generations',{method:'POST',body:JSON.stringify(input)});
      await refreshVideoJobs();
    } finally { setWorkspaceBusy(false); }
  },[refreshVideoJobs]);

  const createProject = useCallback(async (input:{name:string;goal_summary:string;autonomy_mode:AgentProject['autonomy_mode'];active_skill_ids:string[]}) => {
    setWorkspaceBusy(true);
    try {
      await api('/api/projects',{method:'POST',body:JSON.stringify(input)});
      await loadDashboard();
    } finally { setWorkspaceBusy(false); }
  },[loadDashboard]);
  const updateProject = useCallback(async (id:string,patch:Partial<Pick<AgentProject,'name'|'goal_summary'|'autonomy_mode'|'active_skill_ids'>>) => {
    setWorkspaceBusy(true);
    try {
      await api('/api/projects/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(patch)});
      await loadDashboard();
    } finally { setWorkspaceBusy(false); }
  },[loadDashboard]);
  const deleteProject = useCallback(async (id:string) => {
    setWorkspaceBusy(true);
    try {
      await api('/api/projects/'+encodeURIComponent(id),{method:'DELETE'});
      if(selectedProjectId===id)setSelectedProjectId(null);
      await loadDashboard();
    } finally { setWorkspaceBusy(false); }
  },[loadDashboard,selectedProjectId]);
  const createRoutine = useCallback(async (input:{name:string;project_id:string|null;cron_expr:string;timezone:string;prompt:string}) => {
    setWorkspaceBusy(true);
    try {
      await api('/api/routines',{method:'POST',body:JSON.stringify(input)});
      await loadDashboard();
    } finally { setWorkspaceBusy(false); }
  },[loadDashboard]);
  const updateRoutine = useCallback(async (id:string,patch:Partial<Pick<AgentRoutine,'is_enabled'|'cron_expr'|'timezone'|'prompt'|'name'>>) => {
    setWorkspaceBusy(true);
    try {
      await api('/api/routines/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(patch)});
      await loadDashboard();
    } finally { setWorkspaceBusy(false); }
  },[loadDashboard]);
  const deleteRoutine = useCallback(async (id:string) => {
    setWorkspaceBusy(true);
    try {
      await api('/api/routines/'+encodeURIComponent(id),{method:'DELETE'});
      await loadDashboard();
    } finally { setWorkspaceBusy(false); }
  },[loadDashboard]);

  useEffect(() => {
    if (window.parent === window) { window.location.replace('/app'); return; }
    const receive = (event: MessageEvent<MessagePayload>) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      if (event.data?.type === 'MEGAN_SESSION') {
        const nextToken = event.data.accessToken || '';
        if (nextToken !== sessionToken) {
          sessionToken = nextToken;
          const nextUserId = nextToken ? String(event.data.user?.id || '') : '';
          if(accountIdRef.current&&accountIdRef.current!==nextUserId)clearOfflineSnapshot(accountIdRef.current);
          accountIdRef.current=nextUserId;setAccountId(nextUserId);
          const cachedWorkspace=nextUserId?readOfflineSnapshot(nextUserId):{queue:[],threads:[],memories:[],conversations:{}};
          setThreads(cachedWorkspace.threads);setMemories(cachedWorkspace.memories);setOfflineQueue(cachedWorkspace.queue);
          setMessages(cachedWorkspace.queue.map(item=>({id:'offline-user-'+item.id,sender:'USER',timestamp:item.createdAt,content:item.text,deliveryStatus:'queued'})));
          voicePreferenceUserIdRef.current = nextUserId;
          setVoiceEnabled(readVoiceReplyPreference(nextUserId));
          setVoiceProfile(readJarvisVoicePreference(nextUserId));
          micEnabledRef.current = false;
          if (micRestartTimerRef.current !== null) window.clearTimeout(micRestartTimerRef.current);
          recognitionRef.current?.stop(); recognitionRef.current = null;
          const microphonePreference = readMicrophonePreference(nextUserId);
          micEnabledRef.current = microphonePreference;
          micBlockedRef.current = false;
          setMicEnabled(microphonePreference);
          setMuted(false);
          jarvisAudio.muted = false;
          sessionRevisionRef.current += 1;
          setSessionRevision(sessionRevisionRef.current);
          setMessages([]); setHistory([]); setCurrentThreadId(null); setProviders([]);
          setModels([{id:'auto',label:'Megan chooses automatically',provider:'auto',profile:'auto'}]);
          setSelectedModel('auto'); setModelPreferences(EMPTY_MODEL_PREFERENCES); setSkills([]); setThreads([]); setMemories([]); setApps([]); setPendingFiles([]); setProjects([]); setSelectedProjectId(null); setRoutines([]); setVideoJobs([]); setAgentMode(false); setAgentStatus(''); setAgentPlan([]); setAgentSteps([]); setAgentRouting(null); setAgentLiveText(''); setAgentApproval(null); setWorkspaceView('companion'); setUploadingFiles(false); setStorageUsage({used_bytes:0,quota_bytes:CHAT_FILE_MAX_BYTES,available_bytes:CHAT_FILE_MAX_BYTES}); setInputValue(''); setCoreState('IDLE'); setIsListening(false); pauseForSpeechRef.current=false; recognitionRef.current=null; jarvisAudio.stop();
          setComposioConfigured(false); setHealth({}); setUsageSummary(EMPTY_USAGE_SUMMARY); setExecutionJobs([]); setExecutionDevices([]); setMcpServers([]); setDeviceToken(''); setExecutionError(''); setExecutionOpen(false); setExecutionBusy(false);
        }
        setUserEmail(nextToken ? (event.data.user?.email || '') : '');
        setTokenReady(Boolean(nextToken));
      }
    };
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: 'MEGAN_DASHBOARD_READY' }, window.location.origin);
    return () => window.removeEventListener('message', receive);
  }, []);

  useEffect(() => {
    if (!tokenReady) return;
    void loadDashboard();
    void refreshStorageUsage();
  }, [tokenReady, sessionRevision, loadDashboard, refreshStorageUsage]);

  useEffect(() => {
    if (!tokenReady || !executionOpen) return;
    let active = true;
    const revision = sessionRevisionRef.current;
    const refresh = async () => {
      try {
        const [jobs, devices, servers] = await Promise.all([
          api<{data:ExecutionJob[]}>('/api/executions'),
          api<{data:ExecutionDevice[]}>('/api/devices'),
          api<{data:McpServer[]}>('/api/mcp/servers')
        ]);
        if (!active || revision !== sessionRevisionRef.current) return;
        setExecutionJobs(jobs.data || []);
        setExecutionDevices(devices.data || []);
        setMcpServers(servers.data || []);
      } catch { /* Keep last known task state during a temporary network loss. */ }
    };
    const timer = window.setInterval(() => { void refresh(); }, 5000);
    void refresh();
    return () => { active = false; window.clearInterval(timer); };
  }, [tokenReady, executionOpen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setPaletteOpen(v=>!v); }
      if (event.key === 'Escape') setPaletteOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const loadThread = useCallback(async (threadId: string) => {
    const requestRevision = sessionRevisionRef.current;
    try {
      const result = await api<{data:any[]}>(`/api/threads/${encodeURIComponent(threadId)}/messages`);
      if (requestRevision !== sessionRevisionRef.current) return;
      const rows = result.data || [];
      const loaded=rows.map(toMessage);setMessages(loaded);
      setHistory(rows.filter((row:any)=>row.role==='user'||row.role==='assistant').map((row:any)=>({role:row.role as 'user'|'assistant',content:String(row.content||''),id:String(row.id),is_pinned:Boolean(row.is_pinned)})));
      if(accountIdRef.current)saveOfflineConversation(accountIdRef.current,threadId,loaded);
      setPendingFiles([]);setCurrentThreadId(threadId);
    } catch (error) {
      const cached=accountIdRef.current?readOfflineSnapshot(accountIdRef.current).conversations[threadId]:null;
      if(cached&&cached.length){setMessages(cached as ChatMessage[]);setHistory(cached.map(row=>({role:row.sender==='USER'?'user' as const:'assistant' as const,content:String(row.content||''),id:row.id,is_pinned:Boolean((row as any).isPinned)})));setCurrentThreadId(threadId);return;}
      setMessages([{id:'load-error',sender:'SYSTEM',timestamp:nowTime(),content:error instanceof Error?error.message:'Could not load conversation.'}]);
    }
  }, []);

  const startNewChat = useCallback(() => {
    setCurrentThreadId(null); setHistory([]); setMessages([]);
    setPendingFiles([]);
    setInputValue('');
  }, []);

  const executeDirective = useCallback(async (rawText: string) => {
    const requestRevision = sessionRevisionRef.current;
    const text = rawText.trim();
    const filesToUpload = pendingFiles.slice();
    if ((!text && filesToUpload.length === 0) || coreState === 'REASONING' || coreState === 'EXECUTING') return;
    if (voiceEnabled && !muted) jarvisAudio.unlock();
    const messageText = text || (filesToUpload.length === 1 ? 'Please review the attached file.' : 'Please review the attached files.');
    if(!navigator.onLine){
      if(filesToUpload.length){setMessages(previous=>[...previous,{id:'offline-file-'+Date.now(),sender:'SYSTEM',timestamp:nowTime(),content:'File attachments cannot be queued offline. Reconnect and send them again.'}]);return;}
      if(!accountIdRef.current)return;
      const queued=enqueueOfflineMessage(accountIdRef.current,messageText,currentThreadId);
      setOfflineQueue(readOfflineSnapshot(accountIdRef.current).queue);
      setMessages(previous=>[...previous,{id:'offline-user-'+queued.id,sender:'USER',timestamp:nowTime(),content:messageText,deliveryStatus:'queued'}]);
      setInputValue('');setCoreState('IDLE');return;
    }
    setInputValue('');
    setCoreState('REASONING');
    const reservedFileIds: string[] = [];
    const uploadedPendingIds: string[] = [];
    const uploaded: ChatAttachment[] = [];
    let draftMessage: ChatMessage | null = null;
    let conversationId = currentThreadId;
    try {
      if (!conversationId) {
        const created = await api<{data:Thread}>('/api/threads', {
          method: 'POST',
          body: JSON.stringify({ title: messageText.slice(0, 90) || 'New conversation' })
        });
        conversationId = created.data.id;
        if (!conversationId) throw new Error('Megan could not create a new conversation.');
        if (requestRevision !== sessionRevisionRef.current) return;
        setCurrentThreadId(conversationId);
        setThreads(previous => [created.data, ...previous.filter(thread => thread.id !== created.data.id)].slice(0, 50));
      }

      if (filesToUpload.length) setUploadingFiles(true);
      for (const pending of filesToUpload) {
        if (requestRevision !== sessionRevisionRef.current) throw new Error('Your account session changed. Please retry in the active account.');
        const file = pending.file;
        const reservation = await api<{id:string;part_count:number}>('/api/chat-files', {
          method: 'POST',
          body: JSON.stringify({
            conversation_id: conversationId,
            file_name: file.name,
            mime_type: file.type || 'application/octet-stream',
            size_bytes: file.size
          })
        });
        reservedFileIds.push(reservation.id);
        for (let index = 0; index < reservation.part_count; index += 1) {
          const start = index * CHAT_FILE_PART_BYTES;
          const part = file.slice(start, Math.min(file.size, start + CHAT_FILE_PART_BYTES));
          await api('/api/chat-files/' + encodeURIComponent(reservation.id) + '/parts/' + index, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: part
          });
        }
        await api('/api/chat-files/' + encodeURIComponent(reservation.id) + '/complete', {
          method: 'POST',
          body: JSON.stringify({})
        });
        await api('/api/chat-files/' + encodeURIComponent(reservation.id) + '/keep', {
          method: 'POST',
          body: JSON.stringify({})
        });
        uploaded.push({
          id: reservation.id,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size
        });
        uploadedPendingIds.push(pending.id);
        if (requestRevision !== sessionRevisionRef.current) throw new Error('Your account session changed. Please retry in the active account.');
      }

      const attachmentSummary = uploaded.length
        ? '\\n\\n[Attached files: ' + uploaded.map(file => file.fileName + ' · ' + displayFileSize(file.sizeBytes)).join(', ') + ']'
        : '';
      const displayText = messageText + attachmentSummary;
      const imagePreviews = filesToUpload.filter(file => file.previewDataUrl && file.file.type.startsWith('image/'));
      const userContent = imagePreviews.length
        ? [{ type: 'text', text: displayText }, ...imagePreviews.map(file => ({ type: 'image_url', image_url: { url: file.previewDataUrl } }))]
        : displayText;
      const nextHistory = [...history, { role: 'user' as const, content: userContent }];
      draftMessage = {
        id: 'user-' + Date.now(),
        sender: 'USER',
        timestamp: nowTime(),
        content: displayText,
        attachments: uploaded
      };
      setMessages(previous => [...previous, draftMessage as ChatMessage]);
      let result:any;
      let reply = "";
      let agentRunUsed = false;
      if ((agentMode || shouldUseAgentMode(messageText)) && uploaded.length === 0) {
        agentRunUsed = true;
        setAgentStatus(agentMode ? "STARTING · PLANNING" : "TASK DETECTED · PLANNING");
        setAgentRunId('');
        setAgentPlan([]);
        setAgentSteps([]);
        setAgentRouting(null);
        setAgentLiveText("");
        setAgentApproval(null);
        result = await streamAgentRun({
          goal: messageText,
          project_id: selectedProjectId,
          conversation_id: conversationId,
          messages: nextHistory.map(item => ({ role: item.role, content: typeof item.content === "string" ? item.content : item.content }))
        }, event => {
          if (requestRevision !== sessionRevisionRef.current) return;
          if (event.type === "agent_run") {
            setAgentStatus(String(event.status || "RUNNING").toUpperCase());
            const incomingRunId=String(event.runId || event.run_id || "");
            if(incomingRunId)setAgentRunId(incomingRunId);
          }
          if (event.type === "agent_plan") {
            setAgentLiveText('');
            setAgentPlan(Array.isArray(event.plan?.steps) ? event.plan.steps : []);
            setAgentStatus("PLAN READY · EXECUTING");
          }
          if (event.type === "agent_step") {
            setAgentSteps(previous => {
              const next = previous.filter(item => item.stepId !== String(event.stepId || ""));
              return [...next, {
                stepId: String(event.stepId || "step-" + event.index),
                index: Number(event.index) || 0,
                title: String(event.title || "Agent step"),
                status: String(event.status || "running"),
                result: event.result === undefined ? undefined : String(event.result).slice(0, 1200)
              }].sort((a,b) => a.index-b.index);
            });
            setAgentStatus(String(event.status || "RUNNING").toUpperCase() + " · STEP " + (Number(event.index)+1));
          }
          if (event.type === "agent_token" && typeof event.text === "string") {
            setAgentLiveText(previous => (previous + event.text).slice(-12000));
          }
          if (event.type === "routing_meta") {
            if (event.isFallback) setAgentLiveText('');
            setAgentRouting({
              provider: String(event.provider || ""),
              modelId: String(event.modelId || ""),
              taskProfile: String(event.taskProfile || ""),
              isFallback: Boolean(event.isFallback),
              fallbackReason: event.fallbackReason ? String(event.fallbackReason) : null
            });
          }
          if (event.type === "tool_approval_required") {
            setAgentApproval({
              id: String(event.pendingToolCallId || ""),
              app_slug: String(event.app_slug || "app"),
              action_name: String(event.action_name || "APP_ACTION"),
              risk_summary: String(event.risk_summary || "Review this connected-app action before it runs."),
              expires_at: String(event.expires_at || "")
            });
            setAgentStatus("AWAITING YOUR APPROVAL");
          }
          if (event.type === "agent_complete") setAgentStatus("COMPLETED");
          if (event.type === "agent_error") setAgentStatus("FAILED");
        });
        if (requestRevision !== sessionRevisionRef.current) return;
        setAgentRunId(String(result.runId || result.run_id || ''));
        if (result.status === "awaiting_approval") setAgentStatus("AWAITING YOUR APPROVAL");
        else if (result.status === "completed") setAgentStatus("COMPLETED");
        reply = String(result.summary || (result.status === "awaiting_approval"
          ? "I have prepared a connected-app action. Review the approval card above before I continue."
          : "The agent run did not return a final summary."));
      } else {
        result = await api<any>('/api/chat', {
          method: 'POST',
          body: JSON.stringify({
            messages: nextHistory,
            conversation_id: conversationId,
            model: selectedModel,
            file_ids: uploaded.map(file => file.id)
          })
        });
        reply = result.choices?.[0]?.message?.content || 'I could not produce a response.';
      }
      if (requestRevision !== sessionRevisionRef.current) return;
      const assistantMessage: ChatMessage = {
        id: 'assistant-' + Date.now(),
        sender: 'MEGAN',
        timestamp: nowTime(),
        content: String(reply),
        routing: agentRunUsed
          ? (agentRouting ? `${agentRouting.taskProfile} · ${agentRouting.provider} · ${agentRouting.modelId}${agentRouting.isFallback ? ' · FALLBACK' : ''}` : 'AUTONOMOUS AGENT RUN')
          : (result.routed ? (result.fallback_from ? `Fallback · ${result.fallback_from} → ${result.routed.profile||'model'} · ${result.routed.provider} · ${result.routed.model}` : `${result.routed.profile||'model'} · ${result.routed.provider} · ${result.routed.model}`) : undefined),
        appliedSkills: Array.isArray(result.applied_skills) ? result.applied_skills.map((skill:any)=>String(skill.name||'')).filter(Boolean) : [],
        appliedMemories: Array.isArray(result.applied_memories) ? result.applied_memories.map((memory:any)=>({id:String(memory.id),category:String(memory.category||'general'),content:String(memory.content||'')})) : [],
        contextSummary: typeof result.context_summary==='string'?result.context_summary:undefined,
        pendingActions: Array.isArray(result.pending_actions) ? result.pending_actions.map((action:any)=>({
          id:String(action.id),tool_slug:String(action.tool_slug||'Connected app action'),
          description:String(action.description||'Review this connected-app action.'),
          arguments:action.arguments&&typeof action.arguments==='object'?action.arguments:{},
          expires_at:String(action.expires_at||''),status:String(action.status||'pending'),result:action.result
        })) : []
      };
      const finalHistory = [...nextHistory, { role: 'assistant' as const, content: String(reply) }];
      setHistory(finalHistory);
      setMessages(previous => [...previous, assistantMessage]);
      if(accountIdRef.current&&conversationId){const cached=readOfflineSnapshot(accountIdRef.current).conversations[conversationId]||[];saveOfflineConversation(accountIdRef.current,conversationId,[...cached,draftMessage,assistantMessage].filter(Boolean) as ChatMessage[]);}
      setPendingFiles([]);
      if (result.thread_id) setCurrentThreadId(result.thread_id);
      if (voiceEnabled && !muted) {
        if (micEnabledRef.current) {
          pauseForSpeechRef.current = true;
          recognitionRef.current?.stop();
          recognitionRef.current = null;
          setIsListening(false);
          jarvisAudio.speak(String(reply), () => {
            pauseForSpeechRef.current = false;
            if (micEnabledRef.current) startListeningRef.current();
          }, voiceProfile);
        } else jarvisAudio.speak(String(reply), undefined, voiceProfile);
      }
      const threadList = await api<{data:Thread[]}>('/api/threads');
      if (requestRevision === sessionRevisionRef.current) setThreads(threadList.data || []);
      if (requestRevision === sessionRevisionRef.current) await refreshStorageUsage();
    } catch (error) {
      if (requestRevision === sessionRevisionRef.current) {
        const completedIds = new Set(uploaded.map(file => file.id));
        for (const id of reservedFileIds) {
          if (completedIds.has(id)) continue;
          try { await api('/api/chat-files/' + encodeURIComponent(id), { method: 'DELETE' }); }
          catch { /* Expiry cleanup handles any incomplete reservations. */ }
        }
        if (uploaded.length && !draftMessage) {
          const summary = '\\n\\n[Files kept in this chat: ' + uploaded.map(file => file.fileName).join(', ') + ']';
          draftMessage = {
            id: 'user-upload-' + Date.now(),
            sender: 'USER',
            timestamp: nowTime(),
            content: messageText + summary,
            attachments: uploaded
          };
          setMessages(previous => [...previous, draftMessage as ChatMessage]);
        }
        if (uploadedPendingIds.length) {
          setPendingFiles(previous => previous.filter(file => !uploadedPendingIds.includes(file.id)));
        }
        const baseError = error instanceof Error ? error.message : 'Megan could not complete this request.';
        setMessages(previous => [...previous, {
          id: 'error-' + Date.now(),
          sender: 'SYSTEM',
          timestamp: nowTime(),
          content: uploaded.length ? baseError + ' Your uploaded files have been kept in this chat.' : baseError
        }]);
        await refreshStorageUsage();
      }
    } finally {
      if (requestRevision === sessionRevisionRef.current) {
        setUploadingFiles(false);
        setCoreState('IDLE');
      }
    }
  }, [coreState, history, currentThreadId, selectedModel, voiceEnabled, muted, voiceProfile, pendingFiles, refreshStorageUsage, agentMode, agentRouting, selectedProjectId]);

  const startListening = useCallback(() => {
    if (!tokenReady || !micEnabledRef.current || micBlockedRef.current || recognitionRef.current) return;
    const recognitionRevision = sessionRevisionRef.current;
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) {
      setMessages(prev=>prev.some(message=>message.id==='voice-unavailable')?prev:[...prev,{id:'voice-unavailable',sender:'SYSTEM',timestamp:nowTime(),content:'Voice input is not supported in this browser. Use the message field instead.'}]);
      return;
    }
    try {
      const recognition = new Ctor();
      recognition.lang='en-US'; recognition.continuous=true; recognition.interimResults=false; recognition.maxAlternatives=1;
      recognition.onresult = event => {
        const last = event.results.length - 1;
        const transcript=last>=0?(event.results[last]?.[0]?.transcript||''):'';
        if(transcript.trim()) void executeDirective(transcript);
      };
      recognition.onerror = event => {
        // Permission denial is actionable by the user. Device-busy, no-speech,
        // network and aborted errors are transient and must not disable the mic.
        if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
          micBlockedRef.current = true;
          setMessages(prev=>[...prev,{id:'mic-permission-'+Date.now(),sender:'SYSTEM',timestamp:nowTime(),content:'Microphone access is blocked. Allow microphone access for this site in your browser, then tap the microphone to retry.'}]);
        }
      };
      recognition.onend = () => {
        // Ignore late end events from recognizers that were intentionally stopped
        // or replaced (for example, during account changes or Megan's speech).
        if (recognitionRef.current !== recognition) return;
        recognitionRef.current = null;
        setIsListening(false);
        if (recognitionRevision === sessionRevisionRef.current && micEnabledRef.current && !micBlockedRef.current && !pauseForSpeechRef.current) {
          if (micRestartTimerRef.current !== null) window.clearTimeout(micRestartTimerRef.current);
          micRestartTimerRef.current = window.setTimeout(() => {
            micRestartTimerRef.current = null;
            startListeningRef.current();
          }, 900);
        } else if (!micEnabledRef.current || micBlockedRef.current) {
          setCoreState('IDLE');
        }
      };
      recognitionRef.current=recognition;
      setIsListening(true);
      setCoreState('LISTENING');
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setCoreState('IDLE');
    }
  },[executeDirective,tokenReady]);
  startListeningRef.current = startListening;

  useEffect(() => {
    if (!tokenReady || !micEnabled) return;
    const timer = window.setTimeout(() => startListening(), 250);
    return () => window.clearTimeout(timer);
  },[tokenReady,micEnabled,startListening]);

  const toggleListen = useCallback(() => {
    if (micEnabledRef.current && !isListening) {
      jarvisAudio.unlock();
      micBlockedRef.current = false;
      startListening();
      return;
    }
    const next = !micEnabledRef.current;
    micEnabledRef.current = next;
    writeMicrophonePreference(voicePreferenceUserIdRef.current, next);
    setMicEnabled(next);
    if (!next) {
      if (micRestartTimerRef.current !== null) window.clearTimeout(micRestartTimerRef.current);
      micRestartTimerRef.current = null;
      pauseForSpeechRef.current = false;
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setIsListening(false);
      setCoreState('IDLE');
      return;
    }
    jarvisAudio.unlock();
    micBlockedRef.current = false;
    startListening();
  },[isListening,startListening]);

  const selectFiles = useCallback(async (fileList: FileList) => {
    const requested = Array.from(fileList);
    const remainingSlots = Math.max(0, 20 - pendingFiles.length);
    const incoming = requested.slice(0, remainingSlots);
    if (incoming.length < requested.length) {
      setMessages(previous => [...previous, {
        id: 'file-count-' + Date.now(),
        sender: 'SYSTEM',
        timestamp: nowTime(),
        content: 'A chat message can include up to 20 files. Remove a pending file to add another.'
      }]);
    }
    const pendingBytes = pendingFiles.reduce((total, item) => total + item.file.size, 0);
    let remaining = Math.max(0, storageUsage.available_bytes - pendingBytes);
    const accepted: PendingChatFile[] = [];
    for (const file of incoming) {
      if (!file.size) {
        setMessages(previous => [...previous, { id: 'file-empty-' + Date.now() + '-' + accepted.length, sender: 'SYSTEM', timestamp: nowTime(), content: file.name + ' is empty and cannot be attached.' }]);
        continue;
      }
      if (file.size > CHAT_FILE_MAX_BYTES) {
        setMessages(previous => [...previous, { id: 'file-large-' + Date.now() + '-' + accepted.length, sender: 'SYSTEM', timestamp: nowTime(), content: file.name + ' exceeds the 70 MB per-file limit.' }]);
        continue;
      }
      if (file.size > remaining) {
        setMessages(previous => [...previous, { id: 'file-quota-' + Date.now() + '-' + accepted.length, sender: 'SYSTEM', timestamp: nowTime(), content: 'Not enough chat storage remains for ' + file.name + '. Delete an attachment from a chat to free space.' }]);
        continue;
      }
      let previewDataUrl: string | undefined;
      if (file.type.startsWith('image/') && file.size <= CHAT_IMAGE_PREVIEW_MAX_BYTES) {
        try { previewDataUrl = await readFilePreview(file); }
        catch { /* The file can still be stored and downloaded if a preview cannot be read. */ }
      }
      accepted.push({ id: window.crypto.randomUUID(), file, previewDataUrl });
      remaining -= file.size;
    }
    if (accepted.length) setPendingFiles(previous => [...previous, ...accepted]);
  }, [pendingFiles, storageUsage.available_bytes]);

  const removePendingFile = useCallback((id: string) => {
    setPendingFiles(previous => previous.filter(file => file.id !== id));
  }, []);

  const downloadChatAttachment = useCallback(async (attachment: ChatAttachment) => {
    const response = await fetch('/api/chat-files/' + encodeURIComponent(attachment.id) + '/download', {
      headers: { Authorization: 'Bearer ' + sessionToken },
      cache: 'no-store'
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Megan could not download this chat attachment.');
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = attachment.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }, []);

  const deleteChatAttachment = useCallback(async (attachment: ChatAttachment) => {
    if (!window.confirm('Delete "' + attachment.fileName + '" from this chat and free its storage?')) return;
    try {
      await api('/api/chat-files/' + encodeURIComponent(attachment.id), { method: 'DELETE' });
      setMessages(previous => previous.map(message => ({
        ...message,
        attachments: message.attachments?.filter(file => file.id !== attachment.id)
      })));
      await refreshStorageUsage();
    } catch (error) {
      setMessages(previous => [...previous, {
        id: 'attachment-delete-error-' + Date.now(),
        sender: 'SYSTEM',
        timestamp: nowTime(),
        content: error instanceof Error ? error.message : 'Megan could not delete this attachment.'
      }]);
    }
  }, [refreshStorageUsage]);
  const addMemory = useCallback(async (content:string, category:string, importance:number) => {
    const revision=sessionRevisionRef.current;
    await api('/api/memory',{method:'POST',body:JSON.stringify({content,category,importance})});
    if(revision!==sessionRevisionRef.current)return;
    const result=await api<{data:Memory[]}>('/api/memory');
    if(revision===sessionRevisionRef.current)setMemories(result.data||[]);
  },[]);
  const updateMemory = useCallback(async (id:string, patch:Partial<Pick<Memory,'content'|'category'|'importance'|'is_active'>>) => {
    const revision=sessionRevisionRef.current;
    const result=await api<{memory:Memory}>('/api/memory/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(patch)});
    if(revision===sessionRevisionRef.current)setMemories(previous=>previous.map(item=>item.id===id?result.memory:item));
  },[]);
  const removeMemory = useCallback(async (id:string) => {
    const revision=sessionRevisionRef.current;
    await api('/api/memory/'+encodeURIComponent(id),{method:'DELETE'});
    if(revision===sessionRevisionRef.current)setMemories(prev=>prev.filter(item=>item.id!==id));
  },[]);
  const togglePinnedMessage = useCallback(async (id:string,isPinned:boolean) => {
    if(!currentThreadId||! /^[0-9a-f-]{36}$/i.test(id))return;
    const result=await api<{data:{is_pinned:boolean}}>('/api/threads/'+encodeURIComponent(currentThreadId)+'/messages/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({is_pinned:isPinned})});
    setMessages(previous=>previous.map(message=>message.id===id?{...message,isPinned:result.data.is_pinned}:message));
    setHistory(previous=>previous.map(message=>message.id===id?{...message,is_pinned:result.data.is_pinned}:message));
  },[currentThreadId]);
  const updateThread = useCallback(async (id:string, patch:Partial<Pick<Thread,'title'|'is_pinned'|'folder_name'>>) => {
    const revision=sessionRevisionRef.current;
    const result=await api<{data:Thread}>('/api/threads/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(patch)});
    if(revision===sessionRevisionRef.current)setThreads(previous=>previous.map(item=>item.id===id?result.data:item).sort((a,b)=>Number(Boolean(b.is_pinned))-Number(Boolean(a.is_pinned))||new Date(b.updated_at).getTime()-new Date(a.updated_at).getTime()));
  },[]);
  const deleteThread = useCallback(async (id:string) => {
    if(!window.confirm('Delete this conversation and its messages? This cannot be undone.'))return;
    const revision=sessionRevisionRef.current;
    await api('/api/threads/'+encodeURIComponent(id),{method:'DELETE'});
    if(revision===sessionRevisionRef.current){
      setThreads(previous=>previous.filter(item=>item.id!==id));
      if(currentThreadId===id){setCurrentThreadId(null);setMessages([]);setHistory([]);setPendingFiles([]);}
    }
  },[currentThreadId]);
  const addProvider = useCallback(async (input:ProviderInput) => {
    const revision=sessionRevisionRef.current;
    await api('/api/providers',{method:'POST',body:JSON.stringify(input)});
    if(revision===sessionRevisionRef.current)await loadDashboard();
  },[loadDashboard]);
  const saveModelPreferences = useCallback(async (preferences:ModelPreferences) => {
    const revision=sessionRevisionRef.current;
    const result=await api<{data:ModelPreferences}>('/api/model-preferences',{method:'PUT',body:JSON.stringify(preferences)});
    if(revision===sessionRevisionRef.current)setModelPreferences(result.data||preferences);
  },[]);
  const saveUsageBudget = useCallback(async (monthlyTokenBudget:number|null) => {
    const revision=sessionRevisionRef.current;
    await api('/api/usage/preferences',{method:'PUT',body:JSON.stringify({monthly_token_budget:monthlyTokenBudget})});
    if(revision===sessionRevisionRef.current)setUsageSummary(previous=>({...previous,monthly_token_budget:monthlyTokenBudget}));
  },[]);
  const testProvider = useCallback(async (provider:string) => {
    const revision=sessionRevisionRef.current;
    const result=await api<{model_count:number}>('/api/providers/'+encodeURIComponent(provider)+'/test',{method:'POST',body:'{}'});
    if(revision!==sessionRevisionRef.current)throw new Error('Account changed before the key test completed.');
    return 'Key verified · '+result.model_count+' model(s) available.';
  },[]);
  const rotateProvider = useCallback(async (provider:string,apiKey:string) => {
    const revision=sessionRevisionRef.current;
    await api('/api/providers/'+encodeURIComponent(provider)+'/rotate',{method:'POST',body:JSON.stringify({api_key:apiKey})});
    if(revision===sessionRevisionRef.current)await loadDashboard();
  },[loadDashboard]);
  const removeProvider = useCallback(async (provider:string) => {
    if (!window.confirm('Remove this AI provider and its encrypted key from your account?')) return;
    const revision=sessionRevisionRef.current;
    await api('/api/providers/'+encodeURIComponent(provider),{method:'DELETE'});
    if(revision===sessionRevisionRef.current)await loadDashboard();
  },[loadDashboard]);
  const saveComposioKey = useCallback(async (key:string) => {
    const revision=sessionRevisionRef.current;
    await api('/api/composio/key',{method:'POST',body:JSON.stringify({api_key:key})});
    if(revision===sessionRevisionRef.current)await loadDashboard();
  },[loadDashboard]);
  const removeComposioKey = useCallback(async () => {
    const revision=sessionRevisionRef.current;
    await api('/api/composio/key',{method:'DELETE'});
    if(revision===sessionRevisionRef.current){setComposioConfigured(false);setApps([]);}
  },[]);
  const searchApps = useCallback(async (query:string) => {
    const revision=sessionRevisionRef.current;
    const result=await api<{data:Toolkit[]}>('/api/composio/toolkits?search='+encodeURIComponent(query));
    return revision===sessionRevisionRef.current?(result.data||[]):[];
  },[]);
  const connectApp = useCallback(async (slug:string,alias:string) => {
    const revision=sessionRevisionRef.current;
    const result=await api<{redirect_url:string}>('/api/composio/connect',{method:'POST',body:JSON.stringify({toolkit_slug:slug,alias})});
    if(revision===sessionRevisionRef.current)window.parent.location.assign(result.redirect_url);
  },[]);
  const saveAppPolicy = useCallback(async (toolkit:string,policy:'ask_all'|'ask_write'|'auto') => {
    const revision=sessionRevisionRef.current;
    await api('/api/app-action-policies',{method:'PUT',body:JSON.stringify({app_slug:toolkit.toLowerCase(),policy_mode:policy})});
    if(revision===sessionRevisionRef.current)setApps(previous=>previous.map(item=>item.toolkit.toLowerCase()===toolkit.toLowerCase()?{...item,policy}:item));
  },[]);
  const previewSkill = useCallback(async (repo:string,path:string,branch:string) => {
    const result=await api<{data:SkillPreview}>('/api/skills/preview',{method:'POST',body:JSON.stringify({repo_url:repo,path,branch})});
    return result.data;
  },[]);
  const importSkill = useCallback(async (repo:string,path:string,branch:string) => {
    const revision=sessionRevisionRef.current;
    const payload={repo_url:repo,path,branch};
    const first=await api<any>('/api/skills/import',{method:'POST',body:JSON.stringify(payload)});
    if(first.status==='warning'){
      const flags=Array.isArray(first.flags)?first.flags.map((flag:any)=>String(flag)).join(', '):'security patterns';
      const accepted=window.confirm('Megan detected potentially unsafe instructions in this SKILL.md: '+flags+'.\n\nThe skill may contain prompt overrides, secret-exfiltration attempts or stealth directives. Import only after reviewing the flagged content shown in the preview. Continue?');
      if(!accepted)throw new Error('Skill import cancelled. Nothing was saved.');
      await api('/api/skills/import',{method:'POST',body:JSON.stringify({...payload,confirm_warnings:true,confirmation_hash:first.confirmation_hash})});
    }
    if(revision===sessionRevisionRef.current)await loadDashboard();
  },[loadDashboard]);
  const toggleSkill = useCallback(async (id:string,enabled:boolean) => {
    const revision=sessionRevisionRef.current;
    await api('/api/skills/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({enabled})});
    if(revision===sessionRevisionRef.current)await loadDashboard();
  },[loadDashboard]);
  const removeSkill = useCallback(async (id:string) => {
    const revision=sessionRevisionRef.current;
    await api('/api/skills/'+encodeURIComponent(id),{method:'DELETE'});
    if(revision===sessionRevisionRef.current)await loadDashboard();
  },[loadDashboard]);
  const flushOfflineQueue = useCallback(async () => {
    if(!tokenReady||!accountId||!navigator.onLine)return;
    for(const item of readOfflineSnapshot(accountId).queue){
      try{
        let conversationId=item.conversationId;
        if(!conversationId){const created=await api<{data:Thread}>('/api/threads',{method:'POST',body:JSON.stringify({title:item.text.slice(0,90)||'Offline conversation'})});conversationId=created.data.id;if(!conversationId)throw new Error('Conversation creation failed.');setThreads(previous=>[created.data,...previous].slice(0,100));}
        const prior=readOfflineSnapshot(accountId).conversations[conversationId]||[];
        const contextMessages=prior.filter(message=>message.sender==='USER'||message.sender==='MEGAN').map(message=>({role:message.sender==='USER'?'user':'assistant',content:String(message.content||''),is_pinned:Boolean((message as any).isPinned)})).slice(-38);
        contextMessages.push({role:'user',content:item.text,is_pinned:false});
        const result=await api<any>('/api/chat',{method:'POST',body:JSON.stringify({messages:contextMessages,conversation_id:conversationId,model:selectedModel})});
        const reply=String(result.choices?.[0]?.message?.content||'I could not produce a response.');
        const assistant:ChatMessage={id:'assistant-offline-'+item.id,sender:'MEGAN',timestamp:nowTime(),content:reply,routing:result.routed?(result.fallback_from?`Fallback · ${result.fallback_from} → ${result.routed.profile||'model'} · ${result.routed.provider} · ${result.routed.model}`:`${result.routed.profile||'model'} · ${result.routed.provider} · ${result.routed.model}`):undefined,appliedSkills:Array.isArray(result.applied_skills)?result.applied_skills.map((skill:any)=>String(skill.name||'')).filter(Boolean):[],
          appliedMemories:Array.isArray(result.applied_memories)?result.applied_memories.map((memory:any)=>({id:String(memory.id),category:String(memory.category||'general'),content:String(memory.content||'')})):[],
          contextSummary:typeof result.context_summary==='string'?result.context_summary:undefined,
          pendingActions:Array.isArray(result.pending_actions)?result.pending_actions.map((action:any)=>({id:String(action.id),tool_slug:String(action.tool_slug||'Connected app action'),description:String(action.description||'Review this connected-app action.'),arguments:action.arguments&&typeof action.arguments==='object'?action.arguments:{},expires_at:String(action.expires_at||''),status:String(action.status||'pending'),result:action.result})):[]};
        setMessages(previous=>[...previous.map(message=>message.id==='offline-user-'+item.id?{...message,deliveryStatus:'sent' as const}:message),assistant]);
        removeOfflineMessage(accountId,item.id);setOfflineQueue(readOfflineSnapshot(accountId).queue);
        const cached=readOfflineSnapshot(accountId).conversations[conversationId]||[];
        saveOfflineConversation(accountId,conversationId,[...cached,{id:'offline-user-'+item.id,sender:'USER',timestamp:item.createdAt,content:item.text},assistant]);
      }catch{break;}
    }
    await loadDashboard();
  },[tokenReady,accountId,selectedModel,loadDashboard]);
  useEffect(()=>{const update=()=>{setIsOffline(!navigator.onLine);if(navigator.onLine)void flushOfflineQueue();};window.addEventListener('online',update);window.addEventListener('offline',update);if(tokenReady&&accountId)void flushOfflineQueue();return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};},[tokenReady,accountId,flushOfflineQueue]);
  const cancelAgentRun = useCallback(async (id:string) => {
    const revision = sessionRevisionRef.current;
    try {
      await api('/api/agent/runs/'+encodeURIComponent(id)+'/cancel',{method:'POST',body:JSON.stringify({})});
      if(revision===sessionRevisionRef.current){
        setAgentStatus('CANCELLED');
        setAgentApproval(null);
        setAgentLiveText('');
      }
    } catch(error) {
      if(revision===sessionRevisionRef.current)setAgentStatus(error instanceof Error?error.message:'Could not stop the agent run.');
    }
  },[]);
  const decideAgentToolCall = useCallback(async (id:string, decision:'approve'|'reject') => {
    const revision = sessionRevisionRef.current;
    if (!id) return;
    try {
      const result = await api<{ok:boolean;status:string;summary?:string;run_id?:string}>('/api/tools/approve', {
        method: 'POST',
        body: JSON.stringify({ pending_tool_call_id: id, decision })
      });
      if (revision !== sessionRevisionRef.current) return;
      const pendingResult = await api<{data:Array<{id:string;app_slug:string;action_name:string;risk_summary:string;expires_at:string}>}>('/api/tools/pending');
      const nextPending = pendingResult.data?.[0];
      setAgentApproval(nextPending ? {
        id: nextPending.id,
        app_slug: nextPending.app_slug,
        action_name: nextPending.action_name,
        risk_summary: nextPending.risk_summary,
        expires_at: nextPending.expires_at
      } : null);
      setAgentStatus(nextPending ? 'AWAITING YOUR APPROVAL' : String(result.status || (decision === 'approve' ? 'RESUMING' : 'REJECTED')).toUpperCase());
      if (result.summary) {
        const message:ChatMessage={id:'agent-resume-'+Date.now(),sender:'MEGAN',timestamp:nowTime(),content:String(result.summary),routing:'AUTONOMOUS AGENT · RESUMED'};
        setMessages(previous=>[...previous,message]);
        setHistory(previous=>[...previous,{role:'assistant',content:String(result.summary)}]);
        if(accountIdRef.current&&currentThreadId){
          const cached=readOfflineSnapshot(accountIdRef.current).conversations[currentThreadId]||[];
          saveOfflineConversation(accountIdRef.current,currentThreadId,[...cached,message]);
        }
      }
      if (currentThreadId) await loadThread(currentThreadId);
    } catch(error) {
      if (revision === sessionRevisionRef.current) setMessages(previous=>[...previous,{
        id:'agent-approval-error-'+Date.now(),sender:'SYSTEM',timestamp:nowTime(),
        content:error instanceof Error?error.message:'Megan could not process this approval.'
      }]);
    }
  }, [currentThreadId, loadThread]);

  const handleComposioAction = useCallback(async (id:string,action:'approve'|'cancel') => {
    const revision=sessionRevisionRef.current;
    try {
      const result=await api<{status:string;result?:unknown}>('/api/composio/actions/'+encodeURIComponent(id)+'/'+action,{method:'POST',body:'{}'});
      if(revision===sessionRevisionRef.current)setMessages(previous=>previous.map(message=>({
        ...message,
        pendingActions:message.pendingActions?.map(item=>item.id===id?{...item,status:result.status,result:result.result}:item)
      })));
    } catch(error) {
      if(revision===sessionRevisionRef.current)setMessages(previous=>[...previous,{
        id:'composio-action-error-'+Date.now(),sender:'SYSTEM',timestamp:nowTime(),
        content:error instanceof Error?error.message:'Connected-app action could not be updated.'
      }]);
    }
  },[]);
  const createExecution = useCallback(async (input:any) => {
    setExecutionBusy(true); setExecutionError('');
    try { await api('/api/executions',{method:'POST',body:JSON.stringify(input)}); const [jobs,devices]=await Promise.all([api<{data:ExecutionJob[]}>('/api/executions'),api<{data:ExecutionDevice[]}>('/api/devices')]); setExecutionJobs(jobs.data||[]);setExecutionDevices(devices.data||[]); }
    catch(error){setExecutionError(error instanceof Error?error.message:'Could not save task.');}
    finally{setExecutionBusy(false);}
  },[]);
  const executionAction = useCallback(async (id:string,action:'approve'|'cancel'|'retry') => {
    setExecutionBusy(true);setExecutionError('');
    try { await api('/api/executions/'+encodeURIComponent(id)+'/'+action,{method:'POST',body:'{}'});const result=await api<{data:ExecutionJob[]}>('/api/executions');setExecutionJobs(result.data||[]);}
    catch(error){setExecutionError(error instanceof Error?error.message:'Task update failed.');}
    finally{setExecutionBusy(false);}
  },[]);
  const enrollDevice = useCallback(async () => {
    setExecutionBusy(true);setExecutionError('');
    try {const result=await api<{device:ExecutionDevice;token:string}>('/api/devices/enroll',{method:'POST',body:JSON.stringify({name:'Windows PC',platform:'windows'})});setDeviceToken(result.token);const list=await api<{data:ExecutionDevice[]}>('/api/devices');setExecutionDevices(list.data||[]);}
    catch(error){setExecutionError(error instanceof Error?error.message:'Device enrollment failed.');}
    finally{setExecutionBusy(false);}
  },[]);
  const revokeDevice = useCallback(async (id:string) => {
    setExecutionBusy(true);setExecutionError('');
    try {await api('/api/devices/'+encodeURIComponent(id),{method:'DELETE'});const result=await api<{data:ExecutionDevice[]}>('/api/devices');setExecutionDevices(result.data||[]);}
    catch(error){setExecutionError(error instanceof Error?error.message:'Device revocation failed.');}
    finally{setExecutionBusy(false);}
  },[]);
  const addMcpServer = useCallback(async (input:any) => {
    setExecutionBusy(true);setExecutionError('');
    try {await api('/api/mcp/servers',{method:'POST',body:JSON.stringify(input)});const result=await api<{data:McpServer[]}>('/api/mcp/servers');setMcpServers(result.data||[]);}
    catch(error){setExecutionError(error instanceof Error?error.message:'Could not register MCP server.');}
    finally{setExecutionBusy(false);}
  },[]);
  const exportData = useCallback(async (format:'json'|'markdown') => {
    const response=await fetch('/api/export?format='+format,{headers:{authorization:'Bearer '+sessionToken},cache:'no-store'});
    if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'Megan could not export account data.');}
    const blob=await response.blob();
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;link.download='megan-export-'+new Date().toISOString().slice(0,10)+(format==='json'?'.json':'.md');
    document.body.append(link);link.click();link.remove();URL.revokeObjectURL(url);
  },[]);
  const deleteAccount = useCallback(async () => {
    if(!window.confirm('Delete your Megan account and all associated conversations, memories, skills, and connected app records? This cannot be undone.'))return;
    const confirmation=window.prompt('Type DELETE MY ACCOUNT to confirm permanent deletion.');
    if(confirmation!=='DELETE MY ACCOUNT')return;
    await api('/api/account',{method:'DELETE',body:JSON.stringify({confirmation})});
    sessionToken='';
    if(accountIdRef.current)clearOfflineSnapshot(accountIdRef.current);
    window.parent.postMessage({type:'MEGAN_SIGNOUT'},window.location.origin);
  },[]);
  const signOut = useCallback(() => {
    if(offlineQueue.length&&!window.confirm('You have '+offlineQueue.length+' unsent offline message(s). Signing out clears this device cache. Sign out anyway?'))return;
    if(accountIdRef.current)clearOfflineSnapshot(accountIdRef.current);
    window.parent.postMessage({type:'MEGAN_SIGNOUT'},window.location.origin);
  },[offlineQueue.length]);
  const previewVoice = useCallback((sample?:string) => {
    if (!voiceEnabled || muted) return;
    jarvisAudio.unlock();
    const previewText = sample || "Good evening. All systems are online. I am ready when you are.";
    if (micEnabledRef.current) {
      pauseForSpeechRef.current = true;
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setIsListening(false);
      setCoreState("IDLE");
      jarvisAudio.speak(previewText, () => {
        pauseForSpeechRef.current = false;
        if (micEnabledRef.current) startListeningRef.current();
      }, voiceProfile);
    } else {
      jarvisAudio.speak(previewText, undefined, voiceProfile);
    }
  }, [voiceEnabled,muted,voiceProfile]);

  const updateVoiceProfile = useCallback((voice: string) => {
    const next = normalizeJarvisVoice(voice);
    setVoiceProfile(next);
    writeJarvisVoicePreference(voicePreferenceUserIdRef.current, next);
  }, []);

  useEffect(() => {
    jarvisAudio.setStatusListener(setVoiceEngineStatus);
    return () => jarvisAudio.setStatusListener(undefined);
  }, []);

  const saveVoicePreferences = useCallback(async (rate:number,pitch:number,autoSpeak:boolean) => {
    setSpeechRate(rate);setSpeechPitch(pitch);setVoiceEnabled(autoSpeak);
    jarvisAudio.setSpeechSettings(rate,pitch);
    writeVoiceReplyPreference(voicePreferenceUserIdRef.current,autoSpeak);
    await api('/api/voice-preferences',{method:'PUT',body:JSON.stringify({speech_rate:rate,speech_pitch:pitch,auto_speak:autoSpeak})});
  },[]);
  const updateSpeechRate = useCallback((rate:number)=>{void saveVoicePreferences(rate,speechPitch,voiceEnabled).catch(()=>{});},[saveVoicePreferences,speechPitch,voiceEnabled]);
  const updateSpeechPitch = useCallback((pitch:number)=>{void saveVoicePreferences(speechRate,pitch,voiceEnabled).catch(()=>{});},[saveVoicePreferences,speechRate,voiceEnabled]);
  const toggleVoiceReply = useCallback(() => {
    const next = !voiceEnabled;
    if(next)jarvisAudio.unlock();
    void saveVoicePreferences(speechRate,speechPitch,next).catch(()=>{});
  }, [voiceEnabled,speechRate,speechPitch,saveVoicePreferences]);

  if (!tokenReady) return <div className="hud-backdrop flex h-screen items-center justify-center"><div className="hud-panel rounded-xl px-6 py-5 text-center"><div className="font-display text-sm text-cyan-200">MEGAN // AUTHENTICATING</div><p className="mt-2 text-xs text-slate-400">Securing your private command center…</p></div></div>;

  const isFocusedPanel = ['skills','models','memory','apps'].includes(workspaceView);
  const rightRailPanel = <RightRail
    activeTab={rightRailTab}
    onTabChange={setRightRailTab}
    memorySearch={memorySearch}
    onMemorySearchChange={setMemorySearch}
    usageSummary={usageSummary}
    onSaveUsageBudget={saveUsageBudget}
    memories={memories}
    apps={apps}
    providers={providers}
    models={models}
    modelPreferences={modelPreferences}
    onSaveModelPreferences={saveModelPreferences}
    skills={skills}
    health={health}
    composioConfigured={composioConfigured}
    onAddMemory={addMemory}
    onUpdateMemory={updateMemory}
    onRemoveMemory={removeMemory}
    onRefresh={loadDashboard}
    onAddProvider={addProvider}
    onSaveComposioKey={saveComposioKey}
    onRemoveComposioKey={removeComposioKey}
    onSearchApps={searchApps}
    onConnectApp={connectApp}
    onSaveAppPolicy={saveAppPolicy}
    onExportData={exportData}
    onDeleteAccount={deleteAccount}
    onPreviewSkill={previewSkill}
    onImportSkill={importSkill}
    onToggleSkill={toggleSkill}
    onRemoveSkill={removeSkill}
  />;

  return (
    <div className="hud-backdrop flex h-screen w-screen flex-col gap-3 p-3 overflow-hidden max-[1120px]:h-auto max-[1120px]:min-h-screen max-[1120px]:overflow-visible">
      <TopBar coreState={coreState} voiceEnabled={voiceEnabled} muted={muted} userEmail={userEmail} serviceVersion={health.version||'—'} onToggleMute={()=>{setMuted(v=>!v);jarvisAudio.muted=!muted;}} voiceProfile={voiceProfile} voiceEngineStatus={voiceEngineStatus} onVoiceProfileChange={updateVoiceProfile} speechRate={speechRate} speechPitch={speechPitch} onSpeechRateChange={updateSpeechRate} onSpeechPitchChange={updateSpeechPitch} onPreviewVoice={previewVoice} onToggleVoiceReply={toggleVoiceReply} onOpenPalette={()=>setPaletteOpen(true)} onOpenExecutions={()=>{setExecutionOpen(true);setExecutionError('');}} onSignOut={signOut}/>
      <main className="grid flex-1 min-h-0 gap-3 grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)_320px]">
        <LeftRail providers={providers} skills={skills} threads={threads} currentThreadId={currentThreadId} workspaceView={workspaceView} onWorkspaceViewChange={setWorkspaceView} onSelectThread={loadThread} onNewChat={startNewChat} onRemoveProvider={removeProvider} onTestProvider={testProvider} onRotateProvider={rotateProvider} onUpdateThread={updateThread} onDeleteThread={deleteThread}/>
        {isFocusedPanel ? (
          <div className="min-h-0 min-w-0 flex flex-col lg:col-span-2">
            {rightRailPanel}
          </div>
        ) : (workspaceView === 'projects' || workspaceView === 'routines') ? (
          <AgentWorkspacePanel
            view={workspaceView}
            projects={projects}
            routines={routines}
            skills={skills.map(skill=>({id:skill.id,name:skill.name,enabled:skill.enabled}))}
            busy={workspaceBusy}
            selectedProjectId={selectedProjectId}
            onSelectProject={setSelectedProjectId}
            onCreateProject={createProject}
            onUpdateProject={updateProject}
            onDeleteProject={deleteProject}
            onCreateRoutine={createRoutine}
            onUpdateRoutine={updateRoutine}
            onDeleteRoutine={deleteRoutine}
          />
        ) : workspaceView === 'video' ? (
          <VideoStudioPanel providers={providers} jobs={videoJobs} busy={workspaceBusy} onGenerate={generateVideo} onRefresh={refreshVideoJobs}/>
        ) : (
        <div className="flex flex-col gap-3 min-h-0">
          {usageSummary.monthly_token_budget&&usageSummary.total_tokens>=usageSummary.monthly_token_budget*.8&&<div role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/5 px-3 py-2 text-[10px] text-amber-100">Monthly soft budget: {Math.round(usageSummary.total_tokens/usageSummary.monthly_token_budget*100)}% used ({usageSummary.total_tokens.toLocaleString()} / {usageSummary.monthly_token_budget.toLocaleString()} tokens).</div>}
          {(isOffline||offlineQueue.length>0)&&<div role="status" className="rounded-lg border border-amber-400/25 bg-amber-500/5 px-3 py-2 text-[10px] text-amber-100">{isOffline?'Offline mode · cached conversations and memories are available locally. Avoid shared devices; sign-out clears this browser cache.':'Connection restored · '+offlineQueue.length+' queued message(s) waiting to send.'}</div>}
          {!loading && (providers.length===0 || (messages.length===0 && (memories.length===0 || apps.length===0))) && <section className="hud-panel rounded-xl border border-cyan-400/20 bg-slate-950/75 p-3.5" aria-label="Megan setup checklist"><div className="flex items-center justify-between gap-2"><div><h2 className="font-display text-xs font-semibold tracking-wide text-cyan-100">GET STARTED WITH MEGAN</h2><p className="mt-1 text-[10px] text-slate-400">A short setup path to activate your private workspace.</p></div><span className="font-mono text-[9px] text-cyan-300">{Number(providers.length>0)+Number(messages.length>0)+Number(apps.length>0||memories.length>0)}/3 COMPLETE</span></div><div className="mt-3 grid gap-2 sm:grid-cols-3"><div className="rounded-lg border border-sky-400/15 bg-slate-900/60 p-2.5"><p className="font-mono text-[9px] text-cyan-300">01 · PROVIDER</p><p className="mt-1 text-[11px] text-slate-100">{providers.length?'AI provider connected':'Add one API key'}</p><button type="button" onClick={()=>setRightRailTab('SETUP')} className="mt-2 text-[10px] text-cyan-200 underline underline-offset-2">{providers.length?'Manage providers':'Open provider setup'}</button></div><div className="rounded-lg border border-sky-400/15 bg-slate-900/60 p-2.5"><p className="font-mono text-[9px] text-cyan-300">02 · FIRST PROMPT</p><p className="mt-1 text-[11px] text-slate-100">{messages.length?'Conversation started':'Test a quick prompt'}</p><button type="button" disabled={!providers.length} onClick={()=>document.querySelector<HTMLInputElement>('[data-megan-composer]')?.focus()} className="mt-2 text-[10px] text-cyan-200 underline underline-offset-2 disabled:cursor-not-allowed disabled:opacity-40">{providers.length?'Focus message box':'Connect a provider first'}</button></div><div className="rounded-lg border border-sky-400/15 bg-slate-900/60 p-2.5"><p className="font-mono text-[9px] text-cyan-300">03 · PERSONALIZE</p><p className="mt-1 text-[11px] text-slate-100">{apps.length||memories.length?'Workspace personalized':'Connect a tool or save a memory'}</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" onClick={()=>setRightRailTab('OPS')} className="text-[10px] text-cyan-200 underline underline-offset-2">Connect tool</button><button type="button" onClick={()=>setRightRailTab('MEMORY')} className="text-[10px] text-cyan-200 underline underline-offset-2">Save memory</button></div></div></div></section>}
          <JarvisOrb coreState={coreState} mode={'SUPERVISED' as OperationalMode} isListening={isListening} micEnabled={micEnabled} onToggleListen={toggleListen} onQuickPulse={executeDirective}/>
          <AgenticStream
            messages={messages}
            coreState={coreState}
            isListening={isListening}
            inputValue={inputValue}
            pendingFiles={pendingFiles.map(file => ({ id: file.id, name: file.file.name, sizeBytes: file.file.size }))}
            storageUsage={storageUsage}
            uploadingFiles={uploadingFiles}
            onInputChange={setInputValue}
            onSubmit={executeDirective}
            onToggleListen={toggleListen}
            onSelectFiles={selectFiles}
            onRemovePendingFile={removePendingFile}
            onDownloadAttachment={(file) => { void downloadChatAttachment(file).catch(error => setMessages(previous => [...previous, { id: 'attachment-download-error-' + Date.now(), sender: 'SYSTEM', timestamp: nowTime(), content: error instanceof Error ? error.message : 'Download failed.' }])); }}
            onDeleteAttachment={(file) => { void deleteChatAttachment(file); }}
            currentThreadId={currentThreadId} onTogglePin={(id,isPinned)=>{void togglePinnedMessage(id,isPinned);}} onApproveAction={(id)=>{void handleComposioAction(id,'approve');}}
            onCancelAction={(id)=>{void handleComposioAction(id,'cancel');}}
            agentMode={agentMode}
            onToggleAgentMode={()=>setAgentMode(value=>!value)}
            projects={projects.map(project=>({id:project.id,name:project.name}))}
            selectedProjectId={selectedProjectId}
            onSelectProject={setSelectedProjectId}
            agentStatus={agentStatus}
            agentRunId={agentRunId}
            onCancelAgentRun={(id)=>{void cancelAgentRun(id);}}
            agentPlan={agentPlan}
            agentSteps={agentSteps}
            agentRouting={agentRouting}
            agentLiveText={agentLiveText}
            agentApproval={agentApproval}
            onApproveAgentAction={(id)=>{void decideAgentToolCall(id,'approve');}}
            onRejectAgentAction={(id)=>{void decideAgentToolCall(id,'reject');}}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] font-mono text-slate-500">
            <span>{loading?'SYNCING ACCOUNT DATA':`${providers.length} PROVIDERS · ${models.length-1} MODELS · ${skills.length} SKILLS`}</span>
            <label className="flex items-center gap-2">MODEL
              <select value={selectedModel} onChange={e=>setSelectedModel(e.target.value)} className="rounded border border-sky-400/20 bg-slate-950 px-2 py-1 text-[10px] text-cyan-200 max-w-[260px]">
                {models.map(model=><option key={model.id} value={model.id}>{model.label}</option>)}
              </select>
            </label>
          </div>
        </div>
        )}
        {!isFocusedPanel && rightRailPanel}
      </main>
      <CommandPalette open={paletteOpen} onClose={()=>setPaletteOpen(false)} onExecuteCommand={executeDirective} models={models} skills={skills} memories={memories} threads={threads} onSelectModel={setSelectedModel} onSelectThread={loadThread} onPrefillCommand={value=>{setInputValue(value);document.querySelector<HTMLInputElement>('[data-megan-composer]')?.focus();}} onSelectMemory={query=>{setMemorySearch(query);setRightRailTab('MEMORY');}}/>
      <ExecutionCenter open={executionOpen} jobs={executionJobs} devices={executionDevices} mcpServers={mcpServers} connectedApps={apps} deviceToken={deviceToken} busy={executionBusy} error={executionError} onClose={()=>setExecutionOpen(false)} onCreate={createExecution} onAction={executionAction} onEnroll={enrollDevice} onAddMcpServer={addMcpServer} onRevokeDevice={revokeDevice} onClearToken={()=>setDeviceToken('')}/>
    </div>
  );
}
export default App;
