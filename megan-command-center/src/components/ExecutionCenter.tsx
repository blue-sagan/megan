import { useState } from 'react';
import { Activity, Check, Clock3, Copy, Laptop, Play, Plus, RefreshCw, ShieldCheck, X } from 'lucide-react';

export type ExecutionJob = {id:string;title:string;instructions:string;target:'cloud'|'device';mode:string;action?:string|null;arguments?:Record<string,unknown>;status:string;approval_required:boolean;schedule_at?:string|null;created_at:string;result?:string|null;error?:string|null};
export type ExecutionDevice = {id:string;name:string;platform:string;status:string;last_seen_at?:string|null};
export type McpServer = {id:string;name:string;endpoint:string;key_hint?:string};
type ConnectedApp = {id:string;alias:string;toolkit:string;status:string};
type PendingMissionApproval = {id:string;app_slug:string;action_name:string;risk_summary:string;expires_at:string;run_id?:string|null};
type Props = {
 open:boolean;jobs:ExecutionJob[];devices:ExecutionDevice[];mcpServers:McpServer[];connectedApps:ConnectedApp[];
 deviceToken:string;busy:boolean;error:string;onClose:()=>void;onCreate:(input:any)=>Promise<void>;
 onRunMission:(goal:string,onEvent:(event:Record<string,any>)=>void)=>Promise<void>;
 onResolveApproval:(id:string,decision:'approve'|'reject')=>Promise<{ok:boolean;status:string;run_id:string|null}>;
 onResumeRun:(runId:string,onEvent:(event:Record<string,any>)=>void)=>Promise<void>;
 onAction:(id:string,action:'approve'|'cancel'|'retry')=>Promise<void>;onEnroll:()=>Promise<void>;
 onAddMcpServer:(input:any)=>Promise<void>;onRevokeDevice:(id:string)=>Promise<void>;onClearToken:()=>void;onAttachScreenshot:(dataUrl:string,screenInfo:MeganScreenshotPayload['virtual_screen'],mode?:'chat'|'pc')=>void;
};
const field='w-full rounded-lg border border-sky-400/20 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-300/60';
type MeganScreenshotPayload={data_url:string;virtual_screen:{left:number;top:number;width:number;height:number;image_width:number;image_height:number;coordinate_mapping?:string}};
function getScreenshotPayload(result?:string|null):MeganScreenshotPayload|null {
 const marker='MEGAN_SCREENSHOT_V1:';
 if(!result?.startsWith(marker))return null;
 try {
  const value=JSON.parse(result.slice(marker.length)) as MeganScreenshotPayload;
  const prefix='data:image/jpeg;base64,';
  if(!value||typeof value!=='object'||!value.data_url?.startsWith(prefix)||value.data_url.length>26000)return null;
  if(!/^[A-Za-z0-9+/=]+$/.test(value.data_url.slice(prefix.length)))return null;
  const screen=value.virtual_screen;
  if(!screen||![screen.left,screen.top,screen.width,screen.height,screen.image_width,screen.image_height].every(Number.isSafeInteger))return null;
  if(screen.width<1||screen.height<1||screen.image_width<1||screen.image_height<1)return null;
  return value;
 } catch { return null; }
}
export function ExecutionCenter({open,jobs,devices,mcpServers,connectedApps,deviceToken,busy,error,onClose,onCreate,onRunMission,onResolveApproval,onResumeRun,onAction,onEnroll,onAddMcpServer,onRevokeDevice,onClearToken,onAttachScreenshot}:Props){
 const [title,setTitle]=useState(''); const [instructions,setInstructions]=useState(''); const [target,setTarget]=useState<'device'|'cloud'>('device');
 const [mode,setMode]=useState('supervised'); const [action,setAction]=useState('get_system_info'); const [schedule,setSchedule]=useState('');
 const [approval,setApproval]=useState(true); const [copied,setCopied]=useState(false); const [toolArgs,setToolArgs]=useState('{}'); const [formError,setFormError]=useState(''); const [mcpName,setMcpName]=useState(''); const [mcpEndpoint,setMcpEndpoint]=useState(''); const [mcpSecret,setMcpSecret]=useState('');
 const [missionStatus,setMissionStatus]=useState('idle'); const [missionEvents,setMissionEvents]=useState<Array<Record<string,any>>>([]); const [missionOutput,setMissionOutput]=useState(''); const [activeRunId,setActiveRunId]=useState(''); const [pendingApproval,setPendingApproval]=useState<PendingMissionApproval|null>(null); const [approvalBusy,setApprovalBusy]=useState(false); const [missionError,setMissionError]=useState('');
 if(!open)return null;
 const handleMissionEvent=(event:Record<string,any>)=>{
  if(event.runId)setActiveRunId(String(event.runId));
  if(event.type==='agent_token'&&event.phase==='execution'){setMissionOutput(previous=>(previous+String(event.token||'')).slice(-20000));return;}
  if(event.type==='agent_step'&&event.status==='running')setMissionOutput('');
  if(event.type==='agent_started')setMissionStatus(event.resumed?'resuming':'planning');
  if(event.type==='agent_plan')setMissionStatus('running');
  if(event.type==='tool_approval_required'){setMissionStatus('awaiting_approval');if(event.pendingCall)setPendingApproval(event.pendingCall as PendingMissionApproval);}
  if(event.type==='agent_run_status')setMissionStatus(String(event.status||'completed'));
  if(event.type==='agent_error'){setMissionStatus('failed');setMissionError(String(event.message||'Megan could not complete this mission.'));}
  if(event.type==='agent_completed')setMissionStatus('completed');
  setMissionEvents(previous=>[...previous,event].slice(-24));
 };
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();setFormError('');
  if(target==='cloud'){
   const goal=[title.trim(),instructions.trim()].filter(Boolean).join('\n\n');
   setMissionEvents([]);setMissionOutput('');setMissionError('');setPendingApproval(null);setActiveRunId('');setMissionStatus('planning');
   let finalStatus='running';
   const receiveEvent=(event:Record<string,any>)=>{
    handleMissionEvent(event);
    if(event.type==='agent_completed')finalStatus='completed';
    else if(event.type==='agent_error')finalStatus='failed';
    else if(event.type==='tool_approval_required'||(event.type==='agent_run_status'&&event.status==='awaiting_approval'))finalStatus='awaiting_approval';
    else if(event.type==='agent_run_status')finalStatus=String(event.status||finalStatus);
   };
   try{
    await onRunMission(goal,receiveEvent);
    if(finalStatus==='completed'){setTitle('');setInstructions('');setMissionStatus('completed');}
    else if(finalStatus==='awaiting_approval')setMissionStatus('awaiting_approval');
    else if(finalStatus==='failed')setMissionStatus('failed');
   }catch(reason){setMissionStatus('failed');setMissionError(reason instanceof Error?reason.message:'Megan could not start this mission.');}
   return;
  }
  let args:any={};
  try{args=JSON.parse(toolArgs||'{}');if(!args||typeof args!=='object'||Array.isArray(args))throw new Error();}
  catch{setFormError('Action arguments must be a valid JSON object.');return;}
  await onCreate({title,instructions,target:'device',mode,action,arguments:args,approval_required:approval,schedule_at:schedule?new Date(schedule).toISOString():undefined});
  setTitle('');setInstructions('');setSchedule('');
 };
 const resolveApproval=async(decision:'approve'|'reject')=>{
  if(!pendingApproval||approvalBusy)return;
  setApprovalBusy(true);setMissionError('');
  try{
   await onResolveApproval(pendingApproval.id,decision);
   const runId=String(pendingApproval.run_id||activeRunId);
   setPendingApproval(null);
   if(decision==='approve'&&runId){setMissionStatus('resuming');await onResumeRun(runId,handleMissionEvent);}
   else{setMissionStatus('cancelled');setMissionError('The connected-app action was rejected. Megan stopped this mission.');}
  }catch(reason){setMissionError(reason instanceof Error?reason.message:'The approval could not be processed.');}
  finally{setApprovalBusy(false);}
 };
 const copyToken=async()=>{await navigator.clipboard.writeText(deviceToken);setCopied(true);};
 return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/90 p-3 backdrop-blur-sm sm:p-6">
  <section className="my-auto w-full max-w-4xl rounded-2xl border border-cyan-400/25 bg-[#071522] p-4 shadow-[0_0_60px_rgba(8,145,178,.15)] sm:p-6">
   <header className="mb-5 flex items-center justify-between gap-3"><div><p className="font-mono text-[10px] tracking-[.2em] text-cyan-300">MEGAN / BACKGROUND OPERATIONS</p><h2 className="mt-1 text-xl font-semibold text-sky-50">Execution center</h2><p className="mt-1 text-xs text-slate-400">Persistent tasks, device agents, approvals and scheduled work.</p></div><button onClick={onClose} className="rounded-lg border border-slate-700 p-2 text-slate-300" aria-label="Close execution center"><X className="h-4 w-4"/></button></header>
   {error&&<p role="alert" className="mb-3 rounded-lg border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">{error}</p>}
   <div className="grid gap-4 lg:grid-cols-[1.1fr_.9fr]">
    <form onSubmit={submit} className="rounded-xl border border-sky-400/15 bg-slate-950/45 p-4">
     <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-sky-100"><Plus className="h-4 w-4 text-cyan-300"/>Create a persistent task</h3>
     <label className="mb-3 block text-xs text-slate-400">Task title<input className={field+' mt-1'} value={title} onChange={e=>setTitle(e.target.value)} maxLength={160} required placeholder="Check my Windows PC"/></label>
     <label className="mb-3 block text-xs text-slate-400">Instructions<textarea className={field+' mt-1 min-h-24'} value={instructions} onChange={e=>setInstructions(e.target.value)} maxLength={12000} required placeholder="Describe what Megan should do and what result you need."/></label>
     <div className="grid grid-cols-2 gap-3">
      <label className="text-xs text-slate-400">Execution location<select className={field+' mt-1'} value={target} onChange={e=>setTarget(e.target.value as any)}><option value="device">My Windows device</option><option value="cloud">Cloud task queue</option></select></label>
      <label className="text-xs text-slate-400">Operating mode<select className={field+' mt-1'} value={mode} onChange={e=>setMode(e.target.value)}><option value="supervised">Work / supervised</option><option value="autonomous">Autonomous (allow-listed)</option><option value="x">X-Mode (approval-gated)</option></select></label>
     </div>
     {target==='device'&&<label className="mt-3 block text-xs text-slate-400">Allowed device action<select className={field+' mt-1'} value={action} onChange={e=>setAction(e.target.value)}><option value="get_system_info">System information</option><option value="get_disk_usage">Disk usage</option><option value="get_processes">Running processes</option><option value="get_network_status">Network status (approval required; reveals local addressing)</option><option value="get_audio_status">Audio devices and services (approval required)</option><option value="test_speaker">Play speaker test tone (approval required)</option><option value="media_control">Media / volume control (approval required)</option><option value="discover_applications">Discover installed applications (read-only)</option><option value="list_windows">List visible app windows (read-only)</option><option value="list_user_files">List files in user profile</option><option value="read_text_file">Read a text file</option><option value="write_text_file">Write a text file (approval required)</option><option value="create_folder">Create a folder (approval required)</option><option value="copy_user_file">Copy a file (approval required)</option><option value="move_user_file">Move a file (approval required)</option><option value="open_url">Open an HTTPS page (approval required)</option><option value="open_app">Open an installed app (approval required)</option><option value="type_text_in_window">Type into a verified app window (approval required)</option><option value="capture_screen">Capture screen for vision review (approval required)</option><option value="click_screen">Click a verified window (approval required)</option><option value="press_key">Press a key or shortcut (approval required)</option><option value="scroll_screen">Scroll a verified window (approval required)</option><option value="set_window_state">Minimize / maximize / restore window (approval required)</option><option value="close_window">Close a window gracefully (approval required)</option><option value="get_clipboard">Read text clipboard (approval required)</option><option value="set_clipboard">Set text clipboard (approval required)</option><option value="desktop_sequence">Multi-step desktop sequence (approval required)</option><option value="run_powershell">PowerShell automation (approval required)</option></select></label>}{target==='device'&&<label className="mt-3 block text-xs text-slate-400">Action arguments (JSON)<textarea className={field+' mt-1 min-h-20 font-mono text-[11px]'} value={toolArgs} onChange={e=>setToolArgs(e.target.value)} spellCheck={false}/><span className="mt-1 block text-[10px] text-slate-500">Use paths relative to your Windows user folder, such as Documents/notes.txt. For window actions, supply the exact expected_title from list_windows; process_id is optional only when the title uniquely identifies one window. click_screen and scroll_screen also need x/y coordinates inside the current virtual desktop. press_key accepts one key and optional CTRL, ALT or SHIFT modifiers. desktop_sequence uses a steps array of up to 12 objects, each with action and arguments; it stops at the first failed step. capture_screen and clipboard reads expose private content; every screen/clipboard read, click, key press, app/window change, file change, clipboard write, sequence and PowerShell task requires approval. A captured screenshot can be attached to the vision chat so Megan can inspect it with your connected vision model. PowerShell runs as your signed-in user with a 120-second limit; the agent does not receive administrator privileges.</span></label>}
     {target==='cloud'&&<div className="mt-3 space-y-2 rounded-lg border border-cyan-400/15 bg-cyan-500/5 p-3">
       <p className="text-xs font-semibold text-cyan-100">Automatic tool and account selection</p>
       <p className="text-xs leading-relaxed text-slate-300">Megan automatically discovers connected apps and selects the tools required for your task. You do not need to choose a Composio account or enter a tool slug. Megan can plan multiple steps and uses your signed-in Composio session.</p>
       <p className="text-[10px] text-slate-400">{connectedApps.filter(a=>a.status==='ACTIVE').length?connectedApps.filter(a=>a.status==='ACTIVE').length+' active app connection(s) are available for discovery.':'No active Composio app connections detected. Connect Google Drive and any other required apps under App connections.'} Actions that send, create, update, delete or publish information remain subject to your app and project approval policies.</p>
      </div>}
     {formError&&<p role="alert" className="mt-2 text-xs text-rose-300">{formError}</p>}

     {target==='device'&&<label className="mt-3 block text-xs text-slate-400">Run at (optional)<input className={field+' mt-1'} type="datetime-local" value={schedule} onChange={e=>setSchedule(e.target.value)}/></label>}
     {target==='device'&&<label className="mt-3 flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={approval} onChange={e=>setApproval(e.target.checked)} className="accent-cyan-400"/> Require my approval before execution</label>}
     <button disabled={busy} className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg border border-cyan-300/40 bg-cyan-500/15 px-4 py-2.5 text-sm font-semibold text-cyan-100 disabled:opacity-50"><Play className="h-4 w-4"/>{busy?'Starting…':target==='cloud'?'Plan and run mission':'Save device task'}</button>
     {target==='cloud'&&<p className="mt-2 text-[10px] text-cyan-200/70">Cloud missions use Megan's multi-step agent runner. Progress is saved to Agent Runs; approvals pause the mission until you approve or reject an action.</p>}
     {target==='cloud'&&missionError&&<p role="alert" className="mt-2 text-xs text-rose-300">{missionError}</p>}
     {target==='cloud'&&missionStatus!=='idle'&&<div className="mt-3 space-y-2 rounded-lg border border-sky-400/15 bg-slate-950/80 p-3">
       <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[10px] text-slate-400">MISSION {activeRunId?activeRunId.slice(0,8):'STARTING'}</span><span className="font-mono text-[10px] text-cyan-200">{missionStatus.toUpperCase()}</span></div>
       {missionOutput&&<pre className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words text-[10px] text-sky-100">{missionOutput}</pre>}
       {missionEvents.map((item,index)=><div key={String(item.runId||'mission')+'-'+index} className="border-t border-sky-400/10 pt-1.5 text-[10px] text-slate-300"><span className="mr-2 font-mono text-[8px] text-cyan-300">{String(item.type||'EVENT').replaceAll('_',' ').toUpperCase()}</span>{item.title||item.message||item.finalSummary||item.reason||item.status||'Agent update'}{item.type==='agent_plan'&&Array.isArray(item.plan?.steps)&&<p className="mt-1 text-[9px] text-slate-500">{item.plan.steps.map((step:any,index:number)=>(index+1)+'. '+step.title).join(' · ')}</p>}</div>)}
       {pendingApproval&&<div className="space-y-2 rounded-lg border border-amber-400/30 bg-amber-500/5 p-3">
        <strong className="text-[11px] text-amber-100">Approval required</strong>
        <p className="text-[10px] text-slate-300">{pendingApproval.app_slug} · {pendingApproval.action_name}</p>
        <p className="text-[10px] text-slate-400">{pendingApproval.risk_summary}</p>
        <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={approvalBusy} onClick={()=>void resolveApproval('reject')} className="rounded border border-rose-400/30 px-3 py-1.5 text-[10px] text-rose-200 disabled:opacity-40">Reject</button><button type="button" disabled={approvalBusy} onClick={()=>void resolveApproval('approve')} className="rounded border border-amber-300/40 bg-amber-400/10 px-3 py-1.5 text-[10px] font-semibold text-amber-100 disabled:opacity-40">{approvalBusy?'PROCESSING…':'Approve once & resume'}</button></div>
       </div>}
     </div>}
    </form>
    <div className="space-y-4">
     <section className="rounded-xl border border-sky-400/15 bg-slate-950/45 p-4"><h3 className="mb-2 text-sm font-semibold text-sky-100">Register an MCP server</h3><form onSubmit={async e=>{e.preventDefault();await onAddMcpServer({name:mcpName,endpoint:mcpEndpoint,api_key:mcpSecret});setMcpName('');setMcpEndpoint('');setMcpSecret('');}} className="space-y-2"><input className={field} value={mcpName} onChange={e=>setMcpName(e.target.value)} required placeholder="Server name"/><input className={field} type="url" value={mcpEndpoint} onChange={e=>setMcpEndpoint(e.target.value)} required placeholder="https://mcp.example.com/mcp"/><input className={field} type="password" value={mcpSecret} onChange={e=>setMcpSecret(e.target.value)} placeholder="Optional bearer token"/><button disabled={busy} className="rounded border border-cyan-400/25 px-3 py-1.5 text-[10px] text-cyan-200">＋ Save MCP server</button></form><div className="mt-3 space-y-1">{mcpServers.map(s=><p key={s.id} className="truncate text-[10px] text-slate-400">{s.name} · {s.endpoint}</p>)}</div></section>

     <section className="rounded-xl border border-sky-400/15 bg-slate-950/45 p-4"><div className="mb-3 flex items-center justify-between"><h3 className="flex items-center gap-2 text-sm font-semibold text-sky-100"><Laptop className="h-4 w-4 text-cyan-300"/>Connected devices</h3><button disabled={busy} onClick={()=>void onEnroll()} className="rounded border border-cyan-400/25 px-2 py-1 text-[10px] text-cyan-200">＋ Enroll Windows PC</button></div>
      {devices.length?devices.map(d=><div key={d.id} className="mb-2 rounded-lg border border-slate-800 p-2.5"><div className="flex justify-between text-xs text-slate-200"><strong>{d.name}</strong><span className={d.status==='active'?'text-emerald-300':'text-slate-500'}>{d.status.toUpperCase()}</span></div><p className="mt-1 text-[10px] text-slate-500">{d.platform} · Last seen {d.last_seen_at?new Date(d.last_seen_at).toLocaleString():'never'}</p>{d.status==='active'&&<button onClick={()=>void onRevokeDevice(d.id)} className="mt-2 rounded border border-rose-400/25 px-2 py-1 text-[10px] text-rose-200">Revoke device</button>}</div>):<p className="text-xs text-slate-500">No devices enrolled yet.</p>}
      {deviceToken&&<div className="mt-3 rounded-lg border border-amber-300/30 bg-amber-500/5 p-3"><p className="text-xs font-semibold text-amber-100">One-time enrollment token</p><p className="my-2 break-all font-mono text-[10px] text-amber-200">{deviceToken}</p><div className="flex gap-2"><button onClick={()=>void copyToken()} className="flex items-center gap-1 rounded border border-amber-300/30 px-2 py-1 text-[10px] text-amber-100"><Copy className="h-3 w-3"/>{copied?'Copied':'Copy token'}</button><button onClick={onClearToken} className="rounded border border-slate-700 px-2 py-1 text-[10px] text-slate-300">Dismiss</button></div><p className="mt-2 text-[10px] text-amber-200/70">Save it in the Windows agent now. Megan cannot display it again.</p></div>}
     </section>
     <section className="rounded-xl border border-sky-400/15 bg-slate-950/45 p-4"><div className="mb-3 flex items-center justify-between"><h3 className="flex items-center gap-2 text-sm font-semibold text-sky-100"><Activity className="h-4 w-4 text-cyan-300"/>Task queue</h3><span className="font-mono text-[10px] text-cyan-300">{jobs.length} TASKS</span></div>
      <div className="max-h-72 space-y-2 overflow-y-auto">{jobs.length?jobs.map(j=><article key={j.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"><div className="flex items-start justify-between gap-2"><strong className="text-xs text-slate-100">{j.title}</strong><span className="shrink-0 rounded border border-cyan-400/20 px-1.5 py-0.5 font-mono text-[9px] text-cyan-200">{j.status.replace('_',' ').toUpperCase()}</span></div><p className="mt-1 text-[10px] text-slate-500">{j.target} · {j.mode}{j.action?' · '+j.action.replaceAll('_',' '):''} · {new Date(j.created_at).toLocaleString()}</p>{j.action==='run_powershell'&&typeof j.arguments?.script==='string'&&<pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded border border-amber-400/20 bg-amber-500/5 p-2 text-[10px] text-amber-100">PowerShell script for review:\n{j.arguments.script}</pre>}{['open_app','type_text_in_window','click_screen','press_key','scroll_screen','set_window_state','close_window','set_clipboard','desktop_sequence'].includes(j.action||'')&&j.arguments&&<pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded border border-amber-400/20 bg-amber-500/5 p-2 text-[10px] text-amber-100">Action details for review:\n{JSON.stringify(j.arguments,null,2)}</pre>}{getScreenshotPayload(j.result)&&<div className="mt-2 space-y-2 rounded-lg border border-cyan-400/20 bg-slate-950/70 p-2"><p className="text-[10px] font-semibold text-cyan-200">Windows screenshot · private preview</p><img src={getScreenshotPayload(j.result)!.data_url} alt="Captured Windows desktop screenshot" className="max-h-72 w-full rounded object-contain"/><p className="text-[10px] text-slate-400">Virtual desktop: {getScreenshotPayload(j.result)!.virtual_screen.width} × {getScreenshotPayload(j.result)!.virtual_screen.height} px · image: {getScreenshotPayload(j.result)!.virtual_screen.image_width} × {getScreenshotPayload(j.result)!.virtual_screen.image_height} px</p><div className="flex flex-wrap gap-2"><button type="button" onClick={()=>onAttachScreenshot(getScreenshotPayload(j.result)!.data_url,getScreenshotPayload(j.result)!.virtual_screen,'chat')} className="rounded border border-cyan-300/30 px-3 py-1.5 text-[10px] font-medium text-cyan-100 hover:bg-cyan-400/10">Ask Megan about this screen</button><button type="button" onClick={()=>onAttachScreenshot(getScreenshotPayload(j.result)!.data_url,getScreenshotPayload(j.result)!.virtual_screen,'pc')} className="rounded border border-amber-300/30 px-3 py-1.5 text-[10px] font-medium text-amber-100 hover:bg-amber-400/10">Use screenshot for a PC task</button></div></div>}{j.result&&!getScreenshotPayload(j.result)&&<pre className="mt-2 max-h-24 overflow-auto whitespace-pre-wrap break-words text-[10px] text-emerald-200">{j.result}</pre>}{j.error&&<p className="mt-2 text-[10px] text-rose-300">{j.error}</p>}<div className="mt-2 flex flex-wrap gap-2">{j.status==='awaiting_approval'&&<button onClick={()=>void onAction(j.id,'approve')} className="flex items-center gap-1 rounded border border-emerald-400/30 px-2 py-1 text-[10px] text-emerald-200"><Check className="h-3 w-3"/>Approve</button>}{['queued','scheduled','awaiting_approval','running'].includes(j.status)&&<button onClick={()=>void onAction(j.id,'cancel')} className="rounded border border-rose-400/25 px-2 py-1 text-[10px] text-rose-200">Cancel</button>}{['failed','cancelled'].includes(j.status)&&<button onClick={()=>void onAction(j.id,'retry')} className="flex items-center gap-1 rounded border border-cyan-400/25 px-2 py-1 text-[10px] text-cyan-200"><RefreshCw className="h-3 w-3"/>Retry</button>}{j.schedule_at&&<span className="flex items-center gap-1 text-[10px] text-slate-500"><Clock3 className="h-3 w-3"/>{new Date(j.schedule_at).toLocaleString()}</span>}</div></article>):<p className="text-xs text-slate-500">Your persistent tasks will appear here.</p>}</div>
     </section>
    </div>
   </div>
   <p className="mt-4 flex items-center gap-2 text-[10px] text-slate-500"><ShieldCheck className="h-3.5 w-3.5 text-cyan-300"/>Device execution is outbound-only and restricted to reviewed, allow-listed actions. Connected-app missions use account-scoped sessions and your configured approval policies.</p>
  </section>
 </div>;
}
