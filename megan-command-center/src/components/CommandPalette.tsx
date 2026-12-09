import { useState } from 'react';
import { Command, CornerDownLeft, Search, X } from 'lucide-react';
import { SLASH_COMMANDS } from '../data/initialState';
interface Props{open:boolean;onClose:()=>void;onExecuteCommand:(cmd:string)=>void;}
export function CommandPalette({open,onClose,onExecuteCommand}:Props){
 const [query,setQuery]=useState('');
 if(!open)return null;
 const actions=SLASH_COMMANDS.filter(item=>item.title.toLowerCase().includes(query.toLowerCase())||item.desc.toLowerCase().includes(query.toLowerCase()));
 return <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/75 backdrop-blur-sm pt-20 px-4" onClick={onClose}><div className="hud-panel w-full max-w-xl rounded-2xl overflow-hidden shadow-2xl" onClick={e=>e.stopPropagation()}><div className="flex items-center gap-2.5 border-b border-sky-400/20 px-4 py-3 bg-slate-950/80"><Search className="h-4 w-4 text-cyan-300"/><input autoFocus value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search companion prompts…" className="flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"/><button type="button" onClick={onClose} className="rounded p-1 text-slate-400"><X className="h-4 w-4"/></button></div><div className="max-h-80 overflow-y-auto hud-scroll p-2 space-y-1">{actions.map(act=><button key={act.cmd} type="button" onClick={()=>{onExecuteCommand(act.cmd+' '+act.label);onClose();}} className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-sky-500/15"><div><div className="flex items-center gap-2"><Command className="h-3.5 w-3.5 text-cyan-400"/><span className="text-xs font-medium text-slate-100">{act.cmd} — {act.label}</span></div><p className="mt-0.5 pl-5.5 text-[11px] text-slate-400">{act.desc}</p></div><CornerDownLeft className="h-3.5 w-3.5 text-slate-500"/></button>)}</div></div></div>;
}
