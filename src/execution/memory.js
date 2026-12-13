// Megan durable + transient task memory.
//
// `state.js` holds the pure state machine and the per-isolate cache. This module is the
// storage adapter: it persists the task document to `megan_execution_state` and writes
// the append-only audit trail to `megan_execution_audit`, always scoped to one user.
//
// Failure policy: persistence is best-effort for the *conversation* (a database hiccup
// must not block a chat reply) but audit writes report their own failure so an action is
// never described as audited when it was not stored.

import { createTaskState, rememberTask, mergeDurableTask, getTrackedTask } from "./state.js";
import { normalizeExecutionMode } from "./classify.js";

// Values the durable-state table accepts. Kept here so a write can never violate a check
// constraint just because a legacy caller passed an old mode id.
const STATE_SURFACES = ["device", "browser", "cloud", "research", "mixed"];
const STATE_STATUSES = ["created", "planning", "awaiting_approval", "running", "verifying", "completed", "failed", "cancelled", "paused"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return UUID.test(String(value || ""));
}

/** Strip anything that could be a secret before an audit row is written. */
export function redactAuditDetail(value) {
  const text = String(value ?? "");
  if (!text) return "";
  return text
    .replace(/\b(sk|pk|rnd|trs)_[A-Za-z0-9_-]{8,}\b/g, "[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, "Bearer [redacted]")
    .replace(/\b(api[_-]?key|token|password|secret)\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .replace(/[A-Za-z0-9+/_-]{40,}/g, "[redacted]")
    .slice(0, 4000);
}

/**
 * Create or update the durable record for a task.
 *
 * @param {(path: string, options?: object) => Promise<any>} dbRequest authenticated REST helper
 * @param {string} userId
 * @param {object} state task state from state.js
 */
export async function persistTaskState(dbRequest, userId, state) {
  const task = createTaskState(state);
  if (!userId || !task.id) return null;
  rememberTask(task);
  // A locally generated id (for example a research task) is not a UUID and has no
  // execution row; keep it transient instead of writing an invalid foreign key.
  if (!isUuid(task.id)) return null;
  try {
    const rows = await dbRequest(null, "megan_execution_state?on_conflict=user_id,execution_id", {
      method: "POST",
      body: {
        user_id: userId,
        execution_id: isUuid(task.id) ? task.id : null,
        title: task.title.slice(0, 200),
        instruction: task.instruction.slice(0, 8000),
        surface: STATE_SURFACES.includes(task.surface) ? task.surface : "device",
        mode: normalizeExecutionMode(task.mode, "autonomous"),
        status: STATE_STATUSES.includes(task.status) ? task.status : "created",
        steps: task.plan.map((step) => ({
          action: step.action,
          label: step.label,
          status: step.status,
          attempt: step.attempt,
          result: step.result ? String(step.result).slice(0, 2000) : null,
          error: step.error ? String(step.error).slice(0, 500) : null,
          verified: step.verified === true
        })),
        current_step: task.currentStep,
        verification: task.verification || {},
        last_error: task.error ? String(task.error).slice(0, 2000) : null,
        updated_at: new Date().toISOString()
      },
      prefer: "resolution=merge-duplicates,return=representation"
    });
    return Array.isArray(rows) ? rows[0] || null : rows;
  } catch {
    return null;
  }
}

/**
 * Load a durable task record and merge it with the local cache.
 * Returns null when the task does not exist for this user.
 */
export async function loadTaskState(dbRequest, userId, executionId) {
  const local = getTrackedTask(executionId, userId);
  if (!isUuid(executionId)) return local;
  try {
    const rows = await dbRequest(null,
      "megan_execution_state?select=*&user_id=eq." + encodeURIComponent(userId) +
      "&execution_id=eq." + encodeURIComponent(executionId) + "&limit=1");
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return local;
    return mergeDurableTask(local, {
      id: row.execution_id,
      user_id: row.user_id,
      status: row.status,
      title: row.title,
      instruction: row.instruction,
      surface: row.surface,
      mode: row.mode,
      plan: Array.isArray(row.steps) ? row.steps : [],
      currentStep: row.current_step,
      verification: row.verification,
      error: row.last_error
    });
  } catch {
    return local;
  }
}

/** List resumable tasks (paused or interrupted) for an account. */
export async function listResumableTasks(dbRequest, userId, limit = 10) {
  try {
    const rows = await dbRequest(null,
      "megan_execution_state?select=id,execution_id,title,status,surface,steps,current_step,updated_at" +
      "&user_id=eq." + encodeURIComponent(userId) +
      "&status=in.(paused,running,failed)&order=updated_at.desc&limit=" + Math.max(1, Math.min(20, limit)));
    return (Array.isArray(rows) ? rows : []).map((row) => ({
      id: row.execution_id || row.id,
      title: row.title,
      status: row.status,
      surface: row.surface,
      steps: Array.isArray(row.steps) ? row.steps.length : 0,
      current_step: row.current_step,
      updated_at: row.updated_at
    }));
  } catch {
    return [];
  }
}

/**
 * Append one audit record.
 *
 * Returns { ok, recorded }. Audit failures are reported instead of hidden: callers may
 * still complete the action, but they must not claim the action was audited.
 */
export async function recordAudit(dbRequest, userId, entry = {}) {
  const event = String(entry.event || "").slice(0, 60);
  if (!userId || !event) return { ok: false, recorded: false, reason: "Audit needs a user and an event." };
  const row = {
    user_id: userId,
    execution_id: isUuid(entry.executionId) ? entry.executionId : null,
    event,
    actor: ["megan", "user", "device", "system"].includes(entry.actor) ? entry.actor : "megan",
    mode: ["work", "autonomous", "full"].includes(entry.mode) ? entry.mode : null,
    tool: entry.tool ? String(entry.tool).slice(0, 80) : null,
    risk: ["routine", "sensitive"].includes(entry.risk) ? entry.risk : null,
    outcome: ["requested", "approved", "rejected", "dispatched", "succeeded", "failed", "cancelled", "verified", "unverified", "blocked"].includes(entry.outcome)
      ? entry.outcome : null,
    detail: redactAuditDetail(entry.detail)
  };
  try {
    await dbRequest(null, "megan_execution_audit", { method: "POST", body: row, prefer: "return=minimal" });
    return { ok: true, recorded: true };
  } catch {
    return { ok: false, recorded: false, reason: "The audit record could not be stored." };
  }
}

/** Read the recent audit trail for one task, newest first. */
export async function readAudit(dbRequest, userId, { executionId = null, limit = 40 } = {}) {
  const filter = executionId && isUuid(executionId)
    ? "&execution_id=eq." + encodeURIComponent(executionId)
    : "";
  try {
    const rows = await dbRequest(null,
      "megan_execution_audit?select=id,event,actor,mode,tool,risk,outcome,detail,created_at" +
      "&user_id=eq." + encodeURIComponent(userId) + filter + "&order=created_at.desc&limit=" + Math.max(1, Math.min(100, limit)));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export { isUuid };
