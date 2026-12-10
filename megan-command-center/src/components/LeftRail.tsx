import { Bot, ChevronDown, ChevronUp, MessageSquare, Plus, Sparkles, Trash2, Search, Pencil, Pin, Folder, LayoutDashboard, FolderKanban, CalendarClock, Clapperboard, Brain, Settings2, Plug } from 'lucide-react';
import { useMemo, useState } from 'react';
type Provider = {provider:string;display_name:string;protocol:string;key_hint?:string;model_profiles?:Record<string,string>;last_used_at?:string|null;failure_count?:number;cooldown_until?:string|null};
type Skill = {id:string;name:string;description?:string;enabled:boolean};
type Thread = {id:string;title:string;updated_at:string;is_pinned?:boolean;folder_name?:string|null};
type WorkspaceView = 'companion'|'projects'|'routines'|'skills'|'video'|'models'|'memory'|'apps';
interface Props {
 providers:Provider[];skills:Skill[];threads:Thread[];currentThreadId:string|null;
 workspaceView:WorkspaceView;onWorkspaceViewChange:(view:WorkspaceView)=>void;
 onSelectThread:(id:string)=>void;onNewChat:()=>void;onRemoveProvider:(provider:string)=>void;
 onTestProvider:(provider:string)=>Promise<string>;onRotateProvider:(provider:string,apiKey:string)=>Promise<void>;
 onUpdateThread:(id:string,patch:Partial<Pick<Thread,'title'|'is_pinned'|'folder_name'>>)=>Promise<void>;
 onDeleteThread:(id:string)=>Promise<void>;
}
export function LeftRail({providers,skills,threads,currentThreadId,workspaceView,onWorkspaceViewChange,onSelectThread,onNewChat,onRemoveProvider,onTestProvider,onRotateProvider,onUpdateThread,onDeleteThread}:Props){
 const [skillsExpanded,setSkillsExpanded]=useState(false);
 const [providersExpanded,setProvidersExpanded]=useState(false);
 const [search,setSearch]=useState('');
 const [providerStatus,setProviderStatus]=useState<Record<string,string>>({});
 const [providerBusy,setProviderBusy]=useState('');
 const [rotateProviderId,setRotateProviderId]=useState<string|null>(null);
 const [rotateKey,setRotateKey]=useState('');
 const activeSkills=skills.filter(skill=>skill.enabled);
 const filteredThreads=useMemo(()=>threads.filter(thread=>thread.title.toLowerCase().includes(search.trim().toLowerCase())),[threads,search]);
 const rename=async(thread:Thread)=>{const title=window.prompt('Conversation name',thread.title);if(title===null||!title.trim()||title.trim()===thread.title)return;await onUpdateThread(thread.id,{title:title.trim()});};
 const moveFolder=async(thread:Thread)=>{const folder=window.prompt('Folder name (leave blank for no folder)',thread.folder_name||'');if(folder===null)return;await onUpdateThread(thread.id,{folder_name:folder.trim()||null});};
 return <aside className="flex flex-col gap-3 min-h-0 overflow-y-auto hud-scroll pr-0.5">
  <nav aria-label="Megan workspace" className="hud-panel rounded-xl p-2.5 space-y-1">
   {([
    {id:'companion',label:'Companion',icon:LayoutDashboard},
    {id:'projects',label:'Projects',icon:FolderKanban},
    {id:'routines',label:'Routines',icon:CalendarClock},
    {id:'skills',label:'Skills',icon:Sparkles},
    {id:'video',label:'Video Studio',icon:Clapperboard},
    {id:'models',label:'Model Settings',icon:Settings2},
    {id:'memory',label:'Memory',icon:Brain},
    {id:'apps',label:'App Connections',icon:Plug}
   ] as const).map(item=>{
    const Icon=item.icon;
    return <button key={item.id} type="button" onClick={()=>onWorkspaceViewChange(item.id)} aria-current={workspaceView===item.id?'page':undefined}
      className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-[11px] transition ${workspaceView===item.id?'border-cyan-300/35 bg-cyan-500/10 text-cyan-100':'border-transparent text-slate-400 hover:border-sky-400/15 hover:bg-sky-500/5 hover:text-sky-100'}`}>
      <Icon className="h-3.5 w-3.5 shrink-0"/><span>{item.label}</span>
      {item.id==='projects'&&<span className="ml-auto font-mono text-[9px] text-slate-500">{/* count shown in workspace view */}</span>}
    </button>;
   })}
  </nav>
  <section className="hud-panel rounded-xl p-3.5">
   <button type="button" onClick={()=>setProvidersExpanded(value=>!value)} aria-expanded={providersExpanded} className="flex w-full items-center justify-between gap-2 text-left">
    <h2 className="font-display text-xs font-semibold tracking-[.12em] text-sky-100 flex items-center gap-2"><Bot className="h-4 w-4 text-cyan-300"/>MODEL PROVIDERS</h2>
    <span className="flex items-center gap-2"><span className="font-mono text-[10px] text-cyan-300">{providers.length} CONNECTED</span>{providersExpanded?<ChevronUp className="h-3.5 w-3.5 text-cyan-300"/>:<ChevronDown className="h-3.5 w-3.5 text-cyan-300"/>}</span>
   </button>
   {providersExpanded&&<div className="mt-3">{providers.length?providers.map(p=><div key={p.provider} className="mb-2 rounded-lg border border-sky-400/15 bg-slate-950/60 p-2.5"><div className="flex justify-between gap-2"><strong className="text-xs text-sky-100">{p.display_name}</strong><span className={`font-mono text-[9px] ${p.cooldown_until&&Date.parse(p.cooldown_until)>Date.now()?'text-amber-300':'text-emerald-300'}`}>{p.cooldown_until&&Date.parse(p.cooldown_until)>Date.now()?'COOLDOWN':'READY'}</span></div><div className="mt-1 flex items-center justify-between gap-2"><p className="text-[10px] text-slate-400">{p.protocol.toUpperCase()} · key ••••{p.key_hint||'••••'}</p><button type="button" onClick={()=>onRemoveProvider(p.provider)} className="text-[9px] text-rose-300 hover:text-rose-200" title="Revoke provider key"><Trash2 className="h-3 w-3"/></button></div><p className="mt-1 text-[9px] text-slate-500">Last used: {p.last_used_at?new Date(p.last_used_at).toLocaleString():'Not used yet'}</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={providerBusy===p.provider} onClick={async()=>{setProviderBusy(p.provider);setProviderStatus(previous=>({...previous,[p.provider]:''}));try{const result=await onTestProvider(p.provider);setProviderStatus(previous=>({...previous,[p.provider]:result}));}catch(error){setProviderStatus(previous=>({...previous,[p.provider]:error instanceof Error?error.message:'Key test failed.'}));}finally{setProviderBusy('');}}} className="rounded border border-cyan-400/20 px-2 py-1 text-[9px] text-cyan-200 disabled:opacity-40">{providerBusy===p.provider?'TESTING…':'TEST KEY'}</button><button type="button" onClick={()=>{setRotateProviderId(rotateProviderId===p.provider?null:p.provider);setRotateKey('');}} className="rounded border border-sky-400/20 px-2 py-1 text-[9px] text-slate-200">ROTATE KEY</button></div>{providerStatus[p.provider]&&<p role="status" className="mt-1 text-[9px] text-cyan-200">{providerStatus[p.provider]}</p>}{rotateProviderId===p.provider&&<form onSubmit={async event=>{event.preventDefault();if(!rotateKey.trim())return;setProviderBusy(p.provider);try{await onRotateProvider(p.provider,rotateKey.trim());setProviderStatus(previous=>({...previous,[p.provider]:'Key rotated successfully.'}));setRotateProviderId(null);setRotateKey('');}catch(error){setProviderStatus(previous=>({...previous,[p.provider]:error instanceof Error?error.message:'Key rotation failed.'}));}finally{setProviderBusy('');}}} className="mt-2 space-y-1.5"><input type="password" autoComplete="off" required value={rotateKey} onChange={event=>setRotateKey(event.target.value)} placeholder="Replacement API key" className="w-full rounded border border-sky-400/20 bg-slate-900 px-2 py-1.5 text-[10px] text-slate-100"/><div className="flex gap-2"><button type="submit" disabled={providerBusy===p.provider||!rotateKey.trim()} className="rounded border border-cyan-400/30 bg-cyan-500/10 px-2 py-1 text-[9px] text-cyan-100 disabled:opacity-40">VERIFY & ROTATE</button><button type="button" onClick={()=>{setRotateProviderId(null);setRotateKey('');}} className="rounded border border-slate-600 px-2 py-1 text-[9px] text-slate-300">CANCEL</button></div><p className="text-[9px] text-slate-500">The replacement is verified before the existing encrypted key is replaced.</p></form>}<div className="mt-2 flex flex-wrap gap-1">{Object.entries(p.model_profiles||{}).map(([profile,model])=><span key={profile} className="rounded border border-cyan-400/15 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[9px] text-cyan-200">{profile}: {model}</span>)}</div></div>):<p className="text-xs text-slate-400">No AI providers connected yet. Add a provider in Model settings.</p>}</div>}
  </section>
  <section className="hud-panel rounded-xl p-3.5">
   <button type="button" onClick={()=>setSkillsExpanded(value=>!value)} aria-expanded={skillsExpanded} className="flex w-full items-center justify-between gap-2 text-left">
    <h2 className="font-display text-xs font-semibold tracking-[.12em] text-sky-100 flex items-center gap-2"><Sparkles className="h-4 w-4 text-cyan-300"/>GITHUB SKILLS</h2>
    <span className="flex items-center gap-2"><span className="font-mono text-[10px] text-cyan-300">{activeSkills.length} ACTIVE</span>{skillsExpanded?<ChevronUp className="h-3.5 w-3.5 text-cyan-300"/>:<ChevronDown className="h-3.5 w-3.5 text-cyan-300"/>}</span>
   </button>
   {skillsExpanded&&<div className="mt-3 space-y-2">{activeSkills.length?activeSkills.map(skill=><div key={skill.id} className="rounded-lg border border-sky-400/10 bg-slate-950/55 px-2.5 py-2"><div className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400"/><span className="text-[11px] text-slate-200">{skill.name}</span></div>{skill.description&&<p className="mt-1 text-[10px] text-slate-500">{skill.description}</p>}</div>):<p className="text-xs text-slate-400">No active specialist skills. Enable skills in the Skills workspace.</p>}</div>}
  </section>
  <section className="hud-panel rounded-xl p-3.5 flex-1 min-h-[160px]">
   <div className="mb-3 flex items-center justify-between"><h2 className="font-display text-xs font-semibold tracking-[.12em] text-sky-100 flex items-center gap-2"><MessageSquare className="h-4 w-4 text-cyan-300"/>RECENT CONVERSATIONS</h2><button type="button" onClick={onNewChat} className="rounded border border-cyan-400/30 bg-cyan-500/10 p-1 text-cyan-200 hover:bg-cyan-500/20" title="New conversation"><Plus className="h-3 w-3"/></button></div>
   <label className="mb-2 flex items-center gap-2 rounded-lg border border-sky-400/15 bg-slate-950/70 px-2.5"><Search className="h-3 w-3 text-slate-400"/><input aria-label="Search conversations" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search conversations…" className="min-w-0 flex-1 bg-transparent py-2 text-[11px] text-slate-100 outline-none placeholder:text-slate-500"/></label>
   {filteredThreads.length?filteredThreads.map(t=><div key={t.id} className={`mb-1.5 rounded-lg border px-2.5 py-2 transition ${currentThreadId===t.id?'border-cyan-400/45 bg-cyan-500/10':'border-sky-400/10 bg-slate-950/50 hover:border-sky-400/30'}`}>
    <button type="button" onClick={()=>onSelectThread(t.id)} className="block w-full text-left"><span className="flex items-center gap-1 truncate text-[11px] text-slate-200">{t.is_pinned&&<Pin className="h-3 w-3 shrink-0 text-cyan-300"/>}{t.title||'Conversation'}</span>{t.folder_name&&<span className="mt-1 block font-mono text-[9px] text-cyan-300/70">{t.folder_name}</span>}<span className="mt-1 block font-mono text-[9px] text-slate-500">{new Date(t.updated_at).toLocaleString()}</span></button>
    <div className="mt-2 flex items-center gap-1 border-t border-sky-400/10 pt-1.5"><button type="button" onClick={()=>void onUpdateThread(t.id,{is_pinned:!t.is_pinned})} title={t.is_pinned?'Unpin conversation':'Pin conversation'} aria-label={t.is_pinned?'Unpin conversation':'Pin conversation'} className="rounded p-1 text-cyan-300 hover:bg-cyan-500/10"><Pin className="h-3 w-3"/></button><button type="button" onClick={()=>void rename(t)} title="Rename conversation" aria-label="Rename conversation" className="rounded p-1 text-slate-300 hover:bg-sky-500/10"><Pencil className="h-3 w-3"/></button><button type="button" onClick={()=>void moveFolder(t)} title="Move to folder" aria-label="Move to folder" className="rounded p-1 text-slate-300 hover:bg-sky-500/10"><Folder className="h-3 w-3"/></button><button type="button" onClick={()=>void onDeleteThread(t.id)} title="Delete conversation" aria-label="Delete conversation" className="ml-auto rounded p-1 text-rose-300 hover:bg-rose-500/10"><Trash2 className="h-3 w-3"/></button></div>
   </div>):<p className="text-xs text-slate-400">{threads.length?'No conversations match your search.':'Your saved conversations will appear here.'}</p>}
  </section>
 </aside>;
}
