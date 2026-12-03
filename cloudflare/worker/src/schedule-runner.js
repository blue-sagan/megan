import { prepareTask } from "./research.js";
import { nextScheduleRun, validateScheduleInput } from "./schedules.js";

const DEFAULT_AI_MODEL = "@cf/google/gemma-4-26b-a4b-it";

export async function createScheduledTask({ db, identity, body, now = Date.now() }) {
  const validation = validateScheduleInput(body);
  if (!validation.ok) {
    throw Object.assign(new Error(validation.error), { status: 422 });
  }
  const value = validation.value;
  const id = crypto.randomUUID();
  const createdAt = new Date(now).toISOString();
  const nextRunAt = nextScheduleRun(now, value.interval_minutes);
  await db.prepare(
    `INSERT INTO scheduled_tasks
      (id, owner_id, kind, summary, details, interval_minutes, active, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  ).bind(
    id, identity.id, value.kind, value.summary, value.details,
    value.interval_minutes, nextRunAt, createdAt, createdAt
  ).run();
  return {
    id,
    kind: value.kind,
    summary: value.summary,
    details: value.details,
    interval_minutes: value.interval_minutes,
    active: true,
    next_run_at: nextRunAt,
    last_run_at: null,
    last_status: null,
    last_result: null,
    created_at: createdAt,
    updated_at: createdAt
  };
}

export async function listScheduledTasks({ db, identity }) {
  const result = await db.prepare(
    `SELECT id, kind, summary, details, interval_minutes, active, next_run_at,
            last_run_at, last_status, last_result, created_at, updated_at
       FROM scheduled_tasks WHERE owner_id = ?
      ORDER BY created_at DESC LIMIT 100`
  ).bind(identity.id).all();
  return (result.results || []).map(row => {
    let lastResult = null;
    if (typeof row.last_result === "string") {
      try { lastResult = JSON.parse(row.last_result); } catch { lastResult = { error: "Stored result could not be parsed." }; }
    }
    return { ...row, active: Number(row.active) === 1, last_result: lastResult };
  });
}

export async function disableScheduledTask({ db, identity, scheduleId, now = Date.now() }) {
  const result = await db.prepare(
    "UPDATE scheduled_tasks SET active = 0, updated_at = ? WHERE id = ? AND owner_id = ? AND active = 1"
  ).bind(new Date(now).toISOString(), scheduleId, identity.id).run();
  return { disabled: Number(result.meta?.changes || 0) > 0 };
}

export async function runDueSchedules({ env, now = Date.now(), fetchImpl = fetch }) {
  if (!env.DB || !env.AI || typeof env.AI.run !== "function") {
    return { processed: 0, skipped: true, reason: "D1 or Workers AI binding is not configured." };
  }
  const db = env.DB;
  const timestamp = new Date(now).toISOString();
  const due = await db.prepare(
    `SELECT id, owner_id, kind, summary, details, interval_minutes, next_run_at
       FROM scheduled_tasks
      WHERE active = 1 AND next_run_at <= ?
      ORDER BY next_run_at ASC LIMIT 20`
  ).bind(timestamp).all();

  let processed = 0;
  for (const task of due.results || []) {
    const claimedAt = new Date(now).toISOString();
    const nextRunAt = nextScheduleRun(now, task.interval_minutes);
    const claim = await db.prepare(
      `UPDATE scheduled_tasks
          SET next_run_at = ?, last_status = 'running', updated_at = ?
        WHERE id = ? AND owner_id = ? AND active = 1 AND next_run_at = ?
        RETURNING id`
    ).bind(nextRunAt, claimedAt, task.id, task.owner_id, task.next_run_at).first();
    if (!claim) continue;

    const runId = crypto.randomUUID();
    await db.prepare(
      `INSERT INTO scheduled_task_runs (id, schedule_id, owner_id, status, started_at)
       VALUES (?, ?, ?, 'running', ?)`
    ).bind(runId, task.id, task.owner_id, claimedAt).run();

    let status = "completed";
    let result;
    try {
      result = await prepareTask(task.kind, task.summary, task.details, {
        ai: env.AI,
        fetchImpl,
        model: typeof env.MEGAN_AI_MODEL === "string" && env.MEGAN_AI_MODEL.trim()
          ? env.MEGAN_AI_MODEL.trim()
          : DEFAULT_AI_MODEL
      });
    } catch (error) {
      status = "failed";
      result = {
        error: error instanceof Error ? error.message : "Scheduled research could not be completed.",
        completed_at: new Date(now).toISOString()
      };
    }

    const finishedAt = new Date(now).toISOString();
    const serialized = JSON.stringify(result);
    await db.batch([
      db.prepare(
        `UPDATE scheduled_tasks
            SET last_run_at = ?, last_status = ?, last_result = ?, updated_at = ?
          WHERE id = ? AND owner_id = ?`
      ).bind(finishedAt, status, serialized, finishedAt, task.id, task.owner_id),
      db.prepare(
        `UPDATE scheduled_task_runs
            SET status = ?, result_json = ?, finished_at = ?
          WHERE id = ? AND owner_id = ?`
      ).bind(status, serialized, finishedAt, runId, task.owner_id)
    ]);
    processed += 1;
  }

  return { processed, skipped: false };
}
