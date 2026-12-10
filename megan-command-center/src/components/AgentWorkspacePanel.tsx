import { useState } from "react";
import { CalendarClock, FolderKanban, Plus, Trash2, Pause, Play, ShieldCheck } from "lucide-react";

export type AgentProject = {
  id: string;
  name: string;
  goal_summary: string;
  autonomy_mode: "advisor" | "copilot" | "autopilot";
  active_skill_ids?: string[];
  updated_at: string;
};

export type AgentRoutine = {
  id: string;
  project_id: string | null;
  name: string;
  cron_expr: string;
  timezone: string;
  prompt: string;
  is_enabled: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
  last_status: string | null;
};

type WorkspaceProps = {
  view: "projects" | "routines";
  projects: AgentProject[];
  routines: AgentRoutine[];
  skills: Array<{id:string;name:string;enabled:boolean}>;
  busy: boolean;
  selectedProjectId?: string | null;
  onSelectProject?: (id:string|null)=>void;
  onCreateProject: (input: {name:string;goal_summary:string;autonomy_mode:AgentProject["autonomy_mode"];active_skill_ids:string[]}) => Promise<void>;
  onUpdateProject: (id:string, patch:Partial<Pick<AgentProject,"name"|"goal_summary"|"autonomy_mode"|"active_skill_ids">>) => Promise<void>;
  onDeleteProject: (id:string) => Promise<void>;
  onCreateRoutine: (input: {name:string;project_id:string|null;cron_expr:string;timezone:string;prompt:string}) => Promise<void>;
  onUpdateRoutine: (id:string, patch:Partial<Pick<AgentRoutine,"is_enabled"|"cron_expr"|"timezone"|"prompt"|"name">>) => Promise<void>;
  onDeleteRoutine: (id:string) => Promise<void>;
};

const field = "w-full rounded-lg border border-sky-400/20 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none";
const label = "block space-y-1.5 text-[10px] font-mono text-slate-400";

export function AgentWorkspacePanel(props: WorkspaceProps) {
  const { view, projects, routines, skills, busy, selectedProjectId = null, onSelectProject = () => {}, onCreateProject, onUpdateProject, onDeleteProject, onCreateRoutine, onUpdateRoutine, onDeleteRoutine } = props;
  const [projectName, setProjectName] = useState("");
  const [projectGoal, setProjectGoal] = useState("");
  const [projectMode, setProjectMode] = useState<AgentProject["autonomy_mode"]>("copilot");
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([]);
  const [routineName, setRoutineName] = useState("");
  const [routinePrompt, setRoutinePrompt] = useState("");
  const [routineCron, setRoutineCron] = useState("0 9 * * 1-5");
  const [routineTimezone, setRoutineTimezone] = useState("Africa/Nairobi");
  const [routineProject, setRoutineProject] = useState("");
  const [notice, setNotice] = useState("");

  async function submitProject(event: React.FormEvent) {
    event.preventDefault();
    if (!projectName.trim()) return;
    setNotice("");
    try {
      await onCreateProject({ name: projectName.trim(), goal_summary: projectGoal.trim(), autonomy_mode: projectMode, active_skill_ids: selectedSkillIds });
      setProjectName("");
      setProjectGoal("");
      setProjectMode("copilot");
      setSelectedSkillIds([]);
      setNotice("Project workspace created.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Project could not be created.");
    }
  }

  async function submitRoutine(event: React.FormEvent) {
    event.preventDefault();
    if (!routineName.trim() || !routinePrompt.trim()) return;
    setNotice("");
    try {
      await onCreateRoutine({
        name: routineName.trim(),
        project_id: routineProject || null,
        cron_expr: routineCron.trim(),
        timezone: routineTimezone.trim(),
        prompt: routinePrompt.trim()
      });
      setRoutineName("");
      setRoutinePrompt("");
      setNotice("Routine scheduled.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Routine could not be scheduled.");
    }
  }

  return (
    <section className="hud-panel flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl">
      <header className="flex items-center justify-between gap-3 border-b border-sky-400/15 bg-slate-950/60 px-4 py-3">
        <div className="flex items-center gap-2">
          {view === "projects" ? <FolderKanban className="h-4 w-4 text-cyan-300"/> : <CalendarClock className="h-4 w-4 text-cyan-300"/>}
          <div>
            <h2 className="font-display text-sm font-semibold text-sky-100">{view === "projects" ? "PROJECT WORKSPACES" : "SCHEDULED ROUTINES"}</h2>
            <p className="mt-0.5 text-[10px] text-slate-500">{view === "projects" ? "Keep missions, autonomy boundaries and context together." : "Run recurring tasks in the background with approval controls."}</p>
          </div>
        </div>
        <span className="font-mono text-[9px] text-cyan-300">{view === "projects" ? projects.length + " PROJECTS" : routines.length + " ROUTINES"}</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto hud-scroll p-4">
        {view === "projects" ? (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
            <form onSubmit={submitProject} className="space-y-3 rounded-xl border border-cyan-400/20 bg-slate-950/60 p-3.5">
              <div className="flex items-center gap-2"><Plus className="h-4 w-4 text-cyan-300"/><h3 className="font-mono text-[10px] text-cyan-200">CREATE PROJECT</h3></div>
              <label className={label}>PROJECT NAME<input className={field} value={projectName} onChange={event=>setProjectName(event.target.value)} maxLength={160} required placeholder="e.g. Megan mobile companion"/></label>
              <label className={label}>MISSION / GOAL<textarea className={field} value={projectGoal} onChange={event=>setProjectGoal(event.target.value)} maxLength={12000} rows={4} placeholder="What outcome should this project achieve?"/></label>
              <label className={label}>AUTONOMY MODE<select className={field} value={projectMode} onChange={event=>setProjectMode(event.target.value as AgentProject["autonomy_mode"])}><option value="advisor">Advisor · recommendations only</option><option value="copilot">Copilot · approval before changes</option><option value="autopilot">Autopilot · follows app policies</option></select></label>
              {skills.filter(skill=>skill.enabled).length>0&&<fieldset className="space-y-1.5 rounded-lg border border-sky-400/15 bg-slate-950/45 p-2.5">
                <legend className="px-1 font-mono text-[9px] text-cyan-200">PROJECT SKILLS · OPTIONAL</legend>
                <div className="max-h-32 space-y-1 overflow-y-auto hud-scroll">
                  {skills.filter(skill=>skill.enabled).map(skill=><label key={skill.id} className="flex items-center gap-2 text-[10px] text-slate-300">
                    <input type="checkbox" checked={selectedSkillIds.includes(skill.id)} onChange={event=>setSelectedSkillIds(current=>event.target.checked?[...current,skill.id].slice(0,100):current.filter(id=>id!==skill.id))}/>
                    <span className="truncate">{skill.name}</span>
                  </label>)}
                </div>
              </fieldset>}
              <p className="flex items-start gap-2 text-[9px] leading-relaxed text-slate-500"><ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-cyan-300"/>Autopilot still obeys each connected app policy. Write actions stay approval-gated unless that app is explicitly set to automatic.</p>
              <button disabled={busy||!projectName.trim()} className="w-full rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-2 text-[10px] font-semibold text-cyan-100 disabled:opacity-40">{busy?"SAVING…":"CREATE PROJECT"}</button>
            </form>
            <div className="space-y-2">
              {projects.length ? projects.map(project=>(
                <article key={project.id} className="rounded-xl border border-sky-400/15 bg-slate-950/55 p-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0"><h3 className="truncate text-sm font-semibold text-sky-100">{project.name}</h3><p className="mt-1 text-[10px] leading-relaxed text-slate-400">{project.goal_summary || "No mission statement yet."}</p></div>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={()=>onSelectProject(selectedProjectId===project.id?null:project.id)} className={`rounded border px-2 py-1 font-mono text-[9px] ${selectedProjectId===project.id?'border-cyan-300/45 bg-cyan-500/15 text-cyan-100':'border-sky-400/20 text-slate-400'}`}>{selectedProjectId===project.id?'SELECTED':'USE PROJECT'}</button>
                      <button type="button" onClick={()=>{if(window.confirm("Delete this project? Conversations and memories will be kept but detached from it."))void onDeleteProject(project.id).catch(error=>setNotice(error instanceof Error?error.message:"Project deletion failed."));}} title="Delete project" className="rounded border border-rose-400/20 p-1.5 text-rose-300"><Trash2 className="h-3.5 w-3.5"/></button>
                    </div>
                  </div>
                  <details className="mt-3 border-t border-sky-400/10 pt-2">
                    <summary className="cursor-pointer font-mono text-[9px] text-cyan-200">PROJECT SETTINGS · {(project.active_skill_ids||[]).length} SKILLS</summary>
                    <div className="mt-2 grid gap-1 sm:grid-cols-2">
                      {skills.filter(skill=>skill.enabled).map(skill=><label key={skill.id} className="flex items-center gap-2 text-[10px] text-slate-300">
                        <input type="checkbox" checked={(project.active_skill_ids||[]).includes(skill.id)} onChange={event=>{
                          const nextIds=event.target.checked?[...(project.active_skill_ids||[]),skill.id].slice(0,100):(project.active_skill_ids||[]).filter(id=>id!==skill.id);
                          void onUpdateProject(project.id,{active_skill_ids:nextIds}).catch(error=>setNotice(error instanceof Error?error.message:"Could not update project skills."));
                        }}/>
                        <span className="truncate">{skill.name}</span>
                      </label>)}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[9px] text-slate-500">UPDATED {new Date(project.updated_at).toLocaleDateString()}</span>
                      <label className="flex items-center gap-2 font-mono text-[9px] text-slate-400">AUTONOMY<select aria-label={"Autonomy mode for "+project.name} className="rounded border border-sky-400/20 bg-slate-900 px-2 py-1 text-[10px] text-cyan-100" value={project.autonomy_mode} onChange={event=>void onUpdateProject(project.id,{autonomy_mode:event.target.value as AgentProject["autonomy_mode"]}).catch(error=>setNotice(error instanceof Error?error.message:"Could not update project."))}><option value="advisor">Advisor</option><option value="copilot">Copilot</option><option value="autopilot">Autopilot</option></select></label>
                    </div>
                  </details>
                </article>
              )) : <div className="rounded-xl border border-dashed border-sky-400/20 p-8 text-center"><FolderKanban className="mx-auto h-7 w-7 text-slate-600"/><p className="mt-2 text-xs text-slate-300">No projects yet.</p><p className="mt-1 text-[10px] text-slate-500">Create a project to group conversations, memories and agent runs under one mission.</p></div>}
            </div>
          </div>
        ) : (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
            <form onSubmit={submitRoutine} className="space-y-3 rounded-xl border border-cyan-400/20 bg-slate-950/60 p-3.5">
              <div className="flex items-center gap-2"><Plus className="h-4 w-4 text-cyan-300"/><h3 className="font-mono text-[10px] text-cyan-200">CREATE ROUTINE</h3></div>
              <label className={label}>ROUTINE NAME<input className={field} value={routineName} onChange={event=>setRoutineName(event.target.value)} maxLength={160} required placeholder="e.g. Morning project review"/></label>
              <label className={label}>WHAT SHOULD MEGAN DO?<textarea className={field} value={routinePrompt} onChange={event=>setRoutinePrompt(event.target.value)} maxLength={12000} rows={4} required placeholder="Review project progress, identify blockers and prepare a concise report…"/></label>
              <label className={label}>CRON SCHEDULE<input className={field} value={routineCron} onChange={event=>setRoutineCron(event.target.value)} required placeholder="0 9 * * 1-5"/><span className="block font-sans text-[9px] text-slate-500">Five-field cron: minute hour day month weekday. Example: 0 9 * * 1-5.</span></label>
              <label className={label}>TIME ZONE<input className={field} value={routineTimezone} onChange={event=>setRoutineTimezone(event.target.value)} required placeholder="Africa/Nairobi"/></label>
              <label className={label}>PROJECT (OPTIONAL)<select className={field} value={routineProject} onChange={event=>setRoutineProject(event.target.value)}><option value="">No project</option>{projects.map(project=><option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
              <button disabled={busy||!routineName.trim()||!routinePrompt.trim()} className="w-full rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-2 text-[10px] font-semibold text-cyan-100 disabled:opacity-40">{busy?"SCHEDULING…":"SCHEDULE ROUTINE"}</button>
            </form>
            <div className="space-y-2">
              {routines.length ? routines.map(routine=>(
                <article key={routine.id} className="rounded-xl border border-sky-400/15 bg-slate-950/55 p-3.5">
                  <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="truncate text-sm font-semibold text-sky-100">{routine.name}</h3><p className="mt-1 text-[10px] text-slate-400">{routine.prompt}</p></div><button type="button" onClick={()=>void onDeleteRoutine(routine.id).catch(error=>setNotice(error instanceof Error?error.message:"Routine deletion failed."))} title="Delete routine" className="rounded border border-rose-400/20 p-1.5 text-rose-300"><Trash2 className="h-3.5 w-3.5"/></button></div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-sky-400/10 pt-2">
                    <div><p className="font-mono text-[9px] text-cyan-200">{routine.cron_expr} · {routine.timezone}</p><p className="mt-1 text-[9px] text-slate-500">NEXT · {routine.next_run_at ? new Date(routine.next_run_at).toLocaleString() : "Not scheduled"} · LAST · {routine.last_status || "Never run"}</p></div>
                    <button type="button" onClick={()=>void onUpdateRoutine(routine.id,{is_enabled:!routine.is_enabled}).catch(error=>setNotice(error instanceof Error?error.message:"Routine update failed."))} className={`flex items-center gap-1 rounded border px-2 py-1.5 font-mono text-[9px] ${routine.is_enabled?"border-emerald-400/30 text-emerald-200":"border-slate-500/30 text-slate-300"}`}>{routine.is_enabled?<Pause className="h-3 w-3"/>:<Play className="h-3 w-3"/>}{routine.is_enabled?"PAUSE":"ENABLE"}</button>
                  </div>
                </article>
              )) : <div className="rounded-xl border border-dashed border-sky-400/20 p-8 text-center"><CalendarClock className="mx-auto h-7 w-7 text-slate-600"/><p className="mt-2 text-xs text-slate-300">No routines scheduled.</p><p className="mt-1 text-[10px] text-slate-500">Create a recurring task. Write actions will wait for approval under advisor and copilot project modes.</p></div>}
            </div>
          </div>
        )}
        {notice&&<p role="status" className="mt-3 rounded-lg border border-cyan-400/20 bg-cyan-500/10 px-3 py-2 text-[10px] text-cyan-100">{notice}</p>}
        <div className="mt-4 rounded-lg border border-sky-400/10 bg-slate-950/45 p-2.5 text-[9px] leading-relaxed text-slate-500">Routine execution is bounded by Megan's eight-step agent limit, the active project's autonomy mode and each app's approval policy. Missed cron windows are run after the next scheduler tick; each routine is locked to prevent duplicate simultaneous runs.</div>
      </div>
    </section>
  );
}
