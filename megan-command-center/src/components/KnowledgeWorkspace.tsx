import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, FileText, Loader2, Plus, RefreshCw, Search, Trash2, UploadCloud } from "lucide-react";
import type { KnowledgeSource, Project } from "../types/workspace";

type KnowledgeHit = {
  chunk_id: string; source_id: string; file_name: string; content: string;
  source_start: number; source_end: number; score: number; retrieval_sources: string[];
};
interface Props {
  sources: KnowledgeSource[]; projects: Project[]; activeProjectId: string | null;
  usedBytes: number; quotaBytes: number; busy: boolean; error: string;
  onUpload: (file: File, projectId: string | null) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSearch: (query: string, projectId: string | null) => Promise<KnowledgeHit[]>;
  onRefresh: () => Promise<void>;
}
function formatBytes(bytes: number) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return value + " B";
  if (value < 1024 * 1024) return (value / 1024).toFixed(1) + " KiB";
  return (value / (1024 * 1024)).toFixed(1) + " MiB";
}
export function KnowledgeWorkspace({ sources, projects, activeProjectId, usedBytes, quotaBytes, busy, error, onUpload, onDelete, onSearch, onRefresh }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [projectId, setProjectId] = useState(activeProjectId || "");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<KnowledgeHit[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  useEffect(() => { setProjectId(activeProjectId || ""); }, [activeProjectId]);
  const percent = Math.min(100, quotaBytes ? usedBytes / quotaBytes * 100 : 0);
  const filteredSources = useMemo(() => sources.filter(source => !projectId || !source.project_id || source.project_id === projectId), [sources, projectId]);
  async function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
    if (!file) return;
    setUploadError("");
    try { await onUpload(file, projectId || null); }
    catch (reason) { setUploadError(reason instanceof Error ? reason.message : "Document upload failed."); }
  }
  async function deleteSource(id: string) {
    setDeletingId(id); setUploadError("");
    try { await onDelete(id); }
    catch (reason) { setUploadError(reason instanceof Error ? reason.message : "Source deletion failed."); }
    finally { setDeletingId(null); }
  }
  async function search(event: React.FormEvent) {
    event.preventDefault(); if (!query.trim()) return;
    setSearchBusy(true); setSearchError("");
    try { setHits(await onSearch(query.trim(), projectId || null)); }
    catch (reason) { setSearchError(reason instanceof Error ? reason.message : "Knowledge search failed."); }
    finally { setSearchBusy(false); }
  }
  return <section className="hud-panel flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto rounded-xl p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="font-mono text-[10px] tracking-[.18em] text-cyan-300">PRIVATE DOCUMENT INTELLIGENCE</p><h1 className="mt-1 font-display text-xl text-sky-50">Knowledge library</h1><p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">Index private text documents and search them with semantic embeddings plus BM25 lexical ranking. Sources are isolated to your signed-in account.</p></div>
      <div className="rounded-lg border border-cyan-400/20 bg-slate-950/70 px-3 py-2 text-right"><div className="font-display text-xl text-cyan-200">{sources.filter(source => source.status === "ready").length}</div><div className="font-mono text-[9px] text-slate-500">INDEXED SOURCES</div></div>
    </div>
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_260px]">
      <form onSubmit={search} className="rounded-xl border border-sky-400/15 bg-slate-950/55 p-3">
        <div className="mb-2 flex items-center gap-2"><Search className="h-4 w-4 text-cyan-300"/><h2 className="text-xs font-semibold text-sky-100">Search your documents</h2></div>
        <div className="flex flex-col gap-2 sm:flex-row"><input value={query} onChange={event=>setQuery(event.target.value)} maxLength={2000} placeholder="Ask about a policy, project, note or uploaded document…" className="min-w-0 flex-1 rounded-lg border border-sky-400/20 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"/><button type="submit" disabled={searchBusy||!query.trim()} className="inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-2 text-[10px] font-semibold text-cyan-100 disabled:opacity-40">{searchBusy?<Loader2 className="h-3 w-3 animate-spin"/>:<Search className="h-3 w-3"/>}SEARCH</button></div>
        {searchError&&<p role="alert" className="mt-2 text-[10px] text-rose-300">{searchError}</p>}
        {hits.length>0&&<div className="mt-3 space-y-2">{hits.map(hit=><article key={hit.chunk_id} className="rounded-lg border border-cyan-400/15 bg-slate-900/65 p-3"><div className="flex items-center justify-between gap-2"><span className="flex min-w-0 items-center gap-2 truncate text-[10px] font-semibold text-cyan-100"><FileText className="h-3 w-3 shrink-0"/>{hit.file_name}</span><span className="shrink-0 font-mono text-[8px] text-slate-500">{hit.retrieval_sources.join(" + ").toUpperCase()}</span></div><p className="mt-2 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-300">{hit.content}</p><p className="mt-2 font-mono text-[9px] text-slate-500">SOURCE SPAN {hit.source_start}–{hit.source_end}</p></article>)}</div>}
      </form>
      <div className="rounded-xl border border-sky-400/15 bg-slate-950/55 p-3">
        <div className="mb-2 flex items-center gap-2"><UploadCloud className="h-4 w-4 text-cyan-300"/><h2 className="text-xs font-semibold text-sky-100">Add a source</h2></div>
        <label className="mb-2 block text-[10px] text-slate-400">Project scope<select value={projectId} onChange={event=>setProjectId(event.target.value)} className="mt-1 w-full rounded border border-sky-400/20 bg-slate-900 px-2.5 py-2 text-[10px] text-slate-100"><option value="">Personal knowledge</option>{projects.map(project=><option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        <input ref={inputRef} type="file" accept=".txt,.md,.markdown,.csv,.tsv,.json,.html,.htm,.xml,.yaml,.yml,.log,.sql,.js,.ts,.tsx,.jsx,.py,.rs,.go,.java,.css,.sh,.ps1,text/plain,text/markdown,text/csv,application/json,text/html" onChange={upload} className="hidden"/>
        <button type="button" disabled={busy} onClick={()=>inputRef.current?.click()} className="flex w-full items-center justify-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-3 py-2.5 text-[10px] font-semibold text-cyan-100 disabled:opacity-40"><Plus className="h-3 w-3"/>{busy?"INDEXING…":"CHOOSE DOCUMENT"}</button>
        <p className="mt-2 text-[9px] leading-relaxed text-slate-500">Text-based files up to 2 MiB each. Supported: TXT, Markdown, CSV, JSON, HTML, XML, YAML, logs and source code. PDF and Office extraction are not enabled yet.</p>
        <div className="mt-3 border-t border-sky-400/10 pt-3"><div className="flex justify-between text-[9px] text-slate-400"><span>Knowledge storage</span><span>{formatBytes(usedBytes)} / {formatBytes(quotaBytes)}</span></div><div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-cyan-400" style={{width:percent+"%"}}/></div></div>
        {(uploadError||error)&&<p role="alert" className="mt-2 text-[10px] text-rose-300">{uploadError||error}</p>}
      </div>
    </div>
    <div className="rounded-xl border border-sky-400/15 bg-slate-950/45 p-3">
      <div className="mb-3 flex items-center justify-between gap-2"><div className="flex items-center gap-2"><BookOpen className="h-4 w-4 text-cyan-300"/><h2 className="text-xs font-semibold text-sky-100">Indexed sources</h2><span className="font-mono text-[9px] text-slate-500">{filteredSources.length}</span></div><button type="button" onClick={()=>void onRefresh()} className="rounded border border-sky-400/20 p-1.5 text-slate-300 hover:text-cyan-100" title="Refresh knowledge sources"><RefreshCw className="h-3 w-3"/></button></div>
      <div className="space-y-2">{filteredSources.map(source=><article key={source.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-400/10 bg-slate-900/60 px-3 py-2.5"><div className="flex min-w-0 items-center gap-2"><FileText className="h-4 w-4 shrink-0 text-cyan-300"/><div className="min-w-0"><p className="truncate text-[11px] text-slate-100">{source.file_name}</p><p className="mt-0.5 text-[9px] text-slate-500">{formatBytes(source.byte_size)} · {source.chunk_count} chunks · {new Date(source.created_at).toLocaleDateString()}</p></div></div><div className="flex items-center gap-2"><span className={source.status==="ready"?"rounded border border-emerald-400/20 px-2 py-1 font-mono text-[8px] text-emerald-300":"rounded border border-amber-400/20 px-2 py-1 font-mono text-[8px] text-amber-200"}>{source.status.toUpperCase()}</span><button type="button" onClick={()=>{if(window.confirm("Delete this knowledge source and its indexed chunks?"))void deleteSource(source.id);}} disabled={deletingId===source.id} aria-label={"Delete "+source.file_name} className="rounded p-1.5 text-rose-300 hover:bg-rose-500/10 disabled:opacity-40">{deletingId===source.id?<Loader2 className="h-3.5 w-3.5 animate-spin"/>:<Trash2 className="h-3.5 w-3.5"/>}</button></div></article>)}
      {filteredSources.length===0&&<div className="rounded-lg border border-dashed border-sky-400/15 p-6 text-center text-[11px] text-slate-500">No indexed sources in this scope. Add a supported text document to build your private knowledge base.</div>}</div>
    </div>
  </section>;
}
