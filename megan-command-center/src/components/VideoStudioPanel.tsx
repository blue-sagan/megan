import { useEffect, useMemo, useState } from "react";
import { Clapperboard, RefreshCw, Film, ExternalLink, PlayCircle, AlertCircle } from "lucide-react";

export type VideoJob = {
  id: string;
  provider: "agnes" | "modelscope";
  model_id: string;
  prompt: string;
  duration_sec: number | null;
  resolution: string | null;
  external_job_id: string | null;
  status: string;
  video_url: string | null;
  thumbnail_url: string | null;
  created_at: string;
};

type Provider = { provider:string; display_name:string; base_url?:string };
type Props = {
  providers: Provider[];
  jobs: VideoJob[];
  busy: boolean;
  onGenerate: (input:{provider:"agnes"|"modelscope";model:string;prompt:string;duration:number;size:string})=>Promise<void>;
  onRefresh: ()=>Promise<void>;
};

const inputClass="w-full rounded-lg border border-sky-400/20 bg-slate-950/75 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none";
const labelClass="block space-y-1.5 font-mono text-[10px] text-slate-400";

export function VideoStudioPanel({providers,jobs,busy,onGenerate,onRefresh}:Props) {
  const hasAgnes=providers.some(provider=>provider.provider==="agnes"||String(provider.base_url||"").includes("apihub.agnes-ai.com"));
  const hasModelScope=providers.some(provider=>provider.provider==="modelscope"||String(provider.base_url||"").includes("api-inference.modelscope.cn"));
  const [provider,setProvider]=useState<"agnes"|"modelscope">(hasAgnes?"agnes":"modelscope");
  const [model,setModel]=useState("agnes-video-2.5-flash");
  const [prompt,setPrompt]=useState("");
  const [duration,setDuration]=useState(5);
  const [size,setSize]=useState("720P");
  const [notice,setNotice]=useState("");

  useEffect(()=>{
    if(provider==="agnes"&&!hasAgnes&&hasModelScope)setProvider("modelscope");
    if(provider==="modelscope"&&!hasModelScope&&hasAgnes)setProvider("agnes");
  },[provider,hasAgnes,hasModelScope]);

  useEffect(()=>{
    if(provider==="agnes"){
      if(!["agnes-video-2.5-flash","agnes-video-2.5"].includes(model))setModel("agnes-video-2.5-flash");
      if(model==="agnes-video-2.5-flash")setSize("720P");
      if(duration<4)setDuration(5);
    }else{
      if(model.startsWith("agnes-"))setModel("Lightricks/LTX-2.3");
      if(![3,5,10,15].includes(duration))setDuration(5);
      if(!["720x1280","1280x720","768x1280","1280x768","1024x1024"].includes(size))setSize("720x1280");
    }
  },[provider,model,duration,size]);

  const activeJobs=useMemo(()=>jobs.some(job=>["queued","pending","running","processing","unknown"].includes(String(job.status||"").toLowerCase())),[jobs]);
  useEffect(()=>{
    if(!activeJobs)return;
    const timer=window.setInterval(()=>{void onRefresh().catch(()=>{});},12000);
    return ()=>window.clearInterval(timer);
  },[activeJobs,onRefresh]);

  async function submit(event:React.FormEvent){
    event.preventDefault();
    if(!prompt.trim())return;
    setNotice("");
    try{
      await onGenerate({provider,model,prompt:prompt.trim(),duration,size});
      setNotice("Video task submitted. Megan will keep checking its status.");
      setPrompt("");
    }catch(error){setNotice(error instanceof Error?error.message:"Video generation could not be started.");}
  }

  return <section className="hud-panel flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl">
    <header className="flex items-center justify-between gap-3 border-b border-sky-400/15 bg-slate-950/60 px-4 py-3">
      <div className="flex items-center gap-2"><Clapperboard className="h-4 w-4 text-cyan-300"/><div><h2 className="font-display text-sm font-semibold text-sky-100">VIDEO STUDIO</h2><p className="mt-0.5 text-[10px] text-slate-500">Agnes AI and ModelScope · jobs saved to your private workspace</p></div></div>
      <button type="button" onClick={()=>void onRefresh().catch(error=>setNotice(error instanceof Error?error.message:"Could not refresh video jobs."))} className="flex items-center gap-1 rounded border border-sky-400/20 px-2.5 py-1.5 font-mono text-[9px] text-cyan-200"><RefreshCw className="h-3 w-3"/>REFRESH</button>
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto hud-scroll p-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <form onSubmit={submit} className="space-y-3 rounded-xl border border-cyan-400/20 bg-slate-950/60 p-3.5">
          <div className="flex items-center gap-2"><PlayCircle className="h-4 w-4 text-cyan-300"/><h3 className="font-mono text-[10px] text-cyan-200">TEXT-TO-VIDEO</h3></div>
          {(!hasAgnes&&!hasModelScope)&&<div className="rounded-lg border border-amber-400/25 bg-amber-500/5 p-2.5 text-[10px] text-amber-100">Connect Agnes AI or ModelScope under Model Settings. The provider key remains encrypted on Megan's Worker.</div>}
          <label className={labelClass}>VIDEO PROVIDER<select className={inputClass} value={provider} onChange={event=>setProvider(event.target.value as "agnes"|"modelscope")}><option value="agnes" disabled={!hasAgnes}>Agnes AI {hasAgnes?"· connected":"· not connected"}</option><option value="modelscope" disabled={!hasModelScope}>ModelScope {hasModelScope?"· connected":"· not connected"}</option></select></label>
          <label className={labelClass}>MODEL<select className={inputClass} value={model} onChange={event=>setModel(event.target.value)}>{provider==="agnes"?<><option value="agnes-video-2.5-flash">Agnes Video 2.5 Flash</option><option value="agnes-video-2.5">Agnes Video 2.5</option></>:<><option value="Lightricks/LTX-2.3">Lightricks LTX 2.3</option><option value="Wan-AI/Wan2.1-T2V-14B">Wan 2.1 T2V 14B</option></>}</select></label>
          <label className={labelClass}>PROMPT<textarea className={inputClass} rows={5} maxLength={4000} required value={prompt} onChange={event=>setPrompt(event.target.value)} placeholder="Describe the subject, action, environment, camera movement, lighting and visual style…"/></label>
          <div className="grid grid-cols-2 gap-2">
            <label className={labelClass}>DURATION<select className={inputClass} value={duration} onChange={event=>setDuration(Number(event.target.value))}>{(provider==="agnes"?[5,8,12]:[3,5,10,15]).map(value=><option key={value} value={value}>{value} seconds</option>)}</select></label>
            <label className={labelClass}>RESOLUTION<select className={inputClass} value={size} onChange={event=>setSize(event.target.value)}>{(provider==="agnes"?(model==="agnes-video-2.5-flash"?["720P"]:["720P","1080P","1K","2K"]):["720x1280","1280x720","768x1280","1280x768","1024x1024"]).map(value=><option key={value} value={value}>{value}</option>)}</select></label>
          </div>
          <button disabled={busy||(!hasAgnes&&!hasModelScope)||!(provider==="agnes"?hasAgnes:hasModelScope)||!prompt.trim()} className="w-full rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-2.5 text-[10px] font-semibold text-cyan-100 disabled:opacity-40">{busy?"SUBMITTING…":"GENERATE VIDEO"}</button>
          {notice&&<p role="status" className="rounded border border-cyan-400/20 bg-cyan-500/10 p-2 text-[10px] text-cyan-100">{notice}</p>}
          <p className="text-[9px] leading-relaxed text-slate-500">Generation runs asynchronously. Provider quotas, free tiers and model availability are controlled by each provider. Never paste provider API keys into prompts.</p>
        </form>
        <div className="space-y-2">
          <div className="flex items-center justify-between"><h3 className="font-mono text-[10px] text-cyan-200">YOUR VIDEO JOBS</h3><span className="font-mono text-[9px] text-slate-500">{jobs.length} SAVED</span></div>
          {jobs.length?jobs.map(job=><article key={job.id} className="rounded-xl border border-sky-400/15 bg-slate-950/55 p-3.5">
            <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="flex items-center gap-2"><span className="font-mono text-[9px] text-cyan-300">{job.provider.toUpperCase()}</span><span className={`rounded px-1.5 py-0.5 font-mono text-[8px] ${String(job.status).toUpperCase()==="SUCCEED"||String(job.status).toLowerCase()==="completed"?"bg-emerald-500/10 text-emerald-300":String(job.status).toUpperCase()==="FAILED"?"bg-rose-500/10 text-rose-300":"bg-amber-500/10 text-amber-200"}`}>{String(job.status||"queued").toUpperCase()}</span></div><h4 className="mt-1 truncate text-xs font-semibold text-slate-100">{job.model_id}</h4></div><span className="font-mono text-[8px] text-slate-500">{new Date(job.created_at).toLocaleString()}</span></div>
            <p className="mt-2 line-clamp-3 text-[10px] leading-relaxed text-slate-400">{job.prompt}</p>
            {job.video_url&&<div className="mt-3 space-y-2"><video src={job.video_url} controls playsInline className="max-h-64 w-full rounded-lg bg-black"/><a href={job.video_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[10px] text-cyan-200 underline"><ExternalLink className="h-3 w-3"/>Open / save video</a></div>}
            {["FAILED","failed"].includes(String(job.status))&&<p className="mt-2 flex items-center gap-1 text-[9px] text-rose-200"><AlertCircle className="h-3 w-3"/>Video generation failed. Review your provider account and prompt.</p>}
            <p className="mt-2 font-mono text-[8px] text-slate-600">{job.duration_sec?job.duration_sec+"s":""}{job.resolution?" · "+job.resolution:""}{job.external_job_id?" · "+job.external_job_id:""}</p>
          </article>):<div className="rounded-xl border border-dashed border-sky-400/20 p-8 text-center"><Film className="mx-auto h-7 w-7 text-slate-600"/><p className="mt-2 text-xs text-slate-300">No video jobs yet.</p><p className="mt-1 text-[10px] text-slate-500">Generated videos will be saved here for this Megan account.</p></div>}
        </div>
      </div>
    </div>
  </section>;
}
