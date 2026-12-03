const ALLOWED_SCHEDULE_KINDS = new Set(["research_web", "compare_prices"]);

export function validateScheduleInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "A schedule object is required." };
  }
  const kind = typeof body.kind === "string" ? body.kind : "";
  if (!ALLOWED_SCHEDULE_KINDS.has(kind)) {
    return { ok: false, error: "Only read-only web research and price-comparison schedules are allowed." };
  }
  const summary = typeof body.summary === "string" ? body.summary.trim() : "";
  if (summary.length < 3 || summary.length > 160) {
    return { ok: false, error: "Schedule title must contain 3 to 160 characters." };
  }
  const details = typeof body.details === "string" ? body.details.trim() : "";
  if (details.length > 2000) {
    return { ok: false, error: "Schedule details must not exceed 2000 characters." };
  }
  const interval = body.interval_minutes;
  if (!Number.isInteger(interval) || interval < 60 || interval > 10080) {
    return { ok: false, error: "Schedule interval must be between 60 minutes and 7 days." };
  }
  return { ok: true, value: { kind, summary, details, interval_minutes: interval } };
}

export function nextScheduleRun(now, intervalMinutes) {
  const timestamp = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(timestamp) || !Number.isInteger(intervalMinutes) || intervalMinutes < 1) {
    throw new TypeError("A valid timestamp and positive interval are required.");
  }
  return new Date(timestamp + intervalMinutes * 60_000).toISOString();
}
