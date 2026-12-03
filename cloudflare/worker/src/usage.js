const DEFAULT_DAILY_REQUEST_LIMIT = 500;
const DEFAULT_PER_MINUTE_REQUEST_LIMIT = 30;

function readLimit(value, fallback, maximum) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= maximum
    ? parsed
    : fallback;
}

export function resolveAiUsageLimits(env = {}) {
  return {
    dailyRequestLimit: readLimit(env.MEGAN_AI_DAILY_REQUEST_LIMIT, DEFAULT_DAILY_REQUEST_LIMIT, 100000),
    perMinuteRequestLimit: readLimit(env.MEGAN_AI_PER_MINUTE_LIMIT, DEFAULT_PER_MINUTE_REQUEST_LIMIT, 10000)
  };
}

function normalizeNow(value) {
  const date = value instanceof Date ? value : new Date(value ?? Date.now());
  if (!Number.isFinite(date.getTime())) throw new TypeError("A valid usage timestamp is required.");
  return date;
}

export async function reserveAiUsage(db, ownerId, inputCharacters, {
  now = new Date(),
  dailyRequestLimit = DEFAULT_DAILY_REQUEST_LIMIT,
  perMinuteRequestLimit = DEFAULT_PER_MINUTE_REQUEST_LIMIT
} = {}) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("A usage database is required.");
  if (typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("An authenticated owner is required.");
  const safeInputCharacters = Number.isSafeInteger(inputCharacters) && inputCharacters >= 0
    ? inputCharacters
    : 0;
  const timestamp = normalizeNow(now);
  const updatedAt = timestamp.toISOString();
  const usageDate = updatedAt.slice(0, 10);
  const minuteStart = updatedAt.slice(0, 16);

  const minute = await db.prepare(
    `INSERT INTO ai_usage_minute (owner_id, window_start, request_count, updated_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(owner_id, window_start) DO UPDATE SET
       request_count = ai_usage_minute.request_count + 1,
       updated_at = excluded.updated_at
     WHERE ai_usage_minute.request_count < ?
     RETURNING request_count`
  ).bind(ownerId, minuteStart, updatedAt, perMinuteRequestLimit).first();

  if (!minute) {
    return {
      allowed: false,
      reason: "minute_limit",
      usageDate,
      retryAfterSeconds: Math.max(1, 60 - timestamp.getUTCSeconds())
    };
  }

  const daily = await db.prepare(
    `INSERT INTO ai_usage_daily
       (owner_id, usage_date, request_count, input_characters, output_characters, updated_at)
     VALUES (?, ?, 1, ?, 0, ?)
     ON CONFLICT(owner_id, usage_date) DO UPDATE SET
       request_count = ai_usage_daily.request_count + 1,
       input_characters = ai_usage_daily.input_characters + excluded.input_characters,
       updated_at = excluded.updated_at
     WHERE ai_usage_daily.request_count < ?
     RETURNING request_count`
  ).bind(ownerId, usageDate, safeInputCharacters, updatedAt, dailyRequestLimit).first();

  if (!daily) {
    return { allowed: false, reason: "daily_limit", usageDate, retryAfterSeconds: null };
  }

  return {
    allowed: true,
    usageDate,
    requestsToday: Number(daily.request_count) || 0
  };
}

export async function recordAiUsageCompletion(db, ownerId, usageDate, outputCharacters, now = new Date()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("A usage database is required.");
  if (typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("An authenticated owner is required.");
  if (typeof usageDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(usageDate)) {
    throw new TypeError("A valid usage date is required.");
  }
  const safeOutputCharacters = Number.isSafeInteger(outputCharacters) && outputCharacters >= 0
    ? outputCharacters
    : 0;
  const updatedAt = normalizeNow(now).toISOString();
  return db.prepare(
    `UPDATE ai_usage_daily
        SET output_characters = output_characters + ?, updated_at = ?
      WHERE owner_id = ? AND usage_date = ?`
  ).bind(safeOutputCharacters, updatedAt, ownerId, usageDate).run();
}

export async function getAiUsageSnapshot(db, ownerId, {
  now = new Date(),
  dailyRequestLimit = DEFAULT_DAILY_REQUEST_LIMIT,
  perMinuteRequestLimit = DEFAULT_PER_MINUTE_REQUEST_LIMIT
} = {}) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("A usage database is required.");
  if (typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("An authenticated owner is required.");
  const usageDate = normalizeNow(now).toISOString().slice(0, 10);
  const row = await db.prepare(
    `SELECT request_count, input_characters, output_characters
       FROM ai_usage_daily
      WHERE owner_id = ? AND usage_date = ?`
  ).bind(ownerId, usageDate).first();
  const requestsToday = Number(row?.request_count) || 0;
  const inputCharacters = Number(row?.input_characters) || 0;
  const outputCharacters = Number(row?.output_characters) || 0;
  return {
    usage_date: usageDate,
    requests_today: requestsToday,
    daily_limit: dailyRequestLimit,
    remaining_today: Math.max(0, dailyRequestLimit - requestsToday),
    per_minute_limit: perMinuteRequestLimit,
    input_characters: inputCharacters,
    output_characters: outputCharacters,
    estimated_tokens: Math.ceil((inputCharacters + outputCharacters) / 4)
  };
}
