// Megan desktop execution API.
//
// Replaces the previous allow-listed-only execution layer (execution.js) with a
// capability-aware agent API:
//
//   - universal task routing (no manual tool selection),
//   - multi-step desktop plans with per-step approvals,
//   - live progress + cancel/pause/resume,
//   - task conversations with persistent history,
//   - device heartbeat/capability reporting,
//   - cloud (MCP + Composio) execution preserved.

import {
  DEVICE_ACTIONS,
  DEVICE_ACTION_NAMES,
  PERMISSION_SCOPES,
  RISK_SENSITIVE,
  actionTimeoutMs,
  describeDeviceCapabilities,
  isLongRunningAction,
  resolveActionRisk,
  validateDeviceActionArguments
} from "./catalog.js";
import {
  buildCapabilityBrief,
  chooseModelProfileForTask,
  describeDeviceCapability,
  routeTask,
  selectBestDevice
} from "./router.js";
import {
  decodeScreenshotArtifact,
  screenshotObjectPath,
  SCREENSHOT_ARTIFACT_BUCKET
} from "./artifacts.js";
import {
  MAX_PLAN_STEPS,
  buildVerificationReceipt,
  describeSensitiveStep,
  previewArguments
} from "./tasks.js";
import { createTaskState, applyStepUpdate, planResume } from "../execution/state.js";
import { persistTaskState, recordAudit, readAudit } from "../execution/memory.js";
import { normalizeExecutionMode } from "../execution/classify.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CLOUD_ACTIONS = new Set(["mcp_tool", "composio_tool"]);
const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled"]);
const DEVICE_STALE_MS = 3 * 60 * 1000;

// Re-export the catalogue surface used by other modules and tests.
export const SAFE_ACTIONS = new Set(DEVICE_ACTION_NAMES);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}
function uuid(value) { return UUID_RE.test(String(value || "")); }
function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function canTransitionExecution(from, to) {
  const transitions = {
    awaiting_approval: ["queued", "cancelled", "failed"],
    scheduled: ["queued", "awaiting_approval", "cancelled"],
    queued: ["running", "awaiting_approval", "cancelled", "failed"],
    running: ["completed", "failed", "queued", "awaiting_approval", "cancelled", "paused"],
    paused: ["queued", "running", "cancelled", "failed"],
    completed: [], failed: ["queued", "cancelled"], cancelled: []
  };
  return Boolean(transitions[from]?.includes(to));
}

/**
 * Normalise the incoming task payload.
 *
 * The public surface is intentionally minimal: a user supplies a title and
 * instructions. `target` defaults to automatic routing so no tool, action, account
 * or execution method must be chosen manually. Explicit `action`/`arguments` remain
 * supported for the advanced task form and for API integrations.
 */
export function normalizeExecutionInput(input = {}, now = Date.now()) {
  const title = String(input.title || "").trim().slice(0, 160);
  const instructions = String(input.instructions || "").trim();
  const requestedTarget = ["device", "cloud", "auto"].includes(input.target) ? input.target : "auto";
  const mode = ["supervised", "autonomous", "x"].includes(input.mode) ? input.mode : "autonomous";
  if (!title) throw new Error("Task title must be between 1 and 160 characters.");
  if (!instructions || instructions.length > 12000) throw new Error("Task instructions must be between 1 and 12000 characters.");
  const scheduleAt = input.schedule_at ? new Date(input.schedule_at) : null;
  if (input.schedule_at && (!Number.isFinite(scheduleAt?.getTime()) || scheduleAt.getTime() < now - 60000)) {
    throw new Error("Scheduled time must be a valid future date.");
  }
  const action = String(input.action || "").trim();
  const taskArguments = input.arguments && typeof input.arguments === "object" && !Array.isArray(input.arguments)
    ? input.arguments : {};
  if (JSON.stringify(taskArguments).length > 16000) throw new Error("Action arguments must be 16000 characters or less.");

  if (action && !DEVICE_ACTIONS[action] && !CLOUD_ACTIONS.has(action)) {
    throw new Error("That action is not part of Megan's capability catalogue.");
  }
  if (action && DEVICE_ACTIONS[action]) {
    const validation = validateDeviceActionArguments(action, taskArguments);
    if (!validation.ok) throw new Error(validation.errors.slice(0, 3).join(" "));
  }
  if (action === "mcp_tool" && (!uuid(taskArguments.server_id) || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(String(taskArguments.tool_name || "")))) {
    throw new Error("MCP tasks need a registered server ID and tool name.");
  }
  if (action === "composio_tool" && !/^[A-Z0-9_]{2,128}$/.test(String(taskArguments.tool_slug || ""))) {
    throw new Error("Composio tasks need a valid Composio tool slug.");
  }

  // A caller may supply an explicit plan (the chat engine does this after it has already
  // classified intent and chosen tools). Each step is validated against the same
  // catalogue as a single action, so a supplied plan can never carry an unknown action.
  const suppliedPlan = Array.isArray(input.plan) ? input.plan : [];
  const plan = [];
  for (const [index, step] of suppliedPlan.entries()) {
    if (!step || typeof step !== "object") throw new Error("Every plan step must be an object.");
    if (plan.length >= MAX_PLAN_STEPS) throw new Error("A task can have at most " + MAX_PLAN_STEPS + " steps.");
    const stepAction = String(step.action || "").trim();
    if (!DEVICE_ACTIONS[stepAction]) throw new Error("Plan step " + (index + 1) + " uses an action Megan does not support.");
    const stepArguments = step.arguments && typeof step.arguments === "object" && !Array.isArray(step.arguments)
      ? step.arguments : {};
    const validation = validateDeviceActionArguments(stepAction, stepArguments);
    if (!validation.ok) throw new Error("Plan step " + (index + 1) + ": " + validation.errors.slice(0, 2).join(" "));
    plan.push({
      action: stepAction,
      arguments: stepArguments,
      label: String(step.label || stepAction).slice(0, 160),
      risk: resolveActionRisk(stepAction, stepArguments)
    });
  }

  const risk = action && DEVICE_ACTIONS[action] ? resolveActionRisk(action, taskArguments)
    : plan.length ? (plan.some((step) => step.risk === RISK_SENSITIVE) ? RISK_SENSITIVE : "routine")
    : RISK_SENSITIVE;
  const explicitTarget = requestedTarget !== "auto";
  const target = explicitTarget
    ? requestedTarget
    : action && CLOUD_ACTIONS.has(action) ? "cloud" : action && DEVICE_ACTIONS[action] && risk === "routine" ? "device" : "device";

  // Approval policy: routine device actions may run automatically in autonomous
  // mode; sensitive actions always require one approval regardless of mode.
  //
  // A supplied plan carries its own risk per step, so `!action` must not be treated as
  // "unknown, ask anyway" when the caller already described the work precisely.
  const approvalRequired = mode === "supervised" || mode === "x" ||
    (target === "device" && (risk === RISK_SENSITIVE || (!action && !plan.length))) ||
    (target === "cloud" && input.approval_required !== false && !action);

  const status = scheduleAt
    ? "scheduled"
    : approvalRequired ? "awaiting_approval" : "queued";

  return {
    title, instructions, target, mode, action: action || null,
    arguments: taskArguments,
    schedule_at: scheduleAt ? scheduleAt.toISOString() : null,
    approval_required: approvalRequired,
    status,
    plan,
    progress: {},
    current_step: 0,
    model_profile: chooseModelProfileForTask(instructions, { isDesktopTask: target === "device" }),
    routed_by: explicitTarget ? "explicit" : "automatic"
  };
}

/** Backwards-compatible alias used by earlier tests and callers. */
export const validateExecutionInput = normalizeExecutionInput;

// === Supabase service-role helpers ===========================================
async function serviceRequest(env, path, options = {}) {
  if (!env.SUPABASE_URL || !env.MEGAN_SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Megan's execution service is not configured. Add the Supabase service-role secret.");
  }
  const headers = {
    apikey: env.MEGAN_SUPABASE_SERVICE_ROLE_KEY,
    authorization: "Bearer " + env.MEGAN_SUPABASE_SERVICE_ROLE_KEY,
    accept: "application/json"
  };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.prefer) headers.prefer = options.prefer;
  const response = await fetch(env.SUPABASE_URL + "/rest/v1/" + path, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "error"
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error("Execution storage rejected the operation (" + response.status + ").");
  }
  return raw ? JSON.parse(raw) : null;
}

async function storeExecutionScreenshot(env, { jobId, userId, deviceId, artifact, evidence }) {
  const decoded = decodeScreenshotArtifact(artifact, evidence);
  const serviceKey = String(env.MEGAN_SUPABASE_SERVICE_ROLE_KEY || "");
  if (!serviceKey) throw new Error("Screenshot storage is not configured.");

  // Reuse a task's existing artifact UUID/path on retry. This avoids abandoned
  // objects and ensures account deletion always has one authoritative object path.
  const previousRows = await serviceRequest(env,
    "megan_execution_artifacts?select=id,object_path&job_id=eq." + jobId +
    "&user_id=eq." + encodeURIComponent(userId) + "&artifact_type=eq.screenshot&limit=1");
  const existing = Array.isArray(previousRows) ? previousRows[0] : null;
  const artifactId = existing ? String(existing.id || "") : crypto.randomUUID();
  const objectPath = screenshotObjectPath(userId, jobId, artifactId);
  if (existing && existing.object_path !== objectPath) {
    throw new Error("The existing screenshot object path failed its ownership check.");
  }

  const url = env.SUPABASE_URL.replace(/\/+$/, "") +
    "/storage/v1/object/" + SCREENSHOT_ARTIFACT_BUCKET + "/" +
    objectPath.split("/").map(encodeURIComponent).join("/");
  const uploaded = await fetch(url, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: "Bearer " + serviceKey,
      "content-type": decoded.mimeType,
      "cache-control": "0",
      "x-upsert": "true"
    },
    body: decoded.bytes,
    redirect: "error"
  });
  if (!uploaded.ok) throw new Error("Private screenshot storage rejected the upload.");

  const now = new Date().toISOString();
  try {
    const rows = await serviceRequest(env,
      "megan_execution_artifacts?on_conflict=job_id,artifact_type",
      {
        method: "POST",
        body: {
          id: artifactId,
          job_id: jobId,
          user_id: userId,
          device_id: deviceId,
          artifact_type: "screenshot",
          mime_type: decoded.mimeType,
          byte_size: decoded.byteSize,
          width: decoded.width,
          height: decoded.height,
          object_path: objectPath,
          updated_at: now
        },
        prefer: "resolution=merge-duplicates,return=representation"
      });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row || !row.id) throw new Error("Screenshot metadata could not be saved.");
    return {
      stored: true,
      id: row.id,
      artifact_type: "screenshot",
      mime_type: decoded.mimeType,
      byte_size: decoded.byteSize,
      width: decoded.width,
      height: decoded.height,
      created_at: row.created_at || now
    };
  } catch (error) {
    // For a first upload, remove its newly-created object if metadata persistence fails.
    // On retry, retain the existing object: its database path remains authoritative.
    if (!existing) {
      await fetch(url, {
        method: "DELETE",
        headers: { apikey: serviceKey, authorization: "Bearer " + serviceKey },
        redirect: "error"
      }).catch(() => {});
    }
    throw error;
  }
}

async function serviceRpc(env, name, body) {
  return serviceRequest(env, "rpc/" + name, { method: "POST", body });
}

async function authenticateDevice(request, env) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || token.length < 32) return null;
  const tokenHash = await digest(token);
  const rows = await serviceRequest(env,
    "megan_execution_devices?select=id,user_id,status,permission_scopes,agent_version,name&token_hash=eq." +
    encodeURIComponent(tokenHash) + "&status=eq.active&limit=1");
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

async function loadUserDevices(env, userId) {
  const rows = await serviceRequest(env,
    "megan_execution_devices?select=id,name,platform,status,last_seen_at,permission_scopes,agent_version,os_version" +
    "&user_id=eq." + encodeURIComponent(userId) + "&status=eq.active&order=last_seen_at.desc.nullslast&limit=20");
  return Array.isArray(rows) ? rows : [];
}

/** Is the user's best device reachable right now? */
export function deviceIsOnline(device) {
  if (!device) return false;
  if (device.status !== "active") return false;
  const seen = device.last_seen_at ? Date.parse(device.last_seen_at) : NaN;
  return Number.isFinite(seen) && Date.now() - seen < DEVICE_STALE_MS;
}

// === Task conversations ======================================================
async function ensureTaskConversation(env, userId, a0, job) {
  if (job.task_conversation_id) {
    const rows = await serviceRequest(env,
      "megan_task_conversations?select=id&id=eq." + job.task_conversation_id + "&limit=1");
    if (Array.isArray(rows) && rows[0]) return job.task_conversation_id;
  }
  // Reuse an existing conversation when the request came from a chat thread.
  const created = await serviceRequest(env, "megan_task_conversations?select=id", {
    method: "POST",
    body: {
      user_id: userId,
      execution_id: job.id || null,
      conversation_id: a0.conversation_id || null,
      title: String(job.title || "Desktop task").slice(0, 200),
      status: "active"
    },
    prefer: "return=representation"
  });
  const id = Array.isArray(created) ? created[0]?.id : null;
  if (id && job.id) {
    await serviceRequest(env, "megan_execution_jobs?id=eq." + job.id, {
      method: "PATCH", body: { task_conversation_id: id }, prefer: "return=minimal"
    }).catch(() => {});
  }
  return id;
}

async function recordTaskMessage(env, { userId, a0, jobId, taskConversationId, role, content }) {
  if (!a0.conversation_id) return null;
  try {
    const rows = await serviceRequest(env, "megan_messages?select=id", {
      method: "POST",
      body: {
        conversation_id: a0.conversation_id,
        user_id: a0.user?.id || userId,
        role,
        content: String(content || "").slice(0, 12000)
      },
      prefer: "return=representation"
    });
    return Array.isArray(rows) ? rows[0]?.id : null;
  } catch { return null; }
}

async function createTaskConversationThread(env, dbRequest, auth, job) {
  try {
    const rows = await dbRequest(env, auth, "megan_conversations?select=id", {
      method: "POST",
      body: { user_id: auth.user.id, title: "Desktop · " + String(job.title || "Task").slice(0, 120) },
      prefer: "return=representation"
    });
    const conversationId = Array.isArray(rows) ? rows[0]?.id : null;
    if (!conversationId) return null;
    await serviceRequest(env, "megan_task_conversations?select=id", {
      method: "POST",
      body: {
        user_id: auth.user.id,
        execution_id: job.id,
        conversation_id: conversationId,
        title: String(job.title || "Desktop task").slice(0, 200),
        status: "active"
      },
      prefer: "return=minimal"
    }).catch(() => {});
    await serviceRequest(env, "megan_execution_jobs?id=eq." + job.id, {
      method: "PATCH", body: { task_conversation_id: null }, prefer: "return=minimal"
    }).catch(() => {});
    return conversationId;
  } catch { return null; }
}

// === Plan construction =======================================================
/**
 * Build the executable plan for a job. Explicit single-action jobs become a
 * one-step plan; natural-language jobs are routed through the desktop planner which
 * runs in the Worker (deterministic derivation first, model fallback second).
 */
async function buildJobPlan(env, auth, job, deps) {
  if (job.action && DEVICE_ACTIONS[job.action]) {
    return {
      plan: [{
        action: job.action,
        arguments: job.arguments || {},
        label: DEVICE_ACTIONS[job.action].label,
        risk: resolveActionRisk(job.action, job.arguments || {})
      }],
      summary: job.instructions, source: "explicit"
    };
  }
  if (job.action && CLOUD_ACTIONS.has(job.action)) return { plan: [], cloud: true, summary: job.instructions };
  if (Array.isArray(job.plan) && job.plan.length) return { plan: job.plan, summary: job.instructions, source: "stored" };

  const devices = await loadUserDevices(env, auth.user.id);
  const device = selectBestDevice(devices);
  const produced = await deps.planDesktopTask({
    instructions: job.instructions,
    title: job.title,
    device: device ? devices.find((item) => item.id === device.id) : null,
    modelProfile: job.model_profile || "reasoning"
  }).catch(() => null);
  if (!produced || !Array.isArray(produced.steps) || !produced.steps.length) {
    throw new Error("Megan could not build a safe desktop plan for this request. Add the missing detail and retry.");
  }
  return { plan: produced.steps.slice(0, MAX_PLAN_STEPS), summary: produced.summary || job.instructions, source: produced.source || "model" };
}

async function persistPlan(env, jobId, plan, summary) {
  await serviceRequest(env, "megan_execution_jobs?id=eq." + jobId, {
    method: "PATCH",
    body: { plan, progress: { summary: String(summary || "").slice(0, 1000) }, updated_at: new Date().toISOString() },
    prefer: "return=minimal"
  });
}

function summarizePlan(plan) {
  return plan.map((item, index) => (index + 1) + ". " + (item.label || item.action)).join("\n");
}

/** The first sensitive step of a plan, if any. */
export function firstSensitiveStep(plan = []) {
  return (Array.isArray(plan) ? plan : []).find((item) => resolveActionRisk(item.action, item.arguments || {}) === RISK_SENSITIVE) || null;
}

// === Device-facing API =======================================================
async function deviceAgentApi(request, url, env) {
  const device = await authenticateDevice(request, env);
  if (!device) return json({ error: "Megan device authentication failed." }, 401);
  const path = url.pathname;

  if (path === "/api/agent/heartbeat" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const scopes = Array.isArray(body.permission_scopes)
      ? body.permission_scopes.filter((scope) => PERMISSION_SCOPES.includes(scope))
      : null;
    const capabilities = body.capabilities && typeof body.capabilities === "object" ? body.capabilities : null;
    await serviceRpc(env, "megan_device_heartbeat", {
      p_device_id: device.id,
      p_agent_version: body.agent_version ? String(body.agent_version).slice(0, 40) : null,
      p_permission_scopes: scopes ? JSON.stringify(scopes) : null,
      p_capabilities: capabilities ? JSON.stringify(capabilities) : null
    });
    return json({
      ok: true,
      device_id: device.id,
      server_time: new Date().toISOString(),
      poll_interval_seconds: 5,
      catalogue_version: DEVICE_ACTION_NAMES.length
    });
  }

  if (path === "/api/agent/jobs" && request.method === "GET") {
    const rows = await serviceRpc(env, "megan_claim_device_executions", {
      p_device_id: device.id, p_limit: 3
    });
    const jobs = Array.isArray(rows) ? rows : [];
    // Attach the plan so the agent never has to infer the steps.
    const enriched = jobs.map((job) => ({
      id: job.id,
      action: job.action || (Array.isArray(job.plan) && job.plan.length === 1 ? job.plan[0].action : "run_plan"),
      arguments: job.action ? (job.arguments || {}) : { steps: Array.isArray(job.plan) ? job.plan : [] },
      plan: Array.isArray(job.plan) ? job.plan : [],
      timeout_ms: job.action ? actionTimeoutMs(job.action) : 900000,
      long_running: job.action ? isLongRunningAction(job.action) : true,
      current_step: Number(job.current_step) || 0
    }));
    return json({ data: enriched });
  }

  const progressMatch = path.match(/^\/api\/agent\/jobs\/([0-9a-f-]+)\/progress$/i);
  if (progressMatch && request.method === "POST") {
    const id = progressMatch[1];
    if (!uuid(id)) return json({ error: "Invalid task ID." }, 400);
    const body = await request.json().catch(() => ({}));
    try {
      const result = await serviceRpc(env, "megan_report_execution_step", {
        p_device_id: device.id,
        p_job_id: id,
        p_step_index: Number(body.step_index) || 0,
        p_status: String(body.status || "running"),
        p_action: String(body.action || "unknown").slice(0, 80),
        p_result: body.result ? String(body.result).slice(0, 20000) : null,
        p_error: body.error ? String(body.error).slice(0, 2000) : null,
        p_evidence: body.evidence && typeof body.evidence === "object" ? body.evidence : {}
      });
      return json({ ok: true, step: result });
    } catch (error) {
      return json({ error: String(error?.message || "Progress could not be recorded.") }, 409);
    }
  }

  const resultMatch = path.match(/^\/api\/agent\/jobs\/([0-9a-f-]+)\/result$/i);
  if (resultMatch && request.method === "POST") {
    const id = resultMatch[1];
    if (!uuid(id)) return json({ error: "Invalid task ID." }, 400);
    const body = await request.json().catch(() => ({}));
    // The agent may report the final state of a job it was dispatched, even when a
    // mid-plan approval interrupted it.
    const rows = await serviceRequest(env,
      "megan_execution_jobs?select=id,user_id,plan,title,device_id&id=eq." + id + "&device_id=eq." + device.id +
      "&status=in.(running,paused)&limit=1").catch(() => null);
    const existing = Array.isArray(rows)
      ? rows.find((row) => String(row.device_id || "") === device.id)
      : null;
    // Defence in depth: never trust the query filter alone for device ownership.
    if (!existing) return json({ error: "Running task not found for this device." }, 404);

    const requestedStatus = String(body.status || "").toLowerCase();
    const status = ["completed", "failed", "cancelled", "awaiting_approval", "paused"].includes(requestedStatus)
      ? requestedStatus
      : requestedStatus === "completed" ? "completed" : "failed";
    const result = String(body.result || "").slice(0, 30000);
    const plan = Array.isArray(existing.plan) ? existing.plan : [];
    // Interpret the agent's evidence against the plan so Megan reports what was
    // observed, never what it hoped happened. A launched player is not playback.
    const merged = body.evidence && typeof body.evidence === "object" ? body.evidence : {};
    const stepResults = plan.map((item, index) => ({
      action: item.action,
      label: item.label,
      status: String(merged?.steps?.[index]?.status || (index < (Number(body.step_index) || plan.length) ? "completed" : "pending")),
      arguments: item.arguments || {}
    }));
    let persistedArtifacts = [];
    let screenshotStorageFailed = false;
    const screenshotSteps = stepResults.filter((item) => item.action === "screenshot");
    const screenshotStepCompleted = status === "completed" &&
      screenshotSteps.length === 1 && screenshotSteps[0].status === "completed";
    if (status === "completed" && screenshotSteps.length > 1) screenshotStorageFailed = true;
    if (screenshotStepCompleted && Array.isArray(body.artifacts)) {
      const screenshot = body.artifacts.find((item) => item && item.type === "image");
      if (screenshot) {
        try {
          const stored = await storeExecutionScreenshot(env, {
            jobId: id,
            userId: existing.user_id,
            deviceId: device.id,
            artifact: screenshot,
            evidence: merged
          });
          if (stored) persistedArtifacts = [stored];
        } catch {
          screenshotStorageFailed = true;
        }
      }
    }
    const verification = buildVerificationReceipt({
      stepResults, evidence: merged, artifacts: persistedArtifacts
    });
    // The agent already reports one line per executed step. Keep that verified
    // evidence verbatim and append the outcome check.
    const report = status === "completed"
      ? [result, body.verification ? "Verification: " + String(body.verification).slice(0, 600) : "",
         screenshotStorageFailed ? "Screenshot capture could not be saved to private task storage." : "",
         verification.summary].filter(Boolean).join("\n").slice(0, 30000)
      : result;

    await serviceRequest(env, "megan_execution_jobs?id=eq." + id + "&status=in.(running,paused)", {
      method: "PATCH",
      body: {
        status,
        result: status === "completed" ? report : null,
        error: status === "failed" ? String(body.error || "Device action failed.").slice(0, 2000) : null,
        completed_at: TERMINAL_STATUSES.has(status) ? new Date().toISOString() : null,
        cancelled_at: status === "cancelled" ? new Date().toISOString() : null,
        progress: {
          step_index: Number(body.step_index) || 0, status,
          receipt: {
            verified: verification.verified,
            verifiable: verification.verifiable,
            unverified: verification.unverified,
            receipts: verification.receipts,
            summary: verification.summary
          },
          updated_at: new Date().toISOString()
        },
        updated_at: new Date().toISOString()
      },
      prefer: "return=minimal"
    });
    if (status === "completed" || status === "failed") {
      await serviceRequest(env, "megan_task_conversations?execution_id=eq." + id, {
        method: "PATCH", body: { status: status === "completed" ? "completed" : "failed", last_activity_at: new Date().toISOString() },
        prefer: "return=minimal"
      }).catch(() => {});
    }
    // Persist the final task state, including the verification receipt, so the task can
    // be resumed and so the outcome is not lost when the isolate ends.
    const finalState = createTaskState({
      id,
      userId: existing.user_id,
      title: existing.title || "Desktop task",
      instruction: existing.instructions || "",
      surface: "device",
      mode: normalizeExecutionMode(existing.mode, "autonomous"),
      status: status === "completed" ? "completed" : status === "failed" ? "failed" : status === "cancelled" ? "cancelled" : "awaiting_approval",
      steps: stepResults.map((item) => ({
        action: item.action,
        label: item.label,
        status: item.status === "completed" ? "completed" : item.status === "failed" ? "failed" : "pending",
        result: null,
        verified: verification.verified
      })),
      verification: { verified: verification.verified, verifiable: verification.verifiable, unverified: verification.unverified, summary: verification.summary },
      error: status === "failed" ? String(body.error || "Device action failed.").slice(0, 2000) : null
    });
    await persistTaskState(
      (_env, statePath, options) => serviceRequest(env, statePath, options),
      existing.user_id,
      finalState
    );
    const auditResult = await recordAudit(
      (_env, auditPath, options) => serviceRequest(env, auditPath, options),
      existing.user_id,
      {
        executionId: id,
        event: status === "completed" ? "task_completed" : status === "failed" ? "task_failed" : "task_" + status,
        actor: "device",
        mode: normalizeExecutionMode(existing.mode, "autonomous"),
        tool: "plan",
        // Risk describes the action taken, not whether its outcome could be confirmed.
        // The previous version relabelled every unverified task as sensitive, which made
        // a read-only listing look like a risky operation in the audit trail.
        risk: plan.some((item) => resolveActionRisk(item.action, item.arguments || {}) === RISK_SENSITIVE)
          ? "sensitive" : "routine",
        outcome: status !== "completed" ? (status === "failed" ? "failed" : "cancelled")
          : verification.verified ? "verified"
          : verification.verifiable ? "unverified"
          : "succeeded",
        detail: verification.verified || !verification.verifiable
          ? verification.summary
          : (verification.unverified.join("; ") || String(body.error || "").slice(0, 500))
      }
    );
    return json({ ok: true, id, status, verified: verification.verified, audit_recorded: auditResult.recorded });
  }

  return json({ error: "Device agent route not found." }, 404);
}

// === User-facing API =========================================================
export async function handleDesktopApi(request, url, env, auth, deps) {
  const { ApiError } = deps;
  const path = url.pathname;
  if (path.startsWith("/api/agent/")) return deviceAgentApi(request, url, env);

  if (!auth?.user?.id) throw new ApiError(401, "Sign in to Megan first.");
  const userId = encodeURIComponent(auth.user.id);

  // --- Capability discovery ------------------------------------------------
  if (path === "/api/desktop/capabilities" && request.method === "GET") {
    const devices = await loadUserDevices(env, auth.user.id).catch(() => []);
    return json({
      devices: devices.map((device) => ({
        ...describeDeviceCapability(device),
        scopes: undefined,
        permission_scopes: Array.isArray(device.permission_scopes) ? device.permission_scopes : [...PERMISSION_SCOPES],
        online: deviceIsOnline(device),
        agent_version: device.agent_version || null,
        os_version: device.os_version || null
      })),
      actions: describeDeviceCapabilities(),
      permissions: [...PERMISSION_SCOPES]
    });
  }

  // --- Universal routing ---------------------------------------------------
  if (path === "/api/desktop/route" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const text = String(body.instructions || body.text || "").trim();
    if (!text) throw new ApiError(400, "Describe the task Megan should route.");
    const devices = await loadUserDevices(env, auth.user.id).catch(() => []);
    const apps = await deps.listConnectedApps?.().catch(() => []) || [];
    const decision = routeTask(text, { devices, connectedApps: apps, hasImage: Boolean(body.has_image) });
    return json({
      decision,
      capabilityBrief: buildCapabilityBrief({ devices, connectedApps: apps, cloudQueueAvailable: true })
    });
  }

  // --- Task conversations --------------------------------------------------
  if (path === "/api/desktop/conversations" && request.method === "GET") {
    const rows = await deps.dbRequest(env, auth,
      "megan_task_conversations?select=id,title,status,execution_id,conversation_id,last_activity_at,created_at" +
      "&user_id=eq." + userId + "&order=last_activity_at.desc&limit=60");
    return json({ data: rows || [] });
  }

  const conversationMatch = path.match(/^\/api\/desktop\/conversations\/([0-9a-f-]+)$/i);
  if (conversationMatch && request.method === "GET") {
    const id = conversationMatch[1];
    if (!uuid(id)) throw new ApiError(400, "Invalid conversation ID.");
    const rows = await deps.dbRequest(env, auth,
      "megan_task_conversations?select=*&id=eq." + id + "&user_id=eq." + userId + "&limit=1");
    const conversation = Array.isArray(rows) ? rows[0] : null;
    if (!conversation) throw new ApiError(404, "Task conversation not found.");
    const [messages, job, steps, approvals] = await Promise.all([
      conversation.conversation_id
        ? deps.dbRequest(env, auth, "megan_messages?select=id,role,content,created_at&conversation_id=eq." +
            encodeURIComponent(conversation.conversation_id) + "&order=created_at.asc&limit=200")
        : Promise.resolve([]),
      conversation.execution_id
        ? deps.dbRequest(env, auth, "megan_execution_jobs?select=*&id=eq." + conversation.execution_id +
            "&user_id=eq." + userId + "&limit=1")
        : Promise.resolve([]),
      conversation.execution_id
        ? deps.dbRequest(env, auth, "megan_execution_steps?select=*&job_id=eq." + conversation.execution_id +
            "&order=step_index.asc&limit=200")
        : Promise.resolve([]),
      conversation.execution_id
        ? deps.dbRequest(env, auth, "megan_execution_approvals?select=*&job_id=eq." + conversation.execution_id +
            "&order=requested_at.desc&limit=50")
        : Promise.resolve([])
    ]);
    return json({
      conversation,
      job: Array.isArray(job) ? job[0] || null : null,
      steps: steps || [],
      approvals: approvals || [],
      messages: messages || []
    });
  }

  // --- Tasks ---------------------------------------------------------------
  if (path === "/api/executions" && request.method === "GET") {
    const rows = await deps.dbRequest(env, auth,
      "megan_execution_jobs?select=id,title,instructions,target,mode,action,arguments,status,approval_required," +
      "schedule_at,created_at,started_at,completed_at,result,error,device_id,plan,current_step,progress,model_profile,routed_by" +
      "&user_id=eq." + userId + "&order=created_at.desc&limit=100");
    return json({ data: rows || [] });
  }

  if (path === "/api/executions" && request.method === "POST") {
    let input;
    try { input = normalizeExecutionInput(await request.json()); }
    catch (error) { throw new ApiError(400, error.message); }

    const devices = await loadUserDevices(env, auth.user.id).catch(() => []);
    const device = selectBestDevice(devices);

    // A desktop task without an explicit action or plan is planned immediately so the
    // user sees the exact steps and the approval (if any) in the same turn.
    const storedPlan = Array.isArray(input.plan) && input.plan.length > 0;
    if (storedPlan) {
      // The caller already decided every step. Derive the single-step shortcut and the
      // approval decision from that plan instead of asking a model to re-plan the work.
      const sensitive = firstSensitiveStep(input.plan);
      input.approval_required = input.mode === "supervised" || input.mode === "x" || Boolean(sensitive);
      input.status = input.schedule_at ? "scheduled" : input.approval_required ? "awaiting_approval" : "queued";
      input.action = input.plan.length === 1 ? input.plan[0].action : "run_plan";
      input.arguments = input.plan.length === 1 ? input.plan[0].arguments : { steps: input.plan };
      if (device) input.device_id = device.id;
      input.progress = { summary: input.plan.map((step, index) => (index + 1) + ". " + step.label).join("\n"), planned: input.plan.length };
    } else if (input.target === "device" && !input.action) {
      const produced = await deps.planDesktopTask({
        instructions: input.instructions,
        title: input.title,
        device: device ? devices.find((item) => item.id === device.id) : null,
        modelProfile: input.model_profile
      });
      if (!produced || !Array.isArray(produced.steps) || !produced.steps.length) {
        throw new ApiError(422, produced?.needsInput
          ? produced.needsInput
          : "Megan could not build a safe plan for this request.");
      }
      input.plan = produced.steps.slice(0, MAX_PLAN_STEPS).map((item) => ({
        action: item.action,
        arguments: item.arguments,
        label: item.label,
        risk: resolveActionRisk(item.action, item.arguments)
      }));
      const sensitive = firstSensitiveStep(input.plan);
      input.approval_required = input.mode === "supervised" || input.mode === "x" || Boolean(sensitive);
      input.status = input.schedule_at ? "scheduled" : input.approval_required ? "awaiting_approval" : "queued";
      input.action = input.plan.length === 1 ? input.plan[0].action : "run_plan";
      input.arguments = input.plan.length === 1 ? input.plan[0].arguments : { steps: input.plan };
      if (device) input.device_id = device.id;
      input.progress = { summary: produced.summary || "", planned: input.plan.length };
    } else if (input.target === "device" && device) {
      input.device_id = device.id;
    }

    const rows = await deps.dbRequest(env, auth,
      "megan_execution_jobs?select=id,title,target,mode,status,approval_required,schedule_at,created_at,plan,current_step,progress,device_id",
      { method: "POST", body: { user_id: auth.user.id, ...input }, prefer: "return=representation" });
    const job = Array.isArray(rows) ? rows[0] : rows;

    // Every desktop task gets its own conversation so it can be revisited.
    if (job?.id) {
      try { await createTaskConversationThread(env, deps.dbRequest, auth, job); }
      catch { /* Conversation creation must not block task creation. */ }
      await recordTaskMessage(env, {
        userId: auth.user.id, a0: { conversation_id: job && job.conversation_id }, jobId: job.id,
        role: "user", content: input.instructions
      }).catch(() => {});

      // Durable task state is what makes an interrupted task resumable. Writing it is
      // best-effort: a task is still valid without it, but the response says so.
      const initialState = createTaskState({
        id: job.id,
        userId: auth.user.id,
        conversationId: job.conversation_id || null,
        title: input.title,
        instruction: input.instructions,
        surface: input.target === "device" ? "device" : "cloud",
        mode: normalizeExecutionMode(input.mode, "autonomous"),
        status: job.status === "queued" ? "created" : "awaiting_approval",
        steps: Array.isArray(input.plan) ? input.plan : (input.action ? [{ action: input.action, label: input.action, arguments: input.arguments }] : [])
      });
      const persistedState = await persistTaskState((_env, path, options) => deps.dbRequest(env, auth, path, options), auth.user.id, initialState);
      const audit = await recordAudit(
        (_env, path, options) => deps.serviceRequest
          ? deps.serviceRequest(env, path, options)
          : deps.serviceDbRequest(env, path, options),
        auth.user.id,
        {
          executionId: job.id,
          event: job.status === "awaiting_approval" ? "approval_requested" : "task_dispatched",
          actor: "user",
          mode: normalizeExecutionMode(input.mode, "autonomous"),
          tool: input.action || "plan",
          risk: input.approval_required ? "sensitive" : "routine",
          outcome: job.status === "awaiting_approval" ? "requested" : "dispatched",
          detail: input.title + " — " + (Array.isArray(input.plan) ? input.plan.length : 1) + " step(s) on " + (input.target === "device" ? "Windows PC" : "cloud")
        }
      );
      return json({
        task: job,
        state_persisted: Boolean(persistedState),
        audit_recorded: audit.recorded,
        resumable: Boolean(persistedState)
      }, 201);
    }
    return json({ task: job }, 201);
  }

  // --- Audit trail ---------------------------------------------------------
  const auditMatch = path.match(/^\/api\/executions\/([0-9a-f-]+)\/audit$/i);
  if (auditMatch && request.method === "GET") {
    const id = auditMatch[1];
    if (!uuid(id)) throw new ApiError(400, "Invalid task ID.");
    const rows = await deps.dbRequest(env, auth,
      "megan_execution_jobs?select=id&id=eq." + id + "&user_id=eq." + userId + "&limit=1");
    if (!Array.isArray(rows) || !rows[0]) throw new ApiError(404, "Task not found.");
    const entries = await readAudit(
      (_env, auditPath, options) => deps.serviceRequest
        ? deps.serviceRequest(env, auditPath, options)
        : deps.serviceDbRequest(env, auditPath, options),
      auth.user.id,
      { executionId: id }
    );
    return json({ data: entries });
  }

  const artifactDownloadMatch = path.match(/^\/api\/executions\/([0-9a-f-]+)\/artifacts\/([0-9a-f-]+)$/i);
  if (artifactDownloadMatch && request.method === "GET") {
    const [, jobId, artifactId] = artifactDownloadMatch;
    if (!uuid(jobId) || !uuid(artifactId)) throw new ApiError(400, "Invalid screenshot identifier.");
    const jobs = await deps.dbRequest(env, auth,
      "megan_execution_jobs?select=id&id=eq." + jobId + "&user_id=eq." + userId + "&limit=1");
    if (!Array.isArray(jobs) || !jobs[0]) throw new ApiError(404, "Screenshot not found.");

    const rows = await deps.dbRequest(env, auth,
      "megan_execution_artifacts?select=id,job_id,user_id,artifact_type,mime_type,object_path,byte_size,width,height" +
      "&id=eq." + artifactId + "&job_id=eq." + jobId + "&user_id=eq." + userId + "&artifact_type=eq.screenshot&limit=1");
    const artifact = Array.isArray(rows) ? rows[0] : null;
    if (!artifact || artifact.mime_type !== "image/jpeg") throw new ApiError(404, "Screenshot not found.");

    const expectedPath = screenshotObjectPath(auth.user.id, jobId, artifact.id);
    if (artifact.object_path !== expectedPath) throw new ApiError(404, "Screenshot not found.");
    const serviceKey = String(env.MEGAN_SUPABASE_SERVICE_ROLE_KEY || "");
    if (!serviceKey || !env.SUPABASE_URL) throw new ApiError(503, "Private screenshot storage is not configured.");
    const storageUrl = env.SUPABASE_URL.replace(/\/+$/, "") +
      "/storage/v1/object/" + SCREENSHOT_ARTIFACT_BUCKET + "/" +
      expectedPath.split("/").map(encodeURIComponent).join("/");
    let stored;
    try {
      stored = await fetch(storageUrl, {
        method: "GET",
        headers: { apikey: serviceKey, authorization: "Bearer " + serviceKey },
        redirect: "error"
      });
    } catch {
      throw new ApiError(502, "Megan could not retrieve the private screenshot.");
    }
    if (!stored.ok || !stored.body) {
      throw new ApiError(stored.status === 404 ? 404 : 502, "Screenshot image is unavailable.");
    }
    return new Response(stored.body, {
      status: 200,
      headers: {
        "content-type": "image/jpeg",
        "content-length": String(artifact.byte_size),
        "content-disposition": 'inline; filename="megan-screenshot.jpg"',
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff"
      }
    });
  }

  const taskMatch = path.match(/^\/api\/executions\/([0-9a-f-]+)$/i);
  if (taskMatch && request.method === "GET") {
    const id = taskMatch[1];
    if (!uuid(id)) throw new ApiError(400, "Invalid task ID.");
    const rows = await deps.dbRequest(env, auth,
      "megan_execution_jobs?select=*&id=eq." + id + "&user_id=eq." + userId + "&limit=1");
    const task = Array.isArray(rows) ? rows[0] : null;
    if (!task) throw new ApiError(404, "Task not found.");
    const [steps, approvals, artifacts] = await Promise.all([
      deps.dbRequest(env, auth, "megan_execution_steps?select=*&job_id=eq." + id + "&order=step_index.asc&limit=200").catch(() => []),
      deps.dbRequest(env, auth, "megan_execution_approvals?select=*&job_id=eq." + id + "&order=requested_at.desc&limit=50").catch(() => []),
      deps.dbRequest(env, auth,
        "megan_execution_artifacts?select=id,job_id,artifact_type,mime_type,byte_size,width,height,created_at" +
        "&job_id=eq." + id + "&user_id=eq." + userId + "&order=created_at.desc&limit=10").catch(() => [])
    ]);
    return json({ task, steps: steps || [], approvals: approvals || [], artifacts: artifacts || [] });
  }

  const actionMatch = path.match(/^\/api\/executions\/([0-9a-f-]+)\/(approve|cancel|retry|pause|resume)$/i);
  if (actionMatch && request.method === "POST") {
    const [, id, verb] = actionMatch;
    if (!uuid(id)) throw new ApiError(400, "Invalid task ID.");
    const rows = await deps.dbRequest(env, auth,
      "megan_execution_jobs?select=*&id=eq." + id + "&user_id=eq." + userId + "&limit=1");
    const current = Array.isArray(rows) ? rows[0] : null;
    if (!current) throw new ApiError(404, "Task not found.");

    const plan = Array.isArray(current.plan) ? current.plan : [];
    let next;
    let body = { updated_at: new Date().toISOString() };

    if (verb === "approve") {
      if (current.status !== "awaiting_approval") throw new ApiError(409, "This task is not waiting for approval.");
      const remaining = plan.filter((item) => resolveActionRisk(item.action, item.arguments || {}) === RISK_SENSITIVE);
      next = "queued";
      body = { ...body, status: next, approval_required: false, approved_steps: remaining.map((item) => item.action), error: null };
      // Close any open approval rows for this task.
      await serviceRequest(env, "megan_execution_approvals?job_id=eq." + id + "&status=eq.pending", {
        method: "PATCH", body: { status: "approved", decided_at: new Date().toISOString() }, prefer: "return=minimal"
      }).catch(() => {});
    } else if (verb === "cancel") {
      if (!canTransitionExecution(current.status, "cancelled")) throw new ApiError(409, "This task cannot be cancelled in its current state.");
      next = "cancelled";
      body = { ...body, status: next, cancelled_at: new Date().toISOString(), completed_at: new Date().toISOString() };
      await serviceRequest(env, "megan_execution_approvals?job_id=eq." + id + "&status=eq.pending", {
        method: "PATCH", body: { status: "rejected", decided_at: new Date().toISOString() }, prefer: "return=minimal"
      }).catch(() => {});
      await serviceRequest(env, "megan_task_conversations?execution_id=eq." + id, {
        method: "PATCH", body: { status: "cancelled", last_activity_at: new Date().toISOString() }, prefer: "return=minimal"
      }).catch(() => {});
    } else if (verb === "retry") {
      if (!["failed", "cancelled"].includes(current.status)) throw new ApiError(409, "Only failed or cancelled tasks can be retried.");
      next = current.approval_required ? "awaiting_approval" : "queued";
      body = { ...body, status: next, error: null, result: null, started_at: null, completed_at: null, attempts: 0, current_step: 0 };
    } else if (verb === "pause") {
      if (current.status !== "running") throw new ApiError(409, "Only a running task can be paused.");
      next = "paused";
      body = { ...body, status: next, progress: { ...(current.progress || {}), paused: true } };
    } else if (verb === "resume") {
      if (!["paused", "awaiting_approval"].includes(current.status)) throw new ApiError(409, "This task is not paused.");
      next = "queued";
      body = { ...body, status: next, progress: { ...(current.progress || {}), paused: false } };
    } else {
      throw new ApiError(404, "Execution route not found.");
    }

    const updated = await deps.dbRequest(env, auth,
      "megan_execution_jobs?id=eq." + id + "&user_id=eq." + userId,
      { method: "PATCH", body, prefer: "return=representation" });
    return json({ task: Array.isArray(updated) ? updated[0] : updated });
  }

  // --- Legacy step approval route -----------------------------------------
  const approvalMatch = path.match(/^\/api\/execution-approvals\/([0-9a-f-]+)\/(approve|reject)$/i);
  if (approvalMatch && request.method === "POST") {
    const [, id, decision] = approvalMatch;
    if (!uuid(id)) throw new ApiError(400, "Invalid approval ID.");
    const rows = await deps.dbRequest(env, auth,
      "megan_execution_approvals?select=*&id=eq." + id + "&user_id=eq." + userId + "&limit=1");
    const approval = Array.isArray(rows) ? rows[0] : null;
    if (!approval) throw new ApiError(404, "Approval request not found.");
    if (approval.status !== "pending") throw new ApiError(409, "This approval was already resolved.");
    await deps.dbRequest(env, auth, "megan_execution_approvals?id=eq." + id + "&user_id=eq." + userId, {
      method: "PATCH",
      body: { status: decision === "approve" ? "approved" : "rejected", decided_at: new Date().toISOString() },
      prefer: "return=minimal"
    });
    if (decision === "approve") {
      await deps.dbRequest(env, auth, "megan_execution_jobs?id=eq." + approval.job_id + "&user_id=eq." + userId, {
        method: "PATCH", body: { status: "queued", updated_at: new Date().toISOString() }, prefer: "return=minimal"
      });
    }
    return json({ ok: true, approval_id: id, decision });
  }

  // --- Devices -------------------------------------------------------------
  if (path === "/api/devices" && request.method === "GET") {
    const rows = await deps.dbRequest(env, auth,
      "megan_execution_devices?select=id,name,platform,status,last_seen_at,last_heartbeat_at,permission_scopes,agent_version,os_version,created_at" +
      "&user_id=eq." + userId + "&order=created_at.desc");
    return json({ data: (rows || []).map((device) => ({ ...device, online: deviceIsOnline(device) })) });
  }

  if (path === "/api/devices/enroll" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || "Windows PC").trim().slice(0, 80);
    if (!name) throw new ApiError(400, "Enter a device name.");
    const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const rows = await deps.dbRequest(env, auth,
      "megan_execution_devices?select=id,name,platform,status,created_at",
      {
        method: "POST",
        body: {
          user_id: auth.user.id, name, platform: "windows",
          token_hash: await digest(token), status: "active",
          permission_scopes: [...PERMISSION_SCOPES]
        },
        prefer: "return=representation"
      });
    return json({
      device: Array.isArray(rows) ? rows[0] : rows,
      token,
      install_command: "powershell -ExecutionPolicy Bypass -File .\\MeganDeviceAgent.ps1 -Install",
      warning: "Copy this token into the device agent now. It is shown only once."
    }, 201);
  }

  const revokeDeviceId = path.startsWith("/api/devices/") ? path.slice("/api/devices/".length) : "";
  if (revokeDeviceId && request.method === "DELETE") {
    if (!uuid(revokeDeviceId)) throw new ApiError(400, "Invalid device ID.");
    await deps.dbRequest(env, auth, "megan_execution_devices?id=eq." + revokeDeviceId + "&user_id=eq." + userId, {
      method: "PATCH", body: { status: "revoked" }
    });
    return json({ ok: true });
  }

  // --- MCP servers (preserved) --------------------------------------------
  if (path === "/api/mcp/servers" && request.method === "GET") {
    const rows = await deps.dbRequest(env, auth,
      "megan_mcp_servers?select=id,name,endpoint,key_hint,created_at&user_id=eq." + userId + "&order=created_at.desc");
    return json({ data: rows || [] });
  }
  if (path === "/api/mcp/servers" && request.method === "POST") {
    if (!env.MEGAN_ENCRYPTION_KEY) throw new ApiError(503, "Megan encryption is not configured.");
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || "").trim().slice(0, 80);
    let endpoint;
    try { endpoint = new URL(String(body.endpoint || "").trim()); }
    catch { throw new ApiError(400, "Enter a valid MCP endpoint URL."); }
    const host = endpoint.hostname.toLowerCase();
    const privateHost = host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") ||
      host === "0.0.0.0" || host === "::1" || host.startsWith("127.") || host.startsWith("10.") ||
      host.startsWith("192.168.") || host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host) || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:");
    if (!name || endpoint.protocol !== "https:" || privateHost || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new ApiError(400, "MCP servers must use a public HTTPS endpoint without embedded credentials, query strings or fragments.");
    }
    const secret = String(body.api_key || "").trim();
    if (secret.length > 4000) throw new ApiError(400, "MCP credential is too long.");
    const encrypted = secret ? await deps.encryptSecret(secret, env) : "";
    const rows = await deps.dbRequest(env, auth,
      "megan_mcp_servers?select=id,name,endpoint,key_hint,created_at",
      {
        method: "POST",
        body: { user_id: auth.user.id, name, endpoint: endpoint.toString(), encrypted_secret: encrypted, key_hint: secret ? secret.slice(-4) : "" },
        prefer: "return=representation"
      });
    return json({ server: Array.isArray(rows) ? rows[0] : rows }, 201);
  }
  const mcpDelete = path.match(/^\/api\/mcp\/servers\/([0-9a-f-]+)$/i);
  if (mcpDelete && request.method === "DELETE") {
    if (!uuid(mcpDelete[1])) throw new ApiError(400, "Invalid MCP server ID.");
    await deps.dbRequest(env, auth, "megan_mcp_servers?id=eq." + mcpDelete[1] + "&user_id=eq." + userId, { method: "DELETE" });
    return json({ ok: true });
  }

  throw new ApiError(404, "Execution route not found.");
}

// === Cloud execution (unchanged behaviour, preserved) =======================
async function decryptStoredSecret(value, env) {
  const parts = String(value || "").split(".");
  if (parts.length !== 3 || parts[0] !== "v1") throw new Error("Stored integration credential has an unsupported format.");
  const keyBytes = Uint8Array.from(String(env.MEGAN_ENCRYPTION_KEY || "").match(/.{2}/g) || [], (pair) => parseInt(pair, 16));
  if (keyBytes.length !== 32) throw new Error("Megan encryption is not configured.");
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["decrypt"]);
  const decode = (input) => {
    const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4)), (ch) => ch.charCodeAt(0));
  };
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(parts[1]) }, key, decode(parts[2]));
  return new TextDecoder().decode(clear);
}

function safeComposioExecutionOutput(value, depth = 0) {
  if (depth > 7) return "[nested output omitted]";
  if (typeof value === "string") return value.slice(0, 4000);
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => safeComposioExecutionOutput(item, depth + 1));
  if (value && typeof value === "object") {
    const output = {};
    for (const [key, item] of Object.entries(value).slice(0, 80)) {
      output[key] = /token|secret|password|authorization|cookie|api[_-]?key|client_secret/i.test(key)
        ? "[redacted]" : safeComposioExecutionOutput(item, depth + 1);
    }
    return output;
  }
  return value;
}

async function composioSessionRequest(env, method, path, body) {
  const apiKey = String(env.COMPOSIO_API_KEY || "").trim();
  if (!apiKey) throw new Error("Megan's shared Composio integration is not configured.");
  const response = await fetch("https://backend.composio.dev/api/v3.1" + path, {
    method,
    headers: { "x-api-key": apiKey, accept: "application/json", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error"
  });
  const raw = await response.text();
  if (!response.ok) {
    if (response.status === 404) throw new Error("The user's Composio session was not found.");
    if (response.status === 429) throw new Error("Composio is temporarily rate limiting this task.");
    throw new Error("Composio rejected the durable tool operation (HTTP " + response.status + ").");
  }
  if (!raw) return {};
  try { return JSON.parse(raw); }
  catch { throw new Error("Composio returned an invalid response."); }
}

async function executeComposioTool(env, job) {
  const args = job.arguments || {};
  const slug = String(args.tool_slug || "");
  if (!/^[A-Z0-9_]{2,128}$/.test(slug)) throw new Error("A valid Composio tool slug is required.");
  const sessions = await serviceRequest(env,
    "megan_composio_sessions?select=session_id&user_id=eq." + encodeURIComponent(job.user_id) + "&limit=1");
  const sessionId = String(Array.isArray(sessions) && sessions[0] ? sessions[0].session_id || "" : "");
  if (!/^trs_[A-Za-z0-9_-]{4,128}$/.test(sessionId)) {
    throw new Error("This Megan account has no active Composio session. Reconnect its apps first.");
  }
  const sessionPath = "/tool_router/session/" + encodeURIComponent(sessionId);
  const session = await composioSessionRequest(env, "GET", sessionPath);
  if (session.session_id !== sessionId || !session.config || session.config.user_id !== job.user_id) {
    throw new Error("The Composio session does not belong to this Megan account.");
  }
  const executed = await composioSessionRequest(env, "POST", sessionPath + "/execute", {
    tool_slug: slug,
    arguments: args.tool_arguments && typeof args.tool_arguments === "object" ? args.tool_arguments : {}
  });
  if (executed && executed.error) throw new Error("Composio reported that the connected-app action failed.");
  return JSON.stringify(safeComposioExecutionOutput(
    executed && Object.prototype.hasOwnProperty.call(executed, "data") ? executed.data : executed
  )).slice(0, 30000);
}

async function readMcpResponse(response) {
  const raw = await response.text();
  if (!response.ok) throw new Error("MCP server rejected the request (HTTP " + response.status + ").");
  if ((response.headers.get("content-type") || "").includes("text/event-stream")) {
    const line = raw.split("\n").find((item) => item.startsWith("data:"));
    if (!line) throw new Error("MCP server returned no result.");
    return JSON.parse(line.slice(5).trim());
  }
  return JSON.parse(raw);
}

async function executeMcpTool(env, job) {
  const args = job.arguments || {};
  if (!uuid(args.server_id) || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(String(args.tool_name || ""))) {
    throw new Error("MCP server and tool name are required.");
  }
  const rows = await serviceRequest(env,
    "megan_mcp_servers?select=id,user_id,endpoint,encrypted_secret&id=eq." + args.server_id + "&user_id=eq." + job.user_id + "&limit=1");
  const server = Array.isArray(rows) ? rows[0] : null;
  if (!server) throw new Error("MCP server not found in this account.");
  const endpoint = new URL(server.endpoint);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      endpoint.hostname === "localhost" || endpoint.hostname.endsWith(".local") ||
      endpoint.hostname.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.)/.test(endpoint.hostname)) {
    throw new Error("MCP endpoint must be a public HTTPS URL.");
  }
  const secret = server.encrypted_secret ? await decryptStoredSecret(server.encrypted_secret, env) : "";
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-03-26" };
  if (secret) headers.authorization = "Bearer " + secret;
  const call = async (method, params) => {
    const response = await fetch(endpoint.toString(), {
      method: "POST", headers, redirect: "error",
      body: JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params })
    });
    const sessionId = response.headers.get("Mcp-Session-Id");
    if (sessionId) headers["Mcp-Session-Id"] = sessionId;
    const payload = await readMcpResponse(response);
    if (payload.error) throw new Error(payload.error.message || "MCP tool call failed.");
    return payload.result;
  };
  await call("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "Megan", version: "1.0.0" } });
  const initialized = await fetch(endpoint.toString(), {
    method: "POST", headers, redirect: "error",
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })
  });
  if (!initialized.ok && initialized.status !== 202) throw new Error("MCP server rejected the initialization notification.");
  const catalogue = await call("tools/list", {});
  if (!(catalogue?.tools || []).some((item) => item.name === args.tool_name)) {
    throw new Error("The requested tool is not exposed by the selected MCP server.");
  }
  const result = await call("tools/call", {
    name: args.tool_name,
    arguments: args.tool_arguments && typeof args.tool_arguments === "object" ? args.tool_arguments : {}
  });
  if (result?.isError) {
    throw new Error(((result.content || []).map((item) => item.text || "").join("\n").slice(0, 2000)) || "MCP tool reported an error.");
  }
  return JSON.stringify(result).slice(0, 30000);
}

async function executeCloudJob(env, job) {
  if (job.action === "mcp_tool") return executeMcpTool(env, job);
  if (job.action === "composio_tool") return executeComposioTool(env, job);
  throw new Error("Cloud execution action is not supported.");
}

/**
 * One-minute maintenance pass:
 *  - recover expired leases,
 *  - promote scheduled work,
 *  - execute cloud jobs.
 *
 * Device jobs are executed by the Windows agent, never by the Worker.
 */
export async function runExecutionScheduler(env) {
  if (!env.MEGAN_SUPABASE_SERVICE_ROLE_KEY) return { skipped: true, reason: "service_role_not_configured" };
  const recovered = await serviceRpc(env, "megan_recover_stale_executions", {
    p_cloud_timeout_seconds: 600, p_device_timeout_seconds: 300
  }).catch(() => ({}));
  // Mark durable task documents for interrupted device work so they surface as resumable
  // instead of looking permanently "running". Best effort: the migration may not exist.
  const interrupted = await serviceRpc(env, "megan_mark_interrupted_task_state", {}).catch(() => ({}));
  const promoted = await serviceRpc(env, "megan_promote_scheduled_executions", {}).catch(() => ({}));
  const jobs = await serviceRpc(env, "megan_claim_cloud_executions", { p_limit: 5 }).catch(() => []);
  let completed = 0, failed = 0;
  for (const job of Array.isArray(jobs) ? jobs : []) {
    try {
      const result = await executeCloudJob(env, job);
      await serviceRequest(env, "megan_execution_jobs?id=eq." + job.id + "&status=eq.running", {
        method: "PATCH",
        body: { status: "completed", result, completed_at: new Date().toISOString(), updated_at: new Date().toISOString() }
      });
      completed++;
    } catch (error) {
      await serviceRequest(env, "megan_execution_jobs?id=eq." + job.id + "&status=eq.running", {
        method: "PATCH",
        body: {
          status: "failed",
          error: String(error?.message || "Cloud execution failed.").slice(0, 2000),
          completed_at: new Date().toISOString(), updated_at: new Date().toISOString()
        }
      });
      failed++;
    }
  }
  return {
    skipped: false,
    recovered: recovered || {},
    interrupted_tasks: interrupted || {},
    promoted: Number(promoted?.promoted || 0),
    completed,
    failed
  };
}

export { CLOUD_ACTIONS, DEVICE_ACTIONS, PERMISSION_SCOPES };
