function parseCronField(field, min, max, name) {
  const allowed = new Set();
  for (const segment of String(field || "").split(",")) {
    if (!segment) throw new Error("Invalid cron " + name + " field.");
    const [rangePart, stepPart] = segment.split("/");
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step < 1) throw new Error("Invalid cron " + name + " step.");
    let start, end;
    if (rangePart === "*") { start = min; end = max; }
    else if (/^\d+$/.test(rangePart)) {
      start = Number(rangePart);
      end = stepPart === undefined ? start : max;
    } else {
      const range = rangePart.match(/^(\d+)-(\d+)$/);
      if (!range) throw new Error("Invalid cron " + name + " field.");
      start = Number(range[1]); end = Number(range[2]);
    }
    if (start < min || end > max || start > end) throw new Error("Cron " + name + " value is out of range.");
    for (let value = start; value <= end; value += step) allowed.add(value);
  }
  return allowed;
}

function cronParts(expression) {
  const parts = String(expression || "").trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("Cron expressions must contain five fields.");
  return {
    minute: parseCronField(parts[0], 0, 59, "minute"),
    hour: parseCronField(parts[1], 0, 23, "hour"),
    day: parseCronField(parts[2], 1, 31, "day"),
    month: parseCronField(parts[3], 1, 12, "month"),
    weekday: parseCronField(parts[4], 0, 7, "weekday")
  };
}

const FORMATTERS = new Map();

function zonedParts(date, timeZone) {
  let formatter = FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      minute: "numeric",
      hour: "numeric",
      day: "numeric",
      month: "numeric",
      weekday: "short",
      hourCycle: "h23"
    });
    FORMATTERS.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  const weekdays = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    minute: Number(parts.minute),
    hour: Number(parts.hour),
    day: Number(parts.day),
    month: Number(parts.month),
    weekday: weekdays[parts.weekday]
  };
}

function matchesCron(parts, date, timeZone) {
  const local = zonedParts(date, timeZone);
  const weekdayMatch = parts.weekday.has(local.weekday) || (local.weekday === 0 && parts.weekday.has(7));
  const dayOfMonthMatch = parts.day.has(local.day);
  const dayOfWeekIsWildcard = parts.weekday.size >= 7;
  const dayOfMonthIsWildcard = parts.day.size >= 31;
  const calendarDayMatch = dayOfMonthIsWildcard && dayOfWeekIsWildcard
    ? true
    : dayOfMonthIsWildcard
      ? weekdayMatch
      : dayOfWeekIsWildcard
        ? dayOfMonthMatch
        : dayOfMonthMatch || weekdayMatch;
  return parts.minute.has(local.minute) && parts.hour.has(local.hour) &&
    parts.month.has(local.month) && calendarDayMatch;
}

export function getNextCronOccurrence(expression, timeZone = "UTC", after = new Date()) {
  const parts = cronParts(expression);
  try { new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date()); }
  catch { throw new Error("Invalid routine timezone."); }
  const start = new Date(after);
  if (!Number.isFinite(start.getTime())) throw new Error("A valid reference date is required.");
  let candidate = new Date(Math.floor(start.getTime() / 60000) * 60000 + 60000);
  const maxSearch = 366 * 24 * 60 * 2;
  for (let index = 0; index < maxSearch; index += 1) {
    if (matchesCron(parts, candidate, timeZone)) return candidate;
    candidate = new Date(candidate.getTime() + 60000);
  }
  throw new Error("Cron expression has no occurrence in the next two years.");
}

export function isRoutineDue(routine, now = Date.now()) {
  if (!routine || routine.is_enabled !== true || !routine.next_run_at) return false;
  const next = Date.parse(routine.next_run_at);
  return Number.isFinite(next) && next <= now && (!routine.locked_until || Date.parse(routine.locked_until) <= now);
}

export async function runRoutineScheduler({ listDueRoutines, executeRoutine, saveRoutineResult, advanceRoutine, now = Date.now(), limit = 10 } = {}) {
  if (typeof listDueRoutines !== "function" || typeof executeRoutine !== "function" || typeof advanceRoutine !== "function") {
    throw new TypeError("Routine scheduler adapters are incomplete.");
  }
  const routines = await listDueRoutines({ dueAt: new Date(now).toISOString(), limit: Math.min(50, Math.max(1, limit)) });
  const outcomes = [];
  for (const routine of Array.isArray(routines) ? routines : []) {
    if (!isRoutineDue(routine, now)) continue;
    try {
      const result = await executeRoutine(routine);
      await saveRoutineResult?.(routine, result);
      const next = getNextCronOccurrence(routine.cron_expr, routine.timezone || "UTC", new Date(Math.max(now, Date.now())));
      await advanceRoutine(routine, {
        last_run_at: new Date(now).toISOString(),
        last_status: result?.status || "completed",
        next_run_at: next.toISOString(),
        locked_until: null
      });
      outcomes.push({ routineId: routine.id, status: result?.status || "completed", result });
    } catch (error) {
      const next = getNextCronOccurrence(routine.cron_expr, routine.timezone || "UTC", new Date(Math.max(now, Date.now())));
      await advanceRoutine(routine, {
        last_run_at: new Date(now).toISOString(),
        last_status: "failed",
        next_run_at: next.toISOString(),
        locked_until: null
      });
      outcomes.push({ routineId: routine.id, status: "failed", error: String(error?.message || "Routine failed.").slice(0, 1000) });
    }
  }
  return { processed: outcomes.length, outcomes };
}
