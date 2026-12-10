import { nextCronOccurrence } from "../agent/workspaces.js";

export async function runDueRoutines({
  now = new Date(),
  loadDue,
  claim,
  execute,
  updateStatus = async () => {},
  limit = 5
}) {
  if (typeof loadDue !== "function" || typeof claim !== "function" || typeof execute !== "function") {
    throw new TypeError("Routine scheduler requires loadDue, claim and execute adapters.");
  }
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new Error("Routine scheduler time is invalid.");
  const nowIso = nowDate.toISOString();
  const due = await loadDue(nowIso, Math.max(1, Math.min(20, Math.floor(limit))));
  const results = [];

  for (const routine of Array.isArray(due) ? due : []) {
    if (!routine || routine.is_enabled !== true || !routine.id || !routine.user_id || !routine.next_run_at) continue;
    let nextRunAt;
    try {
      nextRunAt = nextCronOccurrence(routine.cron_expr, routine.timezone || "UTC", nowDate);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid routine schedule.";
      await updateStatus(routine, "failed", message);
      results.push({ id: routine.id, status: "failed", error: "invalid_schedule" });
      continue;
    }

    let claimed = false;
    try {
      claimed = await claim(routine, { now: nowIso, nextRunAt });
    } catch {
      results.push({ id: routine.id, status: "claim_failed" });
      continue;
    }
    if (!claimed) {
      results.push({ id: routine.id, status: "already_claimed" });
      continue;
    }

    try {
      const result = await execute(routine);
      const status = result?.status === "awaiting_approval"
        ? "awaiting_approval"
        : result?.status === "completed" ? "completed" : "failed";
      await updateStatus(routine, status, result?.summary || result?.error || null);
      results.push({ id: routine.id, status });
    } catch {
      await updateStatus(routine, "failed", "Routine execution failed.");
      results.push({ id: routine.id, status: "failed", error: "execution_failed" });
    }
  }

  return { checked: Array.isArray(due) ? due.length : 0, results };
}
