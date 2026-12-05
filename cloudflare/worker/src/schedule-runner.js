import { resolveTenantProvider } from "./provider-vault.js";
import { prepareTask } from "./research.js";
import { runBoundedWorkflow } from "./workflow-engine.js";

const MIN_INTERVAL_MINUTES = 15;
const MAX_INTERVAL_MINUTES = 30 * 24 * 60;
const MAX_DUE_PER_TICK = 10;

function iso(value) {
  return new Date(value).toISOString();
}

function parseJson(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function requireOwner(identity) {
  if (!identity || typeof identity.id !== "string" || !identity.id) {
    throw Object.assign(new Error("Authentication is required."), { status: 401 });
  }
  return identity.id;
}

export async function createScheduledTask({ db, identity, body, now = Date.now() }) {
  const ownerId = requireOwner(identity);
  const kind = typeof body?.kind === "string" ? body.kind : "";
  if (!["research_web", "workflow_run"].includes(kind)) {
    throw Object.assign(new Error("Only read-only research and bounded preparation workflows can be scheduled."), { status: 422 });
  }
  const summary = typeof body.summary === "string" ? body.summary.trim() : "";
  const details = typeof body.details === "string" ? body.details.trim() : "";
  const interval = Number(body.interval_minutes);
  if (summary.length < 3 || summary.length > 160) {
    throw Object.assign(new Error("Summary must contain 3 to 160 characters."), { status: 422 });
  }
  if (details.length > 2000) {
    throw Object.assign(new Error("Details must not exceed 2000 characters."), { status: 422 });
  }
  if (!Number.isInteger(interval) || interval < MIN_INTERVAL_MINUTES || interval > MAX_INTERVAL_MINUTES) {
    throw Object.assign(new Error("Interval must be between 15 minutes and 30 days."), { status: 422 });
  }

  const id = crypto.randomUUID();
  const createdAt = iso(now);
  const nextRunAt = iso(now + interval * 60_000);
  await db.prepare(
    `INSERT INTO scheduled_tasks
      (id, owner_id, kind, summary, details, interval_minutes, active, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  ).bind(id, ownerId, kind, summary, details, interval, nextRunAt, createdAt, createdAt).run();

  return {
    id, owner_id: ownerId, kind, summary, details,
    interval_minutes: interval, active: true,
    next_run_at: nextRunAt, last_run_at: null, last_result: null,
    created_at: createdAt, updated_at: createdAt
  };
}

export async function listScheduledTasks({ db, identity }) {
  const ownerId = requireOwner(identity);
  const result = await db.prepare(
    `SELECT id, kind, summary, details, interval_minutes, active, next_run_at,
            last_run_at, last_result, created_at, updated_at
       FROM scheduled_tasks
      WHERE owner_id = ?
      ORDER BY created_at DESC
      LIMIT 100`
  ).bind(ownerId).all();

  return (result.results || []).map((row) => ({
    ...row,
    active: row.active === true || row.active === 1,
    last_result: parseJson(row.last_result)
  }));
}

export async function listScheduledTaskRuns({ db, identity, scheduleId, limit = 20 }) {
  const ownerId = requireOwner(identity);
  if (typeof scheduleId !== "string" || !/^[a-f0-9-]{1,80}$/i.test(scheduleId)) {
    throw Object.assign(new Error("Invalid schedule ID."), { status: 422 });
  }
  const safeLimit = Math.min(50, Math.max(1, Number.parseInt(String(limit), 10) || 20));
  const result = await db.prepare(
    `SELECT r.id, r.status, r.result, r.started_at, r.finished_at
       FROM scheduled_task_runs r
       INNER JOIN scheduled_tasks s
         ON s.id = r.schedule_id AND s.owner_id = r.owner_id
      WHERE r.schedule_id = ? AND r.owner_id = ?
      ORDER BY r.started_at DESC
      LIMIT ?`
  ).bind(scheduleId, ownerId, safeLimit).all();

  return (result.results || []).map((row) => ({
    ...row,
    result: parseJson(row.result)
  }));
}

export async function disableScheduledTask({ db, identity, scheduleId, now = Date.now() }) {
  const ownerId = requireOwner(identity);
  const result = await db.prepare(
    `UPDATE scheduled_tasks
        SET active = 0, updated_at = ?
      WHERE id = ? AND owner_id = ? AND active = 1`
  ).bind(iso(now), scheduleId, ownerId).run();
  if (!result.meta?.changes) {
    throw Object.assign(new Error("Schedule not found or already disabled."), { status: 404 });
  }
  return { disabled: true };
}

export async function runDueSchedules({ env, now = Date.now(), fetchImpl = fetch } = {}) {
  if (!env?.DB) {
    return { processed: 0, skipped: true };
  }

  const db = env.DB;
  const nowIso = iso(now);
  const due = await db.prepare(
    `SELECT id, owner_id, kind, summary, details, interval_minutes, next_run_at
       FROM scheduled_tasks
      WHERE active = 1 AND next_run_at <= ?
      ORDER BY next_run_at ASC
      LIMIT ?`
  ).bind(nowIso, MAX_DUE_PER_TICK).all();

  const tasks = (due.results || []).filter(task => ["research_web", "workflow_run"].includes(task.kind) && task.owner_id && task.id);
  if (!env.AI && tasks.length === 0) return { processed: 0, skipped: true };
  let processed = 0;
  for (const task of tasks) {
    if (!["research_web", "workflow_run"].includes(task.kind) || !task.owner_id || !task.id) continue;

    const runId = crypto.randomUUID();
    const startedAt = iso(now);
    const claimedNextRun = iso(now + Number(task.interval_minutes || MIN_INTERVAL_MINUTES) * 60_000);
    const claimed = await db.prepare(
      `UPDATE scheduled_tasks
          SET next_run_at = ?, updated_at = ?
        WHERE id = ? AND owner_id = ? AND active = 1 AND next_run_at <= ?
        RETURNING id`
    ).bind(claimedNextRun, startedAt, task.id, task.owner_id, nowIso).first();
    if (!claimed) continue;

    await db.prepare(
      `INSERT INTO scheduled_task_runs
        (id, schedule_id, owner_id, status, started_at)
       VALUES (?, ?, ?, 'running', ?)`
    ).bind(runId, task.id, task.owner_id, startedAt).run();

    let outcome;
    let status = "completed";
    try {
      const tenantProvider = await resolveTenantProvider({ db, tenantId: task.owner_id, env, fetchImpl });
      if (!tenantProvider.connected) throw new Error("No AI model is connected to this workspace.");
      outcome = task.kind === "workflow_run"
        ? await runBoundedWorkflow({
            request: (task.summary + "\n" + task.details).slice(0, 2000),
            db,
            tenantId: task.owner_id,
            ai: env.AI,
            infer: tenantProvider.infer,
            stepInfer: tenantProvider.infer,
            fetchImpl,
            model: tenantProvider.model,
            fallbackModel: env.MEGAN_AI_FALLBACK_MODEL,
            allowPrivateIntegrations: false
          })
        : await prepareTask(task.kind, task.summary, task.details, {
            ai: env.AI,
            infer: tenantProvider.infer,
            fetchImpl,
            model: tenantProvider.model,
            fallbackModel: env.MEGAN_AI_FALLBACK_MODEL
          });
      if (outcome?.status === "failed") status = "failed";
    } catch (error) {
      status = "failed";
      outcome = {
        error: error instanceof Error ? error.message : "Scheduled research failed.",
        completed_at: iso(Date.now())
      };
    }

    const finishedAt = iso(Date.now());
    const serialized = JSON.stringify(outcome).slice(0, 12000);
    await db.batch([
      db.prepare(
        `UPDATE scheduled_tasks
            SET last_run_at = ?, last_result = ?, updated_at = ?
          WHERE id = ? AND owner_id = ?`
      ).bind(finishedAt, serialized, finishedAt, task.id, task.owner_id),
      db.prepare(
        `UPDATE scheduled_task_runs
            SET status = ?, result = ?, finished_at = ?
          WHERE id = ? AND schedule_id = ? AND owner_id = ? AND status = 'running'`
      ).bind(status, serialized, finishedAt, runId, task.id, task.owner_id)
    ]);
    processed += 1;
  }

  return { processed, skipped: false };
}
