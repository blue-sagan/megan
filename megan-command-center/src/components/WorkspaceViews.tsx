import { useEffect, useState } from "react";
import { CalendarClock, Clock3, FolderKanban, Play, Plus, Trash2, Video } from "lucide-react";
import type { AgentRunSummary, PendingToolCall, Project, ScheduledRoutine, VideoJob } from "../types/workspace";

type ProjectDraft = { name: string; goal_summary: string; autonomy_mode: Project["autonomy_mode"] };
type RoutineDraft = { name: string; cron_expr: string; timezone: string; prompt: string; project_id: string | null };

interface ProjectsWorkspaceProps {
  projects: Project[];
  activeProjectId: string | null;
  runs: AgentRunSummary[];
  pendingToolCalls: PendingToolCall[];
  onCreate: (draft: ProjectDraft) => Promise<void>;
  onSelect: (id: string | null) => void;
  onDelete: (id: string) => Promise<void>;
  onRunMission: (goal: string, projectId: string | null, onEvent: (event: Record<string, any>) => void) => Promise<void>;
  onResolveApproval: (id: string, decision: "approve" | "reject") => Promise<{ ok: boolean; status: string; run_id: string | null }>;
  onResumeRun: (runId: string, onEvent: (event: Record<string, any>) => void) => Promise<void>;
}
export function ProjectsWorkspace({
  projects, activeProjectId, runs, pendingToolCalls, onCreate, onSelect, onDelete,
  onRunMission, onResolveApproval, onResumeRun
}: ProjectsWorkspaceProps) {
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [mode, setMode] = useState<Project["autonomy_mode"]>("copilot");
  const [mission, setMission] = useState("");
  const [missionProjectId, setMissionProjectId] = useState("");
  const [busy, setBusy] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [error, setError] = useState("");
  const [runError, setRunError] = useState("");
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [runStatus, setRunStatus] = useState<string>("idle");
  const [runEvents, setRunEvents] = useState<Array<Record<string, any>>>([]);
  const [streamedText, setStreamedText] = useState("");
  const [pendingApproval, setPendingApproval] = useState<PendingToolCall | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      await onCreate({ name: name.trim(), goal_summary: goal.trim(), autonomy_mode: mode });
      setName(""); setGoal(""); setMode("copilot");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Project could not be created.");
    } finally { setBusy(false); }
  }

  function handleAgentEvent(event: Record<string, any>) {
    if (event.runId) setActiveRunId(String(event.runId));
    if (event.type === "agent_token") {
      if (event.phase === "execution") {
        setStreamedText(previous => (previous + String(event.token || "")).slice(-20000));
      }
      return;
    }
    if (event.type === "agent_step" && event.status === "running") setStreamedText("");
    if (event.type === "agent_started") setRunStatus(event.resumed ? "resuming" : "planning");
    if (event.type === "agent_plan") setRunStatus("running");
    if (event.type === "tool_approval_required") {
      setRunStatus("awaiting_approval");
      if (event.pendingCall) setPendingApproval(event.pendingCall as PendingToolCall);
    }
    if (event.type === "agent_run_status") setRunStatus(String(event.status || "completed"));
    if (event.type === "agent_error") {
      setRunStatus("failed");
      setRunError(String(event.message || "Agent run failed."));
    }
    if (event.type === "agent_completed") setRunStatus("completed");
    setRunEvents(previous => [...previous, event].slice(-32));
  }

  async function runMission(event: React.FormEvent) {
    event.preventDefault();
    if (!mission.trim() || busy) return;
    setBusy(true);
    setRunError("");
    setRunEvents([]);
    setStreamedText("");
    setPendingApproval(null);
    setActiveRunId(null);
    setRunStatus("starting");
    try {
      await onRunMission(mission.trim(), missionProjectId || null, handleAgentEvent);
      setMission("");
    } catch (reason) {
      setRunStatus("failed");
      setRunError(reason instanceof Error ? reason.message : "Megan could not run this mission.");
    } finally { setBusy(false); }
  }

  async function resolveApproval(id: string, decision: "approve" | "reject", runId: string | null) {
    if (approvalBusy) return;
    setApprovalBusy(true);
    setRunError("");
    try {
      await onResolveApproval(id, decision);
      setPendingApproval(null);
      if (decision === "approve" && runId) {
        setRunStatus("resuming");
        await onResumeRun(runId, handleAgentEvent);
      } else {
        setRunStatus("cancelled");
        setRunError("The connected-app action was rejected. The run has been stopped.");
      }
    } catch (reason) {
      setRunError(reason instanceof Error ? reason.message : "The approval could not be processed.");
    } finally { setApprovalBusy(false); }
  }

  const activePending = pendingApproval || (activeRunId
    ? pendingToolCalls.find(call => call.run_id === activeRunId) || null
    : null);

  return <section className="hud-panel flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto rounded-xl p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="font-mono text-[10px] tracking-[.18em] text-cyan-300">MISSION WORKSPACES</p><h1 className="mt-1 font-display text-xl text-sky-50">Projects</h1><p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">Give Megan a goal, a working context, and an autonomy boundary. Projects keep conversations, memories, skills and agent runs grouped together.</p></div>
      <div className="rounded-lg border border-cyan-400/20 bg-slate-950/70 px-3 py-2 text-right"><div className="font-display text-xl text-cyan-200">{projects.length}</div><div className="font-mono text-[9px] text-slate-500">PROJECTS</div></div>
    </div>

    <form onSubmit={runMission} className="grid gap-2 rounded-xl border border-cyan-400/20 bg-slate-950/65 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-mono text-[9px] tracking-[.16em] text-cyan-300">AUTONOMOUS MISSION</p><h2 className="mt-1 text-sm font-semibold text-sky-50">Plan · Act · Verify</h2></div><span className="rounded border border-sky-400/15 px-2 py-1 font-mono text-[9px] text-slate-400">MAX 8 STEPS</span></div>
      <textarea value={mission} onChange={event=>setMission(event.target.value)} maxLength={8000} rows={3} placeholder="Describe the outcome you want Megan to achieve. For example: research the latest market changes, compare the options, and prepare a concise report…" className="w-full resize-y rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100"/>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-[10px] text-slate-400">Project context<select value={missionProjectId} onChange={event=>setMissionProjectId(event.target.value)} className="rounded border border-sky-400/20 bg-slate-900 px-2 py-1.5 text-[10px] text-sky-100"><option value="">No project · Copilot</option>{projects.map(project=><option key={project.id} value={project.id}>{project.name} · {project.autonomy_mode}</option>)}</select></label>
        <button disabled={busy||!mission.trim()} className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-2 text-[10px] font-semibold text-cyan-100 disabled:opacity-40"><Play className="h-3 w-3"/>{busy?(runStatus==="resuming"?"RESUMING…":"RUNNING…"):"RUN MISSION"}</button>
      </div>
      {runError&&<p role="alert" className="text-[10px] text-rose-300">{runError}</p>}
      {activeRunId&&<div className="flex flex-wrap items-center justify-between gap-2 border-t border-sky-400/10 pt-2 text-[10px]"><span className="text-slate-500">Run <code className="text-slate-300">{activeRunId.slice(0,8)}</code></span><span className="font-mono text-cyan-200">{runStatus.toUpperCase()}</span></div>}
      {streamedText&&<div aria-live="polite" aria-label="Megan live mission output" className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-cyan-400/15 bg-slate-950/80 p-3 text-[11px] leading-relaxed text-sky-100">{streamedText}</div>}
      {runEvents.length>0&&<div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-sky-400/10 bg-slate-950/80 p-2">
        {runEvents.map((item,index)=><div key={String(item.runId||"run")+"-"+index} className="flex items-start gap-2 border-b border-sky-400/5 py-1.5 last:border-0">
          <span className="mt-0.5 shrink-0 font-mono text-[8px] text-cyan-400">{String(item.type||"EVENT").replaceAll("_"," ").toUpperCase()}</span>
          <div className="min-w-0 flex-1"><p className="break-words text-[10px] text-slate-200">{item.title||item.message||item.finalSummary||item.reason||item.provider&&("Provider: "+item.provider+" · "+item.modelId)||item.status||"Agent update"}</p>{item.type==="agent_plan"&&Array.isArray(item.plan?.steps)&&<p className="mt-1 text-[9px] text-slate-500">{item.plan.steps.map((step:any,i:number)=>(i+1)+". "+step.title).join(" · ")}</p>}</div>
          {item.isFallback&&<span className="shrink-0 rounded border border-amber-400/20 px-1.5 py-0.5 text-[8px] text-amber-300">FALLBACK</span>}
        </div>)}
      </div>}
      {activePending&&<div className="space-y-2 rounded-lg border border-amber-400/30 bg-amber-500/5 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-[11px] text-amber-100">Approval required</strong><span className="font-mono text-[9px] text-amber-300">EXPIRES {new Date(activePending.expires_at).toLocaleTimeString()}</span></div>
        <p className="text-[10px] text-slate-300">{activePending.app_slug} · {activePending.action_name}</p>
        <p className="text-[10px] text-slate-400">{activePending.risk_summary}</p>
        <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={approvalBusy} onClick={()=>void resolveApproval(activePending.id,"reject",activePending.run_id||activeRunId)} className="rounded border border-rose-400/30 px-3 py-1.5 text-[10px] text-rose-200 disabled:opacity-40">REJECT</button><button type="button" disabled={approvalBusy} onClick={()=>void resolveApproval(activePending.id,"approve",activePending.run_id||activeRunId)} className="rounded border border-amber-300/40 bg-amber-400/10 px-3 py-1.5 text-[10px] font-semibold text-amber-100 disabled:opacity-40">{approvalBusy?"PROCESSING…":"APPROVE ONCE & RESUME"}</button></div>
      </div>}
    </form>

    <form onSubmit={submit} className="grid gap-2 rounded-xl border border-sky-400/15 bg-slate-950/55 p-3 md:grid-cols-2">
      <label className="space-y-1 text-[10px] text-slate-400">Project name<input value={name} onChange={event=>setName(event.target.value)} maxLength={120} required placeholder="e.g. MCRM launch" className="w-full rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100"/></label>
      <label className="space-y-1 text-[10px] text-slate-400">Autonomy mode<select value={mode} onChange={event=>setMode(event.target.value as Project["autonomy_mode"])} className="w-full rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100"><option value="advisor">Advisor · suggest only</option><option value="copilot">Copilot · approve changes</option><option value="autopilot">Autopilot · apply allowed actions</option></select></label>
      <label className="space-y-1 text-[10px] text-slate-400 md:col-span-2">Project goal<textarea value={goal} onChange={event=>setGoal(event.target.value)} maxLength={4000} rows={2} placeholder="Describe the outcome Megan should help achieve…" className="w-full resize-y rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100"/></label>
      <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-2"><p role="alert" className="text-[10px] text-rose-300">{error}</p><button disabled={busy||!name.trim()} className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-2 text-[10px] font-semibold text-cyan-100 disabled:opacity-40"><Plus className="h-3 w-3"/>{busy?"CREATING…":"CREATE PROJECT"}</button></div>
    </form>

    <div className="grid gap-3 xl:grid-cols-2">
      {projects.map(project=>{
        const selected=project.id===activeProjectId;
        const projectRuns=runs.filter(run=>run.project_id===project.id);
        return <article key={project.id} className={`rounded-xl border p-3 ${selected?"border-cyan-400/40 bg-cyan-500/8":"border-sky-400/15 bg-slate-950/55"}`}>
          <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex items-center gap-2"><FolderKanban className="h-4 w-4 shrink-0 text-cyan-300"/><h2 className="truncate text-sm font-semibold text-sky-50">{project.name}</h2></div><p className="mt-1 line-clamp-3 text-[11px] leading-relaxed text-slate-400">{project.goal_summary||"No goal summary added yet."}</p></div><span className="shrink-0 rounded border border-sky-400/20 px-2 py-1 font-mono text-[9px] text-slate-300">{project.autonomy_mode.toUpperCase()}</span></div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-sky-400/10 pt-2"><span className="text-[10px] text-slate-500">{projectRuns.length} agent run(s) · Updated {new Date(project.updated_at).toLocaleDateString()}</span><div className="flex gap-2"><button type="button" onClick={()=>onSelect(selected?null:project.id)} className="rounded border border-cyan-400/25 px-2.5 py-1.5 text-[10px] text-cyan-100">{selected?"ACTIVE PROJECT":"USE PROJECT"}</button><button type="button" onClick={()=>{if(window.confirm("Delete this project? Its conversations and memories will remain, but will be unlinked."))void onDelete(project.id);}} aria-label={"Delete "+project.name} className="rounded border border-rose-400/20 px-2 py-1.5 text-rose-300"><Trash2 className="h-3 w-3"/></button></div></div>
          {projectRuns.slice(0,3).map(run=><div key={run.id} className="mt-2 flex items-center justify-between gap-2 text-[9px] text-slate-500"><span className="truncate">{run.goal}</span><span className="shrink-0 font-mono text-cyan-200">{run.status.toUpperCase()}</span></div>)}
        </article>;
      })}
      {projects.length===0&&<div className="rounded-xl border border-dashed border-sky-400/20 p-8 text-center text-xs text-slate-500 xl:col-span-2">No projects yet. Create a mission workspace above to give Megan a goal and dedicated context.</div>}
    </div>
  </section>;
}

interface RoutinesWorkspaceProps {
  routines: ScheduledRoutine[];
  projects: Project[];
  onCreate: (draft: RoutineDraft) => Promise<void>;
  onUpdate: (id: string, patch: Partial<ScheduledRoutine>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}
export function RoutinesWorkspace({ routines, projects, onCreate, onUpdate, onDelete }: RoutinesWorkspaceProps) {
  const defaultZone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } })();
  const [name, setName] = useState("");
  const [cron, setCron] = useState("0 9 * * 1-5");
  const [timezone, setTimezone] = useState(defaultZone === "UTC" ? "Africa/Nairobi" : defaultZone);
  const [prompt, setPrompt] = useState("");
  const [projectId, setProjectId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      await onCreate({ name: name.trim(), cron_expr: cron.trim(), timezone: timezone.trim(), prompt: prompt.trim(), project_id: projectId || null });
      setName(""); setPrompt("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Routine could not be scheduled.");
    } finally { setBusy(false); }
  }

  return <section className="hud-panel flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto rounded-xl p-4">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-mono text-[10px] tracking-[.18em] text-cyan-300">PROACTIVE AUTOMATION</p><h1 className="mt-1 font-display text-xl text-sky-50">Scheduled routines</h1><p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">Schedule recurring research, summaries and project check-ins. The Worker evaluates due routines on its scheduler and still routes write actions through approval.</p></div><div className="rounded-lg border border-cyan-400/20 bg-slate-950/70 px-3 py-2 text-right"><div className="font-display text-xl text-cyan-200">{routines.filter(r=>r.is_enabled).length}</div><div className="font-mono text-[9px] text-slate-500">ENABLED</div></div></div>
    <form onSubmit={submit} className="grid gap-2 rounded-xl border border-sky-400/15 bg-slate-950/55 p-3 md:grid-cols-2">
      <label className="space-y-1 text-[10px] text-slate-400">Routine name<input value={name} onChange={e=>setName(e.target.value)} required maxLength={120} placeholder="e.g. Morning business briefing" className="w-full rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100"/></label>
      <label className="space-y-1 text-[10px] text-slate-400">Project (optional)<select value={projectId} onChange={e=>setProjectId(e.target.value)} className="w-full rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100"><option value="">No project</option>{projects.map(project=><option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
      <label className="space-y-1 text-[10px] text-slate-400">Cron schedule<input value={cron} onChange={e=>setCron(e.target.value)} required placeholder="0 9 * * 1-5" className="w-full rounded border border-sky-400/20 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"/></label>
      <label className="space-y-1 text-[10px] text-slate-400">IANA time zone<input value={timezone} onChange={e=>setTimezone(e.target.value)} required placeholder="Africa/Nairobi" className="w-full rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100"/></label>
      <label className="space-y-1 text-[10px] text-slate-400 md:col-span-2">What should Megan do?<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} required rows={3} maxLength={8000} placeholder="Research relevant developments, summarize sources, and prepare a concise briefing…" className="w-full resize-y rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100"/></label>
      <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-2"><p role="alert" className="text-[10px] text-rose-300">{error}</p><button disabled={busy||!name.trim()||!prompt.trim()} className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-2 text-[10px] font-semibold text-cyan-100 disabled:opacity-40"><Plus className="h-3 w-3"/>{busy?"SCHEDULING…":"CREATE ROUTINE"}</button></div>
    </form>
    <div className="grid gap-2 xl:grid-cols-2">
      {routines.map(routine=><article key={routine.id} className="rounded-xl border border-sky-400/15 bg-slate-950/55 p-3">
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex items-center gap-2"><CalendarClock className="h-4 w-4 shrink-0 text-cyan-300"/><h2 className="truncate text-sm font-semibold text-sky-50">{routine.name}</h2></div><p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-400">{routine.prompt}</p></div><span className={`shrink-0 rounded border px-2 py-1 font-mono text-[9px] ${routine.is_enabled?"border-emerald-400/20 text-emerald-300":"border-slate-500/20 text-slate-500"}`}>{routine.is_enabled?"ENABLED":"PAUSED"}</span></div>
        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-sky-400/10 pt-2 text-[10px] text-slate-500"><span>CRON <b className="ml-1 font-mono text-slate-300">{routine.cron_expr}</b></span><span>ZONE <b className="ml-1 text-slate-300">{routine.timezone}</b></span><span className="flex items-center gap-1"><Clock3 className="h-3 w-3"/>Next {routine.next_run_at?new Date(routine.next_run_at).toLocaleString():"Not scheduled"}</span><span>Last {routine.last_run_at?new Date(routine.last_run_at).toLocaleString():"Never"} · {routine.last_status||"—"}</span></div>
        <div className="mt-2 flex justify-end gap-2"><button type="button" onClick={()=>void onUpdate(routine.id,{is_enabled:!routine.is_enabled})} className="rounded border border-cyan-400/25 px-2.5 py-1.5 text-[10px] text-cyan-100">{routine.is_enabled?"PAUSE":"RESUME"}</button><button type="button" onClick={()=>{if(window.confirm("Delete this scheduled routine?"))void onDelete(routine.id);}} aria-label={"Delete "+routine.name} className="rounded border border-rose-400/20 px-2 py-1.5 text-rose-300"><Trash2 className="h-3 w-3"/></button></div>
      </article>)}
      {routines.length===0&&<div className="rounded-xl border border-dashed border-sky-400/20 p-8 text-center text-xs text-slate-500 xl:col-span-2">No routines yet. Create a scheduled routine above.</div>}
    </div>
  </section>;
}

interface VideoStudioProps {
  providerChoices: Array<{value:"agnes"|"modelscope";label:string}>;
  jobs: VideoJob[];
  onGenerate: (input:{provider:"agnes"|"modelscope";model:string;prompt:string;duration:number;size:string})=>Promise<{id:string;provider:"agnes"|"modelscope";task_id:string;status:string;model:string}>;
  onCheck: (input:{provider:"agnes"|"modelscope";task_id:string;model:string})=>Promise<{task_status:string;video_url?:string|null;error?:string|null}>;
}
export function VideoStudioWorkspace({providerChoices,jobs,onGenerate,onCheck}:VideoStudioProps) {
  const [provider,setProvider]=useState<"agnes"|"modelscope">(providerChoices[0]?.value||"agnes");
  const [model,setModel]=useState("agnes-video-2.5-flash");
  const [prompt,setPrompt]=useState("");
  const [duration,setDuration]=useState(5);
  const [size,setSize]=useState("720P");
  const [task,setTask]=useState<{provider:"agnes"|"modelscope";task_id:string;model:string;status:string}|null>(null);
  const [videoUrl,setVideoUrl]=useState<string|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  useEffect(()=>{if(!providerChoices.some(choice=>choice.value===provider)&&providerChoices[0])setProvider(providerChoices[0].value);},[providerChoices,provider]);

  useEffect(()=>{
    if(!task || videoUrl || ["SUCCEED","FAILED"].includes(task.status)) return;
    let cancelled=false;
    let timer:number|undefined;
    const poll=async()=>{
      try {
        const result=await onCheck({provider:task.provider,task_id:task.task_id,model:task.model});
        if(cancelled)return;
        if(result.task_status==="SUCCEED"){setVideoUrl(result.video_url||null);setTask(current=>current?{...current,status:"SUCCEED"}:current);if(!result.video_url)setError("The provider marked the video complete but did not return a playback URL.");}
        else if(result.task_status==="FAILED"){setTask(current=>current?{...current,status:"FAILED"}:current);setError(result.error||"Video generation failed.");}
        else {setTask(current=>current?{...current,status:result.task_status}:current);timer=window.setTimeout(poll,10000);}
      } catch(reason){if(!cancelled){setError(reason instanceof Error?reason.message:"Could not check video status.");timer=window.setTimeout(poll,15000);}}
    };
    timer=window.setTimeout(poll,5000);
    return ()=>{cancelled=true;if(timer!==undefined)window.clearTimeout(timer);};
  },[task?.task_id,task?.provider,task?.model,task?.status,videoUrl,onCheck]);

  async function submit(event:React.FormEvent){
    event.preventDefault();setBusy(true);setError("");setTask(null);setVideoUrl(null);
    try { const result=await onGenerate({provider,model,prompt:prompt.trim(),duration,size});setTask({...result}); }
    catch(reason){setError(reason instanceof Error?reason.message:"Video generation could not start.");}
    finally{setBusy(false);}
  }

  return <section className="hud-panel flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto rounded-xl p-4">
    <div className="flex items-start justify-between gap-3"><div><p className="font-mono text-[10px] tracking-[.18em] text-cyan-300">VIDEO GENERATION</p><h1 className="mt-1 font-display text-xl text-sky-50">Video Studio</h1><p className="mt-1 max-w-2xl text-xs text-slate-400">Generate with an encrypted Agnes AI or ModelScope connection. Megan checks the provider task and displays the resulting video when it is ready.</p></div><Video className="h-7 w-7 text-cyan-300"/></div>
    {providerChoices.length===0?<div className="rounded-lg border border-amber-400/20 bg-amber-500/5 p-3 text-xs text-amber-100">Connect Agnes AI or ModelScope in Model Settings before generating a video.</div>:<form onSubmit={submit} className="grid gap-3 rounded-xl border border-sky-400/15 bg-slate-950/55 p-3 md:grid-cols-2">
      <label className="space-y-1 text-[10px] text-slate-400">Provider<select value={provider} onChange={e=>{const next=e.target.value as "agnes"|"modelscope";setProvider(next);setModel(next==="agnes"?"agnes-video-2.5-flash":"Lightricks/LTX-2.3");setSize(next==="agnes"?"720P":"1280x720");}} className="w-full rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100">{providerChoices.map(choice=><option key={choice.value} value={choice.value}>{choice.label}</option>)}</select></label>
      <label className="space-y-1 text-[10px] text-slate-400">Model<select value={model} onChange={e=>setModel(e.target.value)} className="w-full rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100">{provider==="agnes"?<><option value="agnes-video-2.5-flash">Agnes 2.5 Flash</option><option value="agnes-video-2.5">Agnes 2.5</option></>:<option value="Lightricks/LTX-2.3">Lightricks LTX 2.3</option>}</select></label>
      <label className="space-y-1 text-[10px] text-slate-400">Duration<select value={duration} onChange={e=>setDuration(Number(e.target.value))} className="w-full rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100">{(provider==="agnes"?[4,5,6,8,10,12]:[3,5,10,15]).map(value=><option key={value} value={value}>{value} seconds</option>)}</select></label>
      <label className="space-y-1 text-[10px] text-slate-400">Resolution<select value={size} onChange={e=>setSize(e.target.value)} className="w-full rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100">{(provider==="agnes"?["720P","1080P","1K","2K"]:["1280x720","720x1280","768x1280","1280x768","1024x1024"]).map(value=><option key={value} value={value}>{value}</option>)}</select></label>
      <label className="space-y-1 text-[10px] text-slate-400 md:col-span-2">Describe the video<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} required maxLength={4000} rows={4} placeholder="Describe the scene, movement, visual style and camera direction…" className="w-full resize-y rounded border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100"/></label>
      <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-2"><p role="alert" className="text-[10px] text-rose-300">{error}</p><button disabled={busy||!prompt.trim()} className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-2 text-[10px] font-semibold text-cyan-100 disabled:opacity-40"><Play className="h-3 w-3"/>{busy?"STARTING…":"GENERATE VIDEO"}</button></div>
    </form>}
    {task&&<div className="rounded-xl border border-sky-400/15 bg-slate-950/55 p-3"><div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold text-sky-100">Generation task</span><span className="font-mono text-[10px] text-cyan-300">{task.status}</span></div><p className="mt-1 break-all text-[10px] text-slate-500">{task.provider} · {task.model} · {task.task_id}</p>{videoUrl?<video controls playsInline src={videoUrl} className="mt-3 max-h-[460px] w-full rounded-lg bg-black"/>:<p className="mt-2 text-[10px] text-slate-400">Megan is checking the task status automatically.</p>}</div>}
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2"><h2 className="font-mono text-[10px] tracking-[.16em] text-cyan-300">SAVED VIDEO JOBS</h2><span className="text-[9px] text-slate-500">{jobs.length} stored</span></div>
      {jobs.slice(0,8).map(job=><article key={job.id} className="rounded-xl border border-sky-400/15 bg-slate-950/55 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[10px] font-semibold text-sky-100">{job.provider==="agnes"?"Agnes AI":"ModelScope"} · {job.model_id}</span><span className={`rounded border px-2 py-1 font-mono text-[9px] ${job.status==="completed"?"border-emerald-400/20 text-emerald-300":job.status==="failed"?"border-rose-400/20 text-rose-300":"border-cyan-400/20 text-cyan-200"}`}>{job.status.toUpperCase()}</span></div>
        <p className="mt-1 line-clamp-2 text-[10px] text-slate-400">{job.prompt}</p>
        <p className="mt-1 text-[9px] text-slate-600">{job.duration_sec?job.duration_sec+"s · ":""}{job.resolution||"Default resolution"} · {new Date(job.created_at).toLocaleString()}</p>
        {job.video_url&&<video controls playsInline src={job.video_url} poster={job.thumbnail_url||undefined} className="mt-2 max-h-72 w-full rounded-lg bg-black"/>}
      </article>)}
      {jobs.length===0&&<p className="rounded-lg border border-dashed border-sky-400/15 p-4 text-center text-[10px] text-slate-500">Generated videos will remain in your private history after you refresh Megan.</p>}
    </section>
  </section>;
}
