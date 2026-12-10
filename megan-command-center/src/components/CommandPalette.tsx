import { useMemo, useState } from 'react';
import { Command, CornerDownLeft, Search, X, MessageSquare, Brain, Cpu, Sparkles } from 'lucide-react';
import { SLASH_COMMANDS } from '../data/initialState';

type ModelOption={id:string;label:string;provider:string;profile:string};
type SkillOption={id:string;name:string;description?:string;enabled:boolean};
type MemoryOption={id:string;content:string;category:string;importance:number};
type ThreadOption={id:string;title:string;updated_at:string};
interface Props{
 open:boolean;onClose:()=>void;onExecuteCommand:(cmd:string)=>void;
 models:ModelOption[];skills:SkillOption[];memories:MemoryOption[];threads:ThreadOption[];
 onSelectModel:(id:string)=>void;onSelectThread:(id:string)=>void;
 onPrefillCommand:(value:string)=>void;onSelectMemory:(query:string)=>void;
}
export function CommandPalette({open,onClose,onExecuteCommand,models,skills,memories,threads,onSelectModel,onSelectThread,onPrefillCommand,onSelectMemory}:Props){
 const [query,setQuery]=useState('');
 const normalized=query.trim().toLowerCase();
 const modelQuery=normalized.startsWith('@')?normalized.slice(1):'';
 const memoryQuery=normalized.replace(/^(memory|mem)\s*/,'');
 const threadQuery=normalized.replace(/^(thread|chat)\s*/,'');
 const modelMatches=useMemo(()=>modelQuery?models.filter(item=>(item.label+' '+item.provider+' '+item.id).toLowerCase().includes(modelQuery)).slice(0,8):[],[models,modelQuery]);
 const skillMatches=useMemo(()=>normalized.startsWith('/')?skills.filter(item=>item.enabled&&(item.name+' '+(item.description||'')).toLowerCase().includes(normalized.slice(1))).slice(0,8):[],[skills,normalized]);
 const memoryMatches=useMemo(()=>/^(memory|mem)\s*/.test(normalized)&&memoryQuery.length>0?memories.filter(item=>(item.content+' '+item.category).toLowerCase().includes(memoryQuery)).slice(0,8):[],[memories,memoryQuery,normalized]);
 const threadMatches=useMemo(()=>normalized&&!normalized.startsWith('@')&&!normalized.startsWith('/')&&!/^(memory|mem)\s*/.test(normalized)?threads.filter(item=>(item.title||'').toLowerCase().includes(threadQuery)).slice(0,8):[],[threads,threadQuery,normalized]);
 const slashMatches=useMemo(()=>normalized.startsWith('/')?SLASH_COMMANDS.filter(item=>item.label.toLowerCase().includes(normalized)||item.desc.toLowerCase().includes(normalized)||item.cmd.toLowerCase().startsWith(normalized)).slice(0,8):[],[normalized]);
 if(!open)return null;
 return <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/75 backdrop-blur-sm pt-20 px-4" onClick={onClose}><div className="hud-panel w-full max-w-xl rounded-2xl overflow-hidden shadow-2xl" onClick={event=>event.stopPropagation()}><div className="flex items-center gap-2.5 border-b border-sky-400/20 px-4 py-3 bg-slate-950/80"><Search className="h-4 w-4 text-cyan-300"/><input autoFocus value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search chats · @model · /skill · memory keyword" className="flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"/><button type="button" onClick={onClose} className="rounded p-1 text-slate-400" aria-label="Close command palette"><X className="h-4 w-4"/></button></div><div className="max-h-[65vh] overflow-y-auto hud-scroll p-2 space-y-3">
 {slashMatches.length>0&&<section><p className="px-2 pb-1 font-mono text-[9px] text-cyan-300">COMMANDS</p>{slashMatches.map(item=><button key={item.cmd} type="button" onClick={()=>{onExecuteCommand(item.cmd+' '+item.label);onClose();}} className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-sky-500/15"><div><div className="flex items-center gap-2"><Command className="h-3.5 w-3.5 text-cyan-400"/><span className="text-xs font-medium text-slate-100">{item.cmd} — {item.label}</span></div><p className="mt-0.5 pl-5 text-[11px] text-slate-400">{item.desc}</p></div><CornerDownLeft className="h-3.5 w-3.5 text-slate-500"/></button>)}</section>}
 {skillMatches.length>0&&<section><p className="px-2 pb-1 font-mono text-[9px] text-violet-300">ACTIVE SKILLS</p>{skillMatches.map(skill=><button key={skill.id} type="button" onClick={()=>{onPrefillCommand('/'+skill.name.toLowerCase().replace(/\s+/g,'-')+' ');onClose();}} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-violet-500/10"><Sparkles className="h-3.5 w-3.5 text-violet-300"/><span className="text-xs text-slate-100">{skill.name}</span><span className="ml-auto text-[9px] text-slate-500">invoke</span></button>)}</section>}
 {modelMatches.length>0&&<section><p className="px-2 pb-1 font-mono text-[9px] text-cyan-300">MODEL ROUTING</p>{modelMatches.map(model=><button key={model.id} type="button" onClick={()=>{onSelectModel(model.id);onClose();}} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-cyan-500/10"><Cpu className="h-3.5 w-3.5 text-cyan-300"/><span className="text-xs text-slate-100">{model.label}</span><span className="ml-auto font-mono text-[9px] text-slate-500">{model.profile}</span></button>)}</section>}
 {memoryMatches.length>0&&<section><p className="px-2 pb-1 font-mono text-[9px] text-emerald-300">SAVED MEMORIES</p>{memoryMatches.map(memory=><button key={memory.id} type="button" onClick={()=>{onSelectMemory(memory.content.slice(0,80));onClose();}} className="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left hover:bg-emerald-500/10"><Brain className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300"/><span className="text-[11px] text-slate-200">{memory.content}</span><span className="ml-auto shrink-0 font-mono text-[9px] text-slate-500">{memory.category}</span></button>)}</section>}
 {threadMatches.length>0&&<section><p className="px-2 pb-1 font-mono text-[9px] text-sky-300">CONVERSATIONS</p>{threadMatches.map(thread=><button key={thread.id} type="button" onClick={()=>{onSelectThread(thread.id);onClose();}} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-sky-500/10"><MessageSquare className="h-3.5 w-3.5 text-sky-300"/><span className="truncate text-xs text-slate-100">{thread.title||'Conversation'}</span></button>)}</section>}
 {normalized&&!slashMatches.length&&!skillMatches.length&&!modelMatches.length&&!memoryMatches.length&&!threadMatches.length&&<p className="px-3 py-6 text-center text-xs text-slate-500">No matching commands, models, memories or conversations.</p>}
 {!normalized&&<p className="px-3 py-5 text-center text-[10px] text-slate-500">Type @ to switch models · / to invoke commands or skills · memory keyword to search saved memories · a title to jump to a conversation.</p>}
 </div></div></div>;
}
