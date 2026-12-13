// Megan execution state manager.
//
// Keeps the in-flight task in one place so the chat pipeline, the voice pipeline and
// the execution API all observe the same task. Two layers are supported:
//
//   * transient  — a bounded in-memory ring of active/recent tasks (per Worker isolate)
//   * durable    — a small JSON document in megan_execution_state (Supabase)
//
// The in-memory layer makes the interface responsive; the durable layer is what lets
// an interrupted task be resumed across isolates and sessions. Neither layer is
// trusted for authorisation: ownership is re-checked on every read and write.

export const TASK_STATES = Object.freeze([
  "created",
  "planning",
  "awaiting_approval",
  "running",
  "verifying",
  "completed",
  "failed",
  "cancelled",
  "paused"
]);

export const TERMINAL_STATES = new Set(["completed", "failed", "cancelled"]);

const MAX_TRACKED = 64;

/** Process-local task memory. Isolates are short-lived, so this is a cache only. */
const ACTIVE_TASKS = new Map();

function nowIso() {
  return new Date().toISOString();
}

function cloneStep(step = {}, index = 0) {
  return {
    index,
    action: String(step.action || ""),
    label: String(step.label || step.action || "Step"),
    status: String(step.status || "pending"),
    attempt: Number(step.attempt) || 0,
    result: step.result === undefined || step.result === null ? null : String(step.result).slice(0, 4000),
    error: step.error ? String(step.error).slice(0, 1000) : null,
    verified: step.verified === true,
    startedAt: step.startedAt || null,
    completedAt: step.completedAt || null
  };
}

/** Create the canonical shape of a tracked task. */
export function createTaskState(input = {}) {
  // Accept both the planner shape (`steps`) and an existing state (`plan`) so the
  // state helpers are safe to call on their own output.
  const tasks = Array.isArray(input.steps) ? input.steps : Array.isArray(input.plan) ? input.plan : [];
  return {
    id: String(input.id || ""),
    userId: String(input.userId || ""),
    conversationId: input.conversationId ? String(input.conversationId) : null,
    title: String(input.title || "Task").slice(0, 200),
    instruction: String(input.instruction || "").slice(0, 8000),
    surface: String(input.surface || "device"),
    mode: String(input.mode || "autonomous"),
    status: TASK_STATES.includes(input.status) ? input.status : "created",
    plan: tasks.map((step, index) => cloneStep(step, index)),
    currentStep: Math.max(0, Number(input.currentStep) || 0),
    verification: input.verification && typeof input.verification === "object" ? input.verification : null,
    error: input.error ? String(input.error).slice(0, 2000) : null,
    createdAt: input.createdAt || nowIso(),
    updatedAt: input.updatedAt || nowIso()
  };
}

/** Record or update a task in the process-local cache. */
export function rememberTask(state) {
  if (!state?.id) return state;
  const normalized = createTaskState(state);
  normalized.updatedAt = nowIso();
  ACTIVE_TASKS.set(normalized.id, normalized);
  if (ACTIVE_TASKS.size > MAX_TRACKED) {
    const oldest = [...ACTIVE_TASKS.values()]
      .sort((left, right) => String(left.updatedAt).localeCompare(String(right.updatedAt)))
      .slice(0, ACTIVE_TASKS.size - MAX_TRACKED);
    for (const task of oldest) ACTIVE_TASKS.delete(task.id);
  }
  return normalized;
}

/** Read a tracked task, optionally restricted to one owner. */
export function getTrackedTask(id, userId = null) {
  const task = ACTIVE_TASKS.get(String(id || ""));
  if (!task) return null;
  if (userId && task.userId && task.userId !== String(userId)) return null;
  return task;
}

export function listTrackedTasks(userId) {
  return [...ACTIVE_TASKS.values()]
    .filter((task) => !userId || task.userId === String(userId))
    .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
}

export function forgetTrackedTask(id) {
  return ACTIVE_TASKS.delete(String(id || ""));
}

/** Reset the local cache — used by tests. */
export function resetTrackedTasks() {
  ACTIVE_TASKS.clear();
}

/**
 * Advance a task to a new step status, keeping the plan and the headline status in
 * sync. Pure: returns a new object and never mutates the input.
 */
export function applyStepUpdate(state, { index, status, result = null, error = null, verified = false } = {}) {
  const base = createTaskState(state);
  const position = Math.max(0, Math.min(base.plan.length - 1, Number(index) || 0));
  if (base.plan[position]) {
    const step = base.plan[position];
    step.status = String(status || step.status);
    if (result !== null) step.result = String(result).slice(0, 4000);
    if (error !== null) step.error = String(error).slice(0, 1000);
    if (verified) step.verified = true;
    if (step.status === "running" && !step.startedAt) step.startedAt = nowIso();
    if (["completed", "failed", "skipped"].includes(step.status)) step.completedAt = nowIso();
    if (step.status === "failed") step.attempt = Number(step.attempt || 0) + 1;
    base.currentStep = position;
  }
  const hasFailed = base.plan.some((step) => step.status === "failed");
  const allDone = base.plan.every((step) => ["completed", "skipped", "cancelled"].includes(step.status));
  if (allDone) base.status = "verifying";
  else if (hasFailed) base.status = "failed";
  else base.status = "running";
  base.updatedAt = nowIso();
  return base;
}

/**
 * Merge a durable record (from the database) with the local cache. The durable record
 * wins for status and results because it is the shared source of truth.
 */
export function mergeDurableTask(local, durable) {
  if (!durable) return local || null;
  const merged = createTaskState({
    ...(local || {}),
    ...durable,
    steps: Array.isArray(durable.plan) && durable.plan.length ? durable.plan : (local?.plan || [])
  });
  merged.id = String(durable.id || local?.id || "");
  merged.userId = String(durable.user_id || durable.userId || local?.userId || "");
  merged.status = TASK_STATES.includes(durable.status) ? durable.status : merged.status;
  return merged;
}

/**
 * Decide whether an interrupted task can be resumed safely.
 *
 * A task resumes only when it is not terminal, has at least one unfinished step, and
 * no step failed in a way that makes replay unsafe. Completed steps are never repeated.
 */
export function planResume(state) {
  const task = createTaskState(state);
  if (TERMINAL_STATES.has(task.status)) {
    return { resumable: false, reason: "This task already finished as " + task.status + ".", startIndex: null };
  }
  const pendingIndex = task.plan.findIndex((step) => !["completed", "skipped", "cancelled"].includes(step.status));
  if (pendingIndex < 0) {
    return { resumable: false, reason: "Every step in this task already finished.", startIndex: null };
  }
  const unsafe = task.plan.findIndex((step, index) =>
    index >= pendingIndex && step.status === "failed" && step.attempt >= 2);
  if (unsafe >= 0) {
    return {
      resumable: false,
      reason: "Step " + (unsafe + 1) + " failed repeatedly, so Megan will not repeat it automatically.",
      startIndex: null
    };
  }
  return {
    resumable: true,
    startIndex: pendingIndex,
    alreadyCompleted: task.plan.slice(0, pendingIndex).map((step, index) => ({ index, label: step.label, result: step.result })),
    reason: "Continue from step " + (pendingIndex + 1) + " without repeating completed work."
  };
}

/** Detect a duplicate request that is already active. */
export function findDuplicateTask(userId, instruction, tasks = null) {
  const normalized = String(instruction || "").trim().toLowerCase();
  if (!normalized) return null;
  const pool = Array.isArray(tasks) ? tasks : listTrackedTasks(userId);
  return pool.find((task) =>
    task.userId === String(userId || task.userId) &&
    !TERMINAL_STATES.has(task.status) &&
    String(task.instruction || "").trim().toLowerCase() === normalized
  ) || null;
}

/** Compact, model-facing description of a task. */
export function describeTaskState(state) {
  const task = createTaskState(state);
  const lines = task.plan.map((step, index) => {
    const marker = step.status === "completed" ? "✓" : step.status === "failed" ? "✕" : step.status === "running" ? "→" : "•";
    return marker + " " + (index + 1) + ". " + step.label +
      (step.error ? " — " + step.error : step.result ? " — " + String(step.result).split("\n")[0].slice(0, 160) : "");
  });
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    currentStep: task.currentStep,
    steps: task.plan.length,
    completed: task.plan.filter((step) => step.status === "completed").length,
    failed: task.plan.filter((step) => step.status === "failed").length,
    summary: lines.join("\n").slice(0, 4000)
  };
}

/**
 * Ask a planner for a diagnostic and a repair, with all model-authored output treated
 * as a proposal that the policy layer re-validates. Kept here so every caller gets the
 * same bounded reflection loop.
 */
export async function reflectOnFailure({ step, error, askModel, context = {} } = {}) {
  if (typeof askModel !== "function") {
    return { action: "stop", reason: "No repair planner is configured." };
  }
  const prompt = [
    "A desktop automation step failed. Decide the safest recovery.",
    "Step action: " + String(step?.action || "unknown"),
    "Step label: " + String(step?.label || ""),
    "Error: " + String(error || "unknown error").slice(0, 900),
    "Return JSON only: {\"action\":\"retry\"|\"replace\"|\"stop\",\"reason\":string,\"step\"?:{\"action\":string,\"label\":string,\"arguments\":object}}.",
    "Rules: never invent credentials; never choose a destructive action as a repair; keep the repair to one catalogue action."
  ].join("\n");
  try {
    const raw = await askModel(prompt, context);
    const parsed = typeof raw === "string" ? JSON.parse(String(raw).replace(/^```(?:json)?/i, "").replace(/```$/, "").trim()) : raw;
    const action = ["retry", "replace", "stop"].includes(parsed?.action) ? parsed.action : "stop";
    return { action, reason: String(parsed?.reason || "").slice(0, 500), step: parsed?.step || null };
  } catch {
    return { action: "stop", reason: "The repair planner did not return a usable decision." };
  }
}
