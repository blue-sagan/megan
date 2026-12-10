import { useCallback, useEffect, useRef, useState } from 'react';
import { AgenticStream } from './components/AgenticStream';
import { CommandPalette } from './components/CommandPalette';
import { ExecutionCenter, type ExecutionJob, type ExecutionDevice, type McpServer } from './components/ExecutionCenter';
import { JarvisOrb } from './components/JarvisOrb';
import { LeftRail } from './components/LeftRail';
import { RightRail } from './components/RightRail';
import { TopBar } from './components/TopBar';
import type { ChatMessage, CoreState, OperationalMode } from './types/megan';
import { jarvisAudio, type VoiceEngineStatus } from './utils/jarvisAudio';
import { DEFAULT_JARVIS_VOICE, normalizeJarvisVoice, type KokoroBritishVoiceId } from './utils/jarvisVoiceProfile.js';
import { readVoiceReplyPreference, writeVoiceReplyPreference, readMicrophonePreference, writeMicrophonePreference, readJarvisVoicePreference, writeJarvisVoicePreference } from './utils/voicePreferences.js';

type Provider = { provider: string; display_name: string; protocol: string; key_hint?: string; model_profiles?: Record<string,string> };
type ModelOption = { id: string; label: string; provider: string; profile: string };
type ModelPreferences = { default_model_id: string; profile_models: { fast: string; reasoning: string; coding: string; vision: string } };
const EMPTY_MODEL_PREFERENCES: ModelPreferences = { default_model_id: 'auto', profile_models: { fast: 'auto', reasoning: 'auto', coding: 'auto', vision: 'auto' } };
type Skill = { id: string; name: string; description?: string; source_url?: string; enabled: boolean };
type Thread = { id: string; title: string; updated_at: string };
type Memory = { id: string; content: string; category: string; importance: number; created_at: string };
type ConnectedApp = { id: string; alias: string; toolkit: string; status: string };
type Toolkit = { slug: string; name: string; description?: string };
type ProviderInput = { provider: string; display_name: string; protocol: string; base_url: string; api_key: string };
type Health = { ok?: boolean; version?: string; services?: Record<string,boolean> };
type MessagePayload = { type: string; accessToken?: string | null; user?: { id?: string; email?: string } };

declare global { interface Window { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike; } }
interface SpeechRecognitionLike {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event?: { error?: string }) => void) | null; onend: (() => void) | null;
  start: () => void; stop: () => void;
}
let sessionToken = '';
async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  if (!sessionToken) throw new Error('Your Megan session is not ready. Refresh the workspace.');
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', 'Bearer ' + sessionToken);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...options, headers, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Megan could not complete that request.');
  return data as T;
}
function nowTime() { return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
function toMessage(row: any): ChatMessage {
  return { id: String(row.id), sender: row.role === 'user' ? 'USER' : 'MEGAN', timestamp: new Date(row.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), content: String(row.content || ''), routing: row.model ? String(row.model) : undefined };
}
function App() {
  const [tokenReady, setTokenReady] = useState(false);
  const [sessionRevision, setSessionRevision] = useState(0);
  const sessionRevisionRef = useRef(0);
  const [userEmail, setUserEmail] = useState('');
  const [coreState, setCoreState] = useState<CoreState>('IDLE');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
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
  const [inputValue, setInputValue] = useState('');
  const [pendingImage, setPendingImage] = useState<{dataUrl:string;name:string}|null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [history, setHistory] = useState<Array<{role:'user'|'assistant';content:any}>>([]);
  const [currentThreadId, setCurrentThreadId] = useState<string | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [models, setModels] = useState<ModelOption[]>([{ id: 'auto', label: 'Megan chooses automatically', provider: 'auto', profile: 'auto' }]);
  const [selectedModel, setSelectedModel] = useState('auto');
  const [modelPreferences, setModelPreferences] = useState<ModelPreferences>(EMPTY_MODEL_PREFERENCES);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [apps, setApps] = useState<ConnectedApp[]>([]);
  const [composioConfigured, setComposioConfigured] = useState(false);
  const [health, setHealth] = useState<Health>({});
  const [loading, setLoading] = useState(true);
  const [executionOpen, setExecutionOpen] = useState(false);
  const [executionJobs, setExecutionJobs] = useState<ExecutionJob[]>([]);
  const [executionDevices, setExecutionDevices] = useState<ExecutionDevice[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServer[]>([]);
  const [deviceToken, setDeviceToken] = useState('');
  const [executionBusy, setExecutionBusy] = useState(false);
  const [executionError, setExecutionError] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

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
      fetch('/api/health',{cache:'no-store'}).then(r=>r.json()),
      api<{data:ExecutionJob[]}>('/api/executions'),
      api<{data:ExecutionDevice[]}>('/api/devices'),
      api<{data:McpServer[]}>('/api/mcp/servers'),
      api<{data:ModelPreferences}>('/api/model-preferences')
    ]);
    if (requestRevision !== sessionRevisionRef.current) return;
    if (results[0].status === 'fulfilled') setProviders(results[0].value.data || []);
    if (results[1].status === 'fulfilled') {
      const available = results[1].value.data || [{id:'auto',label:'Megan chooses automatically',provider:'auto',profile:'auto'}];
      setModels(available);
      setSelectedModel(current => available.some(model => model.id === current) ? current : 'auto');
    }
    if (results[2].status === 'fulfilled') setSkills(results[2].value.data || []);
    if (results[3].status === 'fulfilled') setThreads(results[3].value.data || []);
    if (results[4].status === 'fulfilled') setMemories(results[4].value.data || []);
    if (results[5].status === 'fulfilled') setComposioConfigured(Boolean(results[5].value.configured));
    else setComposioConfigured(false);
    if (results[5].status === 'fulfilled' && results[5].value.configured) {
      try { const linked = await api<{data:ConnectedApp[]}>('/api/composio/accounts'); if (requestRevision !== sessionRevisionRef.current) return; setApps(linked.data || []); } catch { if (requestRevision === sessionRevisionRef.current) setApps([]); }
    } else setApps([]);
    if (requestRevision !== sessionRevisionRef.current) return;
    if (results[6].status === 'fulfilled') setHealth(results[6].value);
    if (results[7].status === 'fulfilled') setExecutionJobs(results[7].value.data || []);
    if (results[8].status === 'fulfilled') setExecutionDevices(results[8].value.data || []);
    if (results[9].status === 'fulfilled') setMcpServers(results[9].value.data || []);
    if (results[10].status === 'fulfilled') setModelPreferences(results[10].value.data || EMPTY_MODEL_PREFERENCES);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (window.parent === window) { window.location.replace('/app'); return; }
    const receive = (event: MessageEvent<MessagePayload>) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      if (event.data?.type === 'MEGAN_SESSION') {
        const nextToken = event.data.accessToken || '';
        if (nextToken !== sessionToken) {
          sessionToken = nextToken;
          const nextUserId = nextToken ? String(event.data.user?.id || '') : '';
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
          setSelectedModel('auto'); setModelPreferences(EMPTY_MODEL_PREFERENCES); setSkills([]); setThreads([]); setMemories([]); setApps([]); setPendingImage(null); setInputValue(''); setCoreState('IDLE'); setIsListening(false); pauseForSpeechRef.current=false; recognitionRef.current=null; jarvisAudio.stop();
          setComposioConfigured(false); setHealth({}); setExecutionJobs([]); setExecutionDevices([]); setMcpServers([]); setDeviceToken(''); setExecutionError(''); setExecutionOpen(false); setExecutionBusy(false);
        }
        setUserEmail(nextToken ? (event.data.user?.email || '') : '');
        setTokenReady(Boolean(nextToken));
      }
    };
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: 'MEGAN_DASHBOARD_READY' }, window.location.origin);
    return () => window.removeEventListener('message', receive);
  }, []);

  useEffect(() => { if (tokenReady) void loadDashboard(); }, [tokenReady, sessionRevision, loadDashboard]);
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
      setMessages(rows.map(toMessage));
      setHistory(rows.filter((row:any)=>row.role==='user'||row.role==='assistant').map((row:any)=>({role:row.role as 'user'|'assistant',content:String(row.content||'')})));
      setCurrentThreadId(threadId);
    } catch (error) { setMessages([{id:'load-error',sender:'SYSTEM',timestamp:nowTime(),content:error instanceof Error?error.message:'Could not load conversation.'}]); }
  }, []);

  const startNewChat = useCallback(() => {
    setCurrentThreadId(null); setHistory([]); setMessages([]);
    setInputValue('');
  }, []);

  const executeDirective = useCallback(async (rawText: string) => {
    const requestRevision = sessionRevisionRef.current;
    const text = rawText.trim();
    if (!text || coreState === 'REASONING' || coreState === 'EXECUTING') return;
    if (voiceEnabled && !muted) jarvisAudio.unlock();
    setInputValue('');
    const displayText = text + (pendingImage ? `\n[Image attached: ${pendingImage.name}]` : '');
    const userMessage: ChatMessage = { id: `user-${Date.now()}`, sender:'USER', timestamp:nowTime(), content:displayText };
    const userContent = pendingImage ? [{type:'text',text},{type:'image_url',image_url:{url:pendingImage.dataUrl}}] : text;
    const nextHistory = [...history, { role:'user' as const, content:userContent }];
    setPendingImage(null);
    setMessages(prev=>[...prev,userMessage]);
    setCoreState('REASONING');
    try {
      const result = await api<any>('/api/chat', {
        method:'POST',
        body:JSON.stringify({ messages:nextHistory, conversation_id:currentThreadId, model:selectedModel })
      });
      if (requestRevision !== sessionRevisionRef.current) return;
      const reply = result.choices?.[0]?.message?.content || 'I could not produce a response.';
      const assistantMessage: ChatMessage = { id:`assistant-${Date.now()}`, sender:'MEGAN', timestamp:nowTime(), content:String(reply), routing:result.routed ? `${result.routed.provider} · ${result.routed.model}` : undefined };
      const finalHistory = [...nextHistory,{role:'assistant' as const,content:String(reply)}];
      setHistory(finalHistory); setMessages(prev=>[...prev,assistantMessage]);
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
    } catch (error) {
      if (requestRevision === sessionRevisionRef.current) setMessages(prev=>[...prev,{id:`error-${Date.now()}`,sender:'SYSTEM',timestamp:nowTime(),content:error instanceof Error?error.message:'Megan could not complete this request.'}]);
    } finally { if (requestRevision === sessionRevisionRef.current) setCoreState('IDLE'); }
  }, [coreState,history,currentThreadId,selectedModel,voiceEnabled,muted,pendingImage,voiceProfile]);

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
        if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed' || event?.error === 'audio-capture') {
          micBlockedRef.current = true;
          setMessages(prev=>[...prev,{id:'mic-permission-'+Date.now(),sender:'SYSTEM',timestamp:nowTime(),content:'Microphone access is blocked. Allow microphone access for this site in your browser, then tap the microphone to retry.'}]);
        }
        setIsListening(false);
        setCoreState('IDLE');
      };
      recognition.onend = () => {
        if (recognitionRef.current === recognition) recognitionRef.current = null;
        setIsListening(false);
        if (recognitionRevision === sessionRevisionRef.current && micEnabledRef.current && !micBlockedRef.current && !pauseForSpeechRef.current) {
          if (micRestartTimerRef.current !== null) window.clearTimeout(micRestartTimerRef.current);
          micRestartTimerRef.current = window.setTimeout(() => startListeningRef.current(), 900);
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

  const selectImage = useCallback((file:File) => {
    if (!file.type.startsWith('image/')) { setMessages(prev=>[...prev,{id:'image-type-'+Date.now(),sender:'SYSTEM',timestamp:nowTime(),content:'Choose an image file.'}]); return; }
    if (file.size > 4 * 1024 * 1024) { setMessages(prev=>[...prev,{id:'image-size-'+Date.now(),sender:'SYSTEM',timestamp:nowTime(),content:'Images must be 4 MB or smaller.'}]); return; }
    const reader = new FileReader();
    reader.onload = () => { if (typeof reader.result === 'string') setPendingImage({dataUrl:reader.result,name:file.name}); };
    reader.onerror = () => setMessages(prev=>[...prev,{id:'image-read-'+Date.now(),sender:'SYSTEM',timestamp:nowTime(),content:'Megan could not read that image.'}]);
    reader.readAsDataURL(file);
  },[]);
  const addMemory = useCallback(async (content:string, category:string) => {
    const revision=sessionRevisionRef.current;
    await api('/api/memory',{method:'POST',body:JSON.stringify({content,category,importance:3})});
    if(revision!==sessionRevisionRef.current)return;
    const result=await api<{data:Memory[]}>('/api/memory');
    if(revision===sessionRevisionRef.current)setMemories(result.data||[]);
  },[]);
  const removeMemory = useCallback(async (id:string) => {
    const revision=sessionRevisionRef.current;
    await api('/api/memory/'+encodeURIComponent(id),{method:'DELETE'});
    if(revision===sessionRevisionRef.current)setMemories(prev=>prev.filter(item=>item.id!==id));
  },[]);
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
  const importSkill = useCallback(async (repo:string,path:string,branch:string) => {
    const revision=sessionRevisionRef.current;
    await api('/api/skills/import',{method:'POST',body:JSON.stringify({repo_url:repo,path,branch})});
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
  const signOut = useCallback(() => window.parent.postMessage({type:'MEGAN_SIGNOUT'},window.location.origin),[]);
  const previewVoice = useCallback(() => {
    if (!voiceEnabled || muted) return;
    jarvisAudio.unlock();
    const previewText = "Good evening. All systems are online. I am ready when you are.";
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

  const toggleVoiceReply = useCallback(() => {
    const next = !voiceEnabled;
    writeVoiceReplyPreference(voicePreferenceUserIdRef.current, next);
    setVoiceEnabled(next);
    if (next) jarvisAudio.unlock();
  }, [voiceEnabled]);

  if (!tokenReady) return <div className="hud-backdrop flex h-screen items-center justify-center"><div className="hud-panel rounded-xl px-6 py-5 text-center"><div className="font-display text-sm text-cyan-200">MEGAN // AUTHENTICATING</div><p className="mt-2 text-xs text-slate-400">Securing your private command center…</p></div></div>;

  return (
    <div className="hud-backdrop flex h-screen w-screen flex-col gap-3 p-3 overflow-hidden max-[1120px]:h-auto max-[1120px]:min-h-screen max-[1120px]:overflow-visible">
      <TopBar coreState={coreState} voiceEnabled={voiceEnabled} muted={muted} userEmail={userEmail} serviceVersion={health.version||'—'} onToggleMute={()=>{setMuted(v=>!v);jarvisAudio.muted=!muted;}} voiceProfile={voiceProfile} voiceEngineStatus={voiceEngineStatus} onVoiceProfileChange={updateVoiceProfile} onPreviewVoice={previewVoice} onToggleVoiceReply={toggleVoiceReply} onOpenPalette={()=>setPaletteOpen(true)} onOpenExecutions={()=>{setExecutionOpen(true);setExecutionError('');}} onSignOut={signOut}/>
      <main className="grid flex-1 min-h-0 gap-3 grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)_320px]">
        <LeftRail providers={providers} skills={skills} threads={threads} currentThreadId={currentThreadId} onSelectThread={loadThread} onNewChat={startNewChat} onRemoveProvider={removeProvider}/>
        <div className="flex flex-col gap-3 min-h-0">
          <JarvisOrb coreState={coreState} mode={'SUPERVISED' as OperationalMode} isListening={isListening} micEnabled={micEnabled} onToggleListen={toggleListen} onQuickPulse={executeDirective}/>
          <AgenticStream messages={messages} coreState={coreState} isListening={isListening} inputValue={inputValue} pendingImageName={pendingImage?.name||''} onInputChange={setInputValue} onSubmit={executeDirective} onToggleListen={toggleListen} onSelectImage={selectImage} onClearImage={()=>setPendingImage(null)}/>
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] font-mono text-slate-500">
            <span>{loading?'SYNCING ACCOUNT DATA':`${providers.length} PROVIDERS · ${models.length-1} MODELS · ${skills.length} SKILLS`}</span>
            <label className="flex items-center gap-2">MODEL
              <select value={selectedModel} onChange={e=>setSelectedModel(e.target.value)} className="rounded border border-sky-400/20 bg-slate-950 px-2 py-1 text-[10px] text-cyan-200 max-w-[260px]">
                {models.map(model=><option key={model.id} value={model.id}>{model.label}</option>)}
              </select>
            </label>
          </div>
        </div>
        <RightRail memories={memories} apps={apps} providers={providers} models={models} modelPreferences={modelPreferences} onSaveModelPreferences={saveModelPreferences} skills={skills} health={health} composioConfigured={composioConfigured} onAddMemory={addMemory} onRemoveMemory={removeMemory} onRefresh={loadDashboard} onAddProvider={addProvider} onSaveComposioKey={saveComposioKey} onRemoveComposioKey={removeComposioKey} onSearchApps={searchApps} onConnectApp={connectApp} onImportSkill={importSkill} onToggleSkill={toggleSkill} onRemoveSkill={removeSkill}/>
      </main>
      <CommandPalette open={paletteOpen} onClose={()=>setPaletteOpen(false)} onExecuteCommand={executeDirective}/>
      <ExecutionCenter open={executionOpen} jobs={executionJobs} devices={executionDevices} mcpServers={mcpServers} connectedApps={apps} deviceToken={deviceToken} busy={executionBusy} error={executionError} onClose={()=>setExecutionOpen(false)} onCreate={createExecution} onAction={executionAction} onEnroll={enrollDevice} onAddMcpServer={addMcpServer} onRevokeDevice={revokeDevice} onClearToken={()=>setDeviceToken('')}/>
    </div>
  );
}
export default App;
