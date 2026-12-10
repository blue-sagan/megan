import { Bot, MessageSquare, Plus, Sparkles, Trash2 } from 'lucide-react';
import { getFeaturedSkills } from '../utils/featuredSkills.js';
type Provider = {provider:string;display_name:string;protocol:string;key_hint?:string;model_profiles?:Record<string,string>};
type Skill = {id:string;name:string;description?:string;enabled:boolean};
type Thread = {id:string;title:string;updated_at:string};
interface Props {providers:Provider[];skills:Skill[];threads:Thread[];currentThreadId:string|null;onSelectThread:(id:string)=>void;onNewChat:()=>void;onRemoveProvider:(provider:string)=>void;}
export function LeftRail({providers,skills,threads,currentThreadId,onSelectThread,onNewChat,onRemoveProvider}:Props){
 const featuredSkills = getFeaturedSkills(skills, 6);
 const hiddenSkillCount = Math.max(0, skills.filter(skill=>skill.enabled).length - featuredSkills.length);
 return <aside className="flex flex-col gap-3 min-h-0 overflow-y-auto hud-scroll pr-0.5">
  <section className="hud-panel rounded-xl p-3.5">
   <div className="mb-3 flex items-center justify-between"><h2 className="font-display text-xs font-semibold tracking-[.12em] text-sky-100 flex items-center gap-2"><Bot className="h-4 w-4 text-cyan-300"/>MODEL PROVIDERS</h2><span className="font-mono text-[10px] text-cyan-300">{providers.length} CONNECTED</span></div>
   {providers.length?providers.map(p=><div key={p.provider} className="mb-2 rounded-lg border border-sky-400/15 bg-slate-950/60 p-2.5"><div className="flex justify-between gap-2"><strong className="text-xs text-sky-100">{p.display_name}</strong><span className="font-mono text-[9px] text-emerald-300">READY</span></div><div className="mt-1 flex items-center justify-between gap-2"><p className="text-[10px] text-slate-400">{p.protocol.toUpperCase()} · key ••••{p.key_hint||'••••'}</p><button type="button" onClick={()=>onRemoveProvider(p.provider)} className="text-[9px] text-rose-300 hover:text-rose-200" title="Remove provider"><Trash2 className="h-3 w-3"/></button></div><div className="mt-2 flex flex-wrap gap-1">{Object.entries(p.model_profiles||{}).map(([profile,model])=><span key={profile} className="rounded border border-cyan-400/15 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[9px] text-cyan-200">{profile}: {model}</span>)}</div></div>):<p className="text-xs text-slate-400">No AI providers connected yet. Add a provider in Model settings.</p>}
  </section>
  <section className="hud-panel rounded-xl p-3.5">
   <div className="mb-3 flex items-center justify-between"><h2 className="font-display text-xs font-semibold tracking-[.12em] text-sky-100 flex items-center gap-2"><Sparkles className="h-4 w-4 text-cyan-300"/>GITHUB SKILLS</h2><span className="font-mono text-[10px] text-cyan-300">{skills.filter(s=>s.enabled).length} ACTIVE</span></div>
   {featuredSkills.length?featuredSkills.map(s=><div key={s.id} className="mb-2 rounded-lg border border-sky-400/10 bg-slate-950/55 px-2.5 py-2"><div className="flex items-center gap-2"><span className={s.enabled?'h-1.5 w-1.5 rounded-full bg-emerald-400':'h-1.5 w-1.5 rounded-full bg-slate-600'}/><span className="text-[11px] text-slate-200">{s.name}</span></div>{s.description&&<p className="mt-1 text-[10px] text-slate-500">{s.description}</p>}</div>):<p className="text-xs text-slate-400">No active specialist skills. Enable your preferred skills in the Skills workspace.</p>}{hiddenSkillCount>0&&<p className="mt-2 font-mono text-[9px] text-slate-500">+{hiddenSkillCount} more active skills kept in the library</p>}
  </section>
  <section className="hud-panel rounded-xl p-3.5 flex-1 min-h-[160px]">
   <div className="mb-3 flex items-center justify-between"><h2 className="font-display text-xs font-semibold tracking-[.12em] text-sky-100 flex items-center gap-2"><MessageSquare className="h-4 w-4 text-cyan-300"/>RECENT CONVERSATIONS</h2><button type="button" onClick={onNewChat} className="rounded border border-cyan-400/30 bg-cyan-500/10 p-1 text-cyan-200 hover:bg-cyan-500/20" title="New conversation"><Plus className="h-3 w-3"/></button></div>
   {threads.length?threads.map(t=><button key={t.id} type="button" onClick={()=>onSelectThread(t.id)} className={`mb-1.5 block w-full rounded-lg border px-2.5 py-2 text-left transition ${currentThreadId===t.id?'border-cyan-400/45 bg-cyan-500/10':'border-sky-400/10 bg-slate-950/50 hover:border-sky-400/30'}`}><span className="block truncate text-[11px] text-slate-200">{t.title||'Conversation'}</span><span className="mt-1 block font-mono text-[9px] text-slate-500">{new Date(t.updated_at).toLocaleString()}</span></button>):<p className="text-xs text-slate-400">Your saved conversations will appear here.</p>}
  </section>
 </aside>;
}
