import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getAiUsageSnapshot,
  recordAiUsageCompletion,
  reserveAiUsage,
  resolveAiUsageLimits
} from "../src/usage.js";

class UsageDb {
  constructor() {
    this.daily = new Map();
    this.minute = new Map();
  }

  prepare(sql) {
    const db = this;
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      async first() {
        if (sql.includes("INSERT INTO ai_usage_daily")) {
          const [owner, date, inputChars, updatedAt, limit] = values;
          const key = owner + ":" + date;
          const row = db.daily.get(key) || { request_count: 0, input_characters: 0, output_characters: 0, updated_at: updatedAt };
          if (row.request_count >= limit) return null;
          row.request_count += 1;
          row.input_characters += inputChars;
          row.updated_at = updatedAt;
          db.daily.set(key, row);
          return { request_count: row.request_count };
        }
        if (sql.includes("INSERT INTO ai_usage_minute")) {
          const [owner, minute, updatedAt, limit] = values;
          const key = owner + ":" + minute;
          const row = db.minute.get(key) || { request_count: 0, updated_at: updatedAt };
          if (row.request_count >= limit) return null;
          row.request_count += 1;
          row.updated_at = updatedAt;
          db.minute.set(key, row);
          return { request_count: row.request_count };
        }
        if (sql.includes("SELECT request_count, input_characters, output_characters")) {
          const [owner, date] = values;
          return db.daily.get(owner + ":" + date) || null;
        }
        throw new Error("Unexpected SQL: " + sql);
      },
      async run() {
        if (sql.includes("UPDATE ai_usage_daily")) {
          const [outputChars, updatedAt, owner, date] = values;
          const row = db.daily.get(owner + ":" + date);
          if (row) {
            row.output_characters += outputChars;
            row.updated_at = updatedAt;
          }
          return { meta: { changes: row ? 1 : 0 } };
        }
        throw new Error("Unexpected SQL: " + sql);
      }
    };
  }
}

test("uses conservative production defaults and accepts bounded overrides", () => {
  assert.deepEqual(resolveAiUsageLimits({}), {
    dailyRequestLimit: 500,
    perMinuteRequestLimit: 30
  });
  assert.deepEqual(resolveAiUsageLimits({
    MEGAN_AI_DAILY_REQUEST_LIMIT: "125",
    MEGAN_AI_PER_MINUTE_LIMIT: "8"
  }), {
    dailyRequestLimit: 125,
    perMinuteRequestLimit: 8
  });
});

test("rejects invalid or unsafe usage limit overrides", () => {
  assert.deepEqual(resolveAiUsageLimits({
    MEGAN_AI_DAILY_REQUEST_LIMIT: "0",
    MEGAN_AI_PER_MINUTE_LIMIT: "not-a-number"
  }), {
    dailyRequestLimit: 500,
    perMinuteRequestLimit: 30
  });
});

test("reserves a request against both daily and per-minute owner limits", async () => {
  const db = new UsageDb();
  const now = new Date("2026-12-03T20:00:25.000Z");
  const result = await reserveAiUsage(db, "owner-1", 80, {
    now,
    dailyRequestLimit: 2,
    perMinuteRequestLimit: 1
  });
  assert.equal(result.allowed, true);
  assert.equal(result.requestsToday, 1);
  assert.equal(result.usageDate, "2026-12-03");
});

test("blocks an owner after the daily request quota is reached", async () => {
  const db = new UsageDb();
  const now = new Date("2026-12-03T20:00:25.000Z");
  await reserveAiUsage(db, "owner-1", 20, { now, dailyRequestLimit: 1, perMinuteRequestLimit: 5 });
  const blocked = await reserveAiUsage(db, "owner-1", 20, {
    now: new Date("2026-12-03T20:01:00.000Z"),
    dailyRequestLimit: 1,
    perMinuteRequestLimit: 5
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, "daily_limit");
});

test("blocks rapid repeated requests without blocking the next minute", async () => {
  const db = new UsageDb();
  const options = { dailyRequestLimit: 10, perMinuteRequestLimit: 1 };
  const first = await reserveAiUsage(db, "owner-1", 10, { ...options, now: new Date("2026-12-03T20:00:10.000Z") });
  const second = await reserveAiUsage(db, "owner-1", 10, { ...options, now: new Date("2026-12-03T20:00:50.000Z") });
  const third = await reserveAiUsage(db, "owner-1", 10, { ...options, now: new Date("2026-12-03T20:01:00.000Z") });
  assert.equal(first.allowed, true);
  assert.equal(second.allowed, false);
  assert.equal(second.reason, "minute_limit");
  assert.equal(third.allowed, true);
});

test("records completed output and returns an owner-scoped usage snapshot", async () => {
  const db = new UsageDb();
  const now = new Date("2026-12-03T20:00:25.000Z");
  const reservation = await reserveAiUsage(db, "owner-1", 120, {
    now,
    dailyRequestLimit: 500,
    perMinuteRequestLimit: 30
  });
  await recordAiUsageCompletion(db, "owner-1", reservation.usageDate, 240, now);
  const snapshot = await getAiUsageSnapshot(db, "owner-1", {
    now,
    dailyRequestLimit: 500,
    perMinuteRequestLimit: 30
  });
  assert.equal(snapshot.requests_today, 1);
  assert.equal(snapshot.input_characters, 120);
  assert.equal(snapshot.output_characters, 240);
  assert.equal(snapshot.estimated_tokens, 90);
  assert.equal(snapshot.remaining_today, 499);
});
