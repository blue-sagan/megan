import assert from "node:assert/strict";
import { test } from "node:test";
import { createScheduledTask, listScheduledTasks, disableScheduledTask, runDueSchedules } from "../src/schedule-runner.js";

class FakeDb {
  constructor(due = []) { this.due = due; this.calls = []; this.batches = []; }
  prepare(sql) {
    return { bind: (...values) => ({
      all: async () => { this.calls.push({ method: "all", sql, values }); return { results: this.due }; },
      first: async () => { this.calls.push({ method: "first", sql, values }); return sql.includes("RETURNING id") ? { id: values[2] } : null; },
      run: async () => { this.calls.push({ method: "run", sql, values }); return { success: true, meta: { changes: 1 } }; }
    }) };
  }
  async batch(statements) { this.batches.push(statements); return statements.map(() => ({ success: true, meta: { changes: 1 } })); }
}

test("creates schedules with the authenticated owner and a future run time", async () => {
  const db = new FakeDb();
  const task = await createScheduledTask({
    db, identity: { id: "owner-123" },
    body: { kind: "research_web", summary: "Monitor official product updates", details: "Check official changelogs.", interval_minutes: 120 },
    now: Date.parse("2026-12-03T03:00:00.000Z")
  });
  assert.equal(task.active, true);
  assert.equal(task.next_run_at, "2026-12-03T05:00:00.000Z");
  assert.equal(db.calls[0].values[1], "owner-123");
});

test("lists and disables schedules only within the authenticated owner", async () => {
  const db = new FakeDb([{ id: "schedule-1", owner_id: "owner-123", active: 1, last_result: '{"text":"update"}' }]);
  const list = await listScheduledTasks({ db, identity: { id: "owner-123" } });
  assert.deepEqual(list[0].last_result, { text: "update" });
  const disabled = await disableScheduledTask({ db, identity: { id: "owner-123" }, scheduleId: "schedule-1" });
  assert.deepEqual(disabled, { disabled: true });
  assert.deepEqual(db.calls[0].values, ["owner-123"]);
  assert.deepEqual(db.calls[1].values.slice(1), ["schedule-1", "owner-123"]);
});

test("cron runner processes only due read-only schedules and records the run", async () => {
  const db = new FakeDb([{
    id: "schedule-1", owner_id: "owner-123", kind: "research_web",
    summary: "Monitor Cloudflare announcements", details: "Prefer official release notes.",
    interval_minutes: 60, next_run_at: "2026-12-03T02:00:00.000Z"
  }]);
  let modelCalls = 0;
  const result = await runDueSchedules({
    env: { DB: db, AI: { run: async () => { modelCalls += 1; return { response: "No major changes were found." }; } } },
    now: Date.parse("2026-12-03T03:00:00.000Z"),
    fetchImpl: async () => new Response('<a class="result__a" href="https://developers.cloudflare.com/changelog/">Cloudflare update</a><div class="result__snippet">Official product update</div>', { status: 200 })
  });
  assert.deepEqual(result, { processed: 1, skipped: false });
  assert.equal(modelCalls, 1);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 2);
  assert.ok(db.calls.some(call => call.sql.includes("INSERT INTO scheduled_task_runs")));
});

test("cron runner does not claim due tasks when Workers AI is unavailable", async () => {
  const db = new FakeDb([{ id: "schedule-1" }]);
  const result = await runDueSchedules({ env: { DB: db }, now: Date.now() });
  assert.equal(result.skipped, true);
  assert.equal(db.calls.length, 0);
});
