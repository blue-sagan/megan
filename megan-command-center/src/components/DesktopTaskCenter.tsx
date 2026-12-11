import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronRight, CirclePause, CirclePlay, Laptop, RefreshCw, ShieldCheck, X, Zap } from 'lucide-react';

export type DesktopArtifact = {
  id: string;
  artifact_type: string;
  mime_type: string;
  byte_size: number;
  width: number;
  height: number;
  created_at?: string;
  previewUrl?: string | null;
};

export type DesktopStep = {
  step_index: number;
  action: string;
  label?: string | null;
  risk?: string;
  status: string;
  result?: string | null;
  error?: string | null;
  duration_ms?: number | null;
};

export type DesktopTask = {
  id: string;
  title: string;
  instructions?: string;
  status: string;
  mode?: string;
  approval_required?: boolean;
  current_step?: number | null;
  progress?: Record<string, any> | null;
  plan?: Array<{ action: string; label?: string; risk?: string; arguments?: Record<string, unknown> }> | null;
  result?: string | null;
  error?: string | null;
  device_id?: string | null;
  created_at?: string;
  completed_at?: string | null;
};

export type DesktopDevice = {
  id: string;
  name: string;
  platform: string;
  status: string;
  online?: boolean;
  last_seen_at?: string | null;
  permission_scopes?: string[];
  agent_version?: string | null;
};

type Props = {
  tasks: DesktopTask[];
  devices: DesktopDevice[];
  busy: boolean;
  error: string;
  onCreate: (instruction: string) => Promise<void>;
  onAction: (id: string, action: 'approve' | 'cancel' | 'retry' | 'pause' | 'resume') => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenExecutionCenter: () => void;
  loadSteps: (taskId: string) => Promise<{ steps?: DesktopStep[]; approvals?: Array<Record<string, unknown>>; artifacts?: DesktopArtifact[] }>;
};

const STATUS_STYLES: Record<string, string> = {
  queued: 'border-sky-400/30 text-sky-200',
  running: 'border-cyan-300/40 text-cyan-100',
  paused: 'border-amber-300/40 text-amber-100',
  awaiting_approval: 'border-amber-300/50 text-amber-100',
  scheduled: 'border-violet-300/40 text-violet-100',
  completed: 'border-emerald-300/40 text-emerald-200',
  failed: 'border-rose-400/50 text-rose-200',
  cancelled: 'border-slate-500/40 text-slate-300'
};

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

function timeAgo(value?: string | null) {
  if (!value) return 'never';
  const delta = Date.now() - Date.parse(value);
  if (!Number.isFinite(delta)) return 'unknown';
  if (delta < 60_000) return 'just now';
  if (delta < 3_600_000) return Math.round(delta / 60_000) + ' min ago';
  if (delta < 86_400_000) return Math.round(delta / 3_600_000) + ' h ago';
  return new Date(value).toLocaleDateString();
}

/**
 * Desktop task center.
 *
 * Every desktop task runs as its own conversation with live progress, the current
 * execution step, inline approvals, pause/resume/cancel, and the final result. The
 * user never has to leave this panel for a terminal or a script editor.
 */
export function DesktopTaskCenter({ tasks, devices, busy, error, onCreate, onAction, onRefresh, onOpenExecutionCenter, loadSteps }: Props) {
  const [instruction, setInstruction] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [steps, setSteps] = useState<DesktopStep[]>([]);
  const [artifacts, setArtifacts] = useState<DesktopArtifact[]>([]);
  const [stepsLoading, setStepsLoading] = useState(false);
  const [localError, setLocalError] = useState('');
  const timerRef = useRef<number | null>(null);

  const selected = tasks.find(task => task.id === selectedId) || tasks[0] || null;

  const fetchSteps = useCallback(async (taskId: string) => {
    if (!taskId) return;
    setStepsLoading(true);
    try {
      const data = await loadSteps(taskId);
      setSteps(Array.isArray(data?.steps) ? data.steps as DesktopStep[] : []);
      setArtifacts(Array.isArray(data?.artifacts) ? data.artifacts as DesktopArtifact[] : []);
    } catch { /* Keep the last known step list during a temporary network issue. */ }
    finally { setStepsLoading(false); }
  }, [loadSteps]);

  useEffect(() => {
    if (!selected?.id) { setSteps([]); setArtifacts([]); return; }
    void fetchSteps(selected.id);
    if (TERMINAL.has(selected.status)) return;
    timerRef.current = window.setInterval(() => { void fetchSteps(selected.id); }, 4000);
    return () => { if (timerRef.current !== null) window.clearInterval(timerRef.current); };
  }, [selected?.id, selected?.status, fetchSteps]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = instruction.trim();
    if (value.length < 4) { setLocalError('Describe the desktop task in a few words.'); return; }
    setLocalError('');
    try { await onCreate(value); setInstruction(''); }
    catch (reason) { setLocalError(reason instanceof Error ? reason.message : 'Megan could not start that task.'); }
  };

  const plan = selected?.plan && selected.plan.length ? selected.plan : [];
  const merged = plan.map((item, index) => {
    const reported = steps.find(step => Number(step.step_index) === index);
    return {
      index,
      action: item.action,
      label: item.label || reported?.label || item.action,
      risk: item.risk || 'routine',
      status: reported?.status || (typeof selected?.current_step === 'number' && selected.current_step > index ? 'completed' : 'pending'),
      result: reported?.result || null,
      error: reported?.error || null,
      duration_ms: reported?.duration_ms || null
    };
  });

  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-hidden">
      <section className="hud-panel rounded-xl px-4 py-3">
        <p className="font-mono text-[9px] tracking-[.18em] text-cyan-300">MEGAN / DESKTOP AGENT</p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-display text-lg text-sky-50">Windows automation</h1>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded border border-sky-400/20 px-2 py-1 font-mono text-[9px] text-cyan-200">
              {devices.filter(device => device.online).length}/{devices.length} DEVICE ONLINE
            </span>
            <button type="button" onClick={() => void onRefresh()} className="flex items-center gap-1 rounded border border-sky-400/25 px-2 py-1 text-[10px] text-sky-200">
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
            <button type="button" onClick={onOpenExecutionCenter} className="rounded border border-cyan-400/30 bg-cyan-500/10 px-2 py-1 text-[10px] text-cyan-100">
              Execution center
            </button>
          </div>
        </div>
        <p className="mt-1 text-[11px] text-slate-400">
          Describe the task in plain language. Megan chooses the actions, runs routine steps automatically, and asks once before anything sensitive.
        </p>
      </section>

      {(error || localError) && (
        <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">{localError || error}</p>
      )}

      <form onSubmit={submit} className="hud-panel rounded-xl p-3">
        <label className="block text-[10px] text-slate-400">
          What should Megan do on your PC?
          <textarea
            value={instruction}
            onChange={event => setInstruction(event.target.value)}
            maxLength={4000}
            placeholder="Organize my downloads folder and show me the result"
            className="mt-1 min-h-20 w-full rounded-lg border border-sky-400/20 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-300/60"
          />
        </label>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] text-slate-500">
            <ShieldCheck className="mr-1 inline h-3 w-3 text-cyan-300" />
            Routine actions run at once. Deletes, installs, settings changes and shell commands wait for one approval.
          </p>
          <button disabled={busy} className="flex items-center gap-2 rounded-lg border border-cyan-300/40 bg-cyan-500/15 px-4 py-2 text-xs font-semibold text-cyan-100 disabled:opacity-50">
            <Zap className="h-3.5 w-3.5" /> {busy ? 'Starting…' : 'Run on my PC'}
          </button>
        </div>
      </form>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
        <section className="hud-panel min-h-0 overflow-hidden rounded-xl p-3">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-display text-xs font-semibold tracking-[.12em] text-sky-100">TASK CONVERSATIONS</h2>
            <span className="font-mono text-[9px] text-cyan-300">{tasks.length}</span>
          </div>
          <div className="max-h-full space-y-1.5 overflow-y-auto hud-scroll">
            {tasks.length ? tasks.map(task => (
              <button
                key={task.id}
                type="button"
                onClick={() => setSelectedId(task.id)}
                className={`w-full rounded-lg border px-2.5 py-2 text-left transition ${selected?.id === task.id ? 'border-cyan-400/45 bg-cyan-500/10' : 'border-sky-400/10 bg-slate-950/55 hover:border-sky-400/30'}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="truncate text-[11px] text-slate-100">{task.title}</span>
                  <span className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[8px] ${STATUS_STYLES[task.status] || 'border-slate-500/40 text-slate-300'}`}>
                    {task.status.replace(/_/g, ' ').toUpperCase()}
                  </span>
                </div>
                <p className="mt-1 font-mono text-[9px] text-slate-500">{timeAgo(task.created_at)} · {task.plan?.length || 1} step(s)</p>
              </button>
            )) : <p className="text-xs text-slate-400">No desktop tasks yet. Your tasks stay here so you can resume them later.</p>}
          </div>
        </section>

        <section className="hud-panel flex min-h-0 flex-col gap-2 overflow-hidden rounded-xl p-3">
          {selected ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-sky-50">{selected.title}</h2>
                  <p className="mt-0.5 text-[10px] text-slate-400">
                    {devices.find(device => device.id === selected.device_id)?.name || 'No device assigned'} · step {(selected.current_step || 0) + 1} of {plan.length || 1} · {timeAgo(selected.created_at)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {selected.status === 'awaiting_approval' && (
                    <button onClick={() => void onAction(selected.id, 'approve')} disabled={busy}
                      className="flex items-center gap-1 rounded border border-amber-300/50 bg-amber-400/15 px-2.5 py-1.5 text-[10px] font-semibold text-amber-100 disabled:opacity-40">
                      <Check className="h-3 w-3" /> Approve &amp; run
                    </button>
                  )}
                  {selected.status === 'running' && (
                    <button onClick={() => void onAction(selected.id, 'pause')} disabled={busy}
                      className="flex items-center gap-1 rounded border border-amber-300/40 px-2 py-1 text-[10px] text-amber-100 disabled:opacity-40">
                      <CirclePause className="h-3 w-3" /> Pause
                    </button>
                  )}
                  {selected.status === 'paused' && (
                    <button onClick={() => void onAction(selected.id, 'resume')} disabled={busy}
                      className="flex items-center gap-1 rounded border border-cyan-300/40 px-2 py-1 text-[10px] text-cyan-100 disabled:opacity-40">
                      <CirclePlay className="h-3 w-3" /> Resume
                    </button>
                  )}
                  {!TERMINAL.has(selected.status) && (
                    <button onClick={() => void onAction(selected.id, 'cancel')} disabled={busy}
                      className="flex items-center gap-1 rounded border border-rose-400/40 px-2 py-1 text-[10px] text-rose-200 disabled:opacity-40">
                      <X className="h-3 w-3" /> Cancel
                    </button>
                  )}
                  {(selected.status === 'failed' || selected.status === 'cancelled') && (
                    <button onClick={() => void onAction(selected.id, 'retry')} disabled={busy}
                      className="flex items-center gap-1 rounded border border-cyan-400/30 px-2 py-1 text-[10px] text-cyan-200 disabled:opacity-40">
                      <RefreshCw className="h-3 w-3" /> Retry
                    </button>
                  )}
                </div>
              </div>

              {selected.status === 'awaiting_approval' && (
                <div className="rounded-lg border border-amber-400/30 bg-amber-500/5 px-3 py-2">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-100">
                    <AlertTriangle className="h-3.5 w-3.5" /> Approval needed before this task starts
                  </p>
                  <p className="mt-1 text-[10px] text-slate-300">{String(selected.progress?.summary || 'This task includes at least one sensitive desktop action.')}</p>
                  <p className="mt-1 text-[10px] text-slate-400">Nothing has run yet. Approve to start the whole plan; routine steps will not ask again.</p>
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto hud-scroll">
                <ol className="space-y-1.5">
                  {merged.length ? merged.map(step => {
                    const done = step.status === 'completed';
                    const failed = step.status === 'failed';
                    const active = !done && !failed && step.status !== 'pending';
                    return (
                      <li key={step.index} className={`rounded-lg border px-2.5 py-2 ${
                        failed ? 'border-rose-400/30 bg-rose-500/5'
                          : done ? 'border-emerald-400/20 bg-emerald-500/5'
                            : active ? 'border-cyan-300/40 bg-cyan-500/10'
                              : 'border-sky-400/10 bg-slate-950/50'}`}>
                        <div className="flex items-start gap-2">
                          <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border font-mono text-[8px] ${
                            done ? 'border-emerald-400/50 text-emerald-300'
                              : failed ? 'border-rose-400/50 text-rose-300'
                                : active ? 'border-cyan-300/60 text-cyan-200'
                                  : 'border-slate-500/40 text-slate-400'}`}>
                            {done ? '✓' : failed ? '!' : step.index + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-100">
                              {step.label}
                              {step.risk === 'sensitive' && (
                                <span className="rounded border border-amber-300/40 px-1 py-0.5 font-mono text-[8px] text-amber-200">APPROVAL</span>
                              )}
                              <span className="font-mono text-[8px] text-slate-500">{step.status}</span>
                            </p>
                            {step.result && <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-words text-[10px] text-emerald-200/90">{step.result}</pre>}
                            {step.error && <p className="mt-1 text-[10px] text-rose-300">{step.error}</p>}
                            {step.status === 'running' && <p className="mt-1 flex items-center gap-1 text-[10px] text-cyan-200"><ChevronRight className="h-3 w-3" /> Executing on your PC…</p>}
                          </div>
                        </div>
                      </li>
                    );
                  }) : <p className="text-xs text-slate-400">The plan for this task has not been recorded yet.</p>}
                </ol>
                {stepsLoading && <p className="mt-2 font-mono text-[9px] text-slate-500">SYNCING STEP TELEMETRY…</p>}
              </div>

              {artifacts.filter(item => item.artifact_type === 'screenshot' && item.previewUrl).map(item => (
                <section key={item.id} className="rounded-lg border border-cyan-400/25 bg-slate-950/70 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-semibold text-cyan-100">Approved screenshot</p>
                      <p className="text-[9px] text-slate-400">Primary display · {item.width} × {item.height}</p>
                    </div>
                    <a href={item.previewUrl || undefined} download={`megan-screenshot-${item.id.slice(0, 8)}.jpg`}
                      className="rounded border border-cyan-400/30 px-2 py-1 text-[10px] text-cyan-100">Download image</a>
                  </div>
                  <img src={item.previewUrl || undefined} alt="Screenshot of the approved primary display"
                    loading="lazy" className="max-h-[520px] w-full rounded-md border border-slate-700 object-contain" />
                </section>
              ))}

              {(selected.result || selected.error) && (
                <div className={`rounded-lg border px-3 py-2 ${selected.error ? 'border-rose-400/30 bg-rose-500/5' : 'border-emerald-400/25 bg-emerald-500/5'}`}>
                  <p className="text-[10px] font-semibold text-slate-200">{selected.error ? 'What went wrong' : 'Result'}</p>
                  <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-[10px] text-slate-200">{selected.error || selected.result}</pre>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <Laptop className="h-8 w-8 text-cyan-300/70" />
              <p className="text-sm text-slate-200">No task selected</p>
              <p className="max-w-sm text-[11px] text-slate-400">
                Describe a desktop task above. Megan will plan it, run routine steps automatically and ask once for anything sensitive.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
