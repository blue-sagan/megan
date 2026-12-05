import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createScheduledTask,
  listScheduledTasks,
  listScheduledTaskRuns,
  disableScheduledTask,
  runDueSchedules
} from "../src/schedule-runner.js";

class FakeDb {
  constructor(due = []) { this.due = due; this.calls = []; this.batches = []; }
  prepare(sql) {
    return {
      bind: (...values) => ({
        all: async () => {
          this.calls.push({ method: "all", sql, values });
          return { results: this.due };
        },
        first: async () => {
          this.calls.push({ method: "first", sql, values });
          return sql.includes("RETURNING id") ? { id: values[2] } : null;
        },
        run: async () => {
          this.calls.push({ method: "run", sql, values });
          return { success: true, meta: { changes: 1 } };
        }
      })
    };
  }
  async batch(statements) {
    this.batches.push(statements);
    return statements.map(() => ({ success: true, meta: { changes: 1 } }));
  }
}

test("creates schedules with authenticated owner and a future run time", async () => {
  const db = new FakeDb();
  const task = await createScheduledTask({
    db,
    identity: { id: "owner-123" },
    body: {
      kind: "research_web",
      summary: "Monitor official product updates",
      details: "Check official changelogs.",
      interval_minutes: 120
    },
    now: Date.parse("2026-12-03T03:00:00.000Z")
  });
  assert.equal(task.active, true);
  assert.equal(task.next_run_at, "2026-12-03T05:00:00.000Z");
  assert.equal(db.calls[0].values[1], "owner-123");
});

test("lists only the authenticated owner's schedules and safely parses results", async () => {
  const db = new FakeDb();
  db.due = [{
    id: "schedule-1", owner_id: "owner-123", active: 1,
    last_result: '{"text":"A useful update"}'
  }];
  const result = await listScheduledTasks({ db, identity: { id: "owner-123" } });
  assert.equal(result.length, 1);
  assert.equal(result[0].active, true);
  assert.deepEqual(result[0].last_result, { text: "A useful update" });
  assert.deepEqual(db.calls[0].values, ["owner-123"]);
});

test("disables a schedule only for the authenticated owner", async () => {
  const db = new FakeDb();
  const result = await disableScheduledTask({
    db, identity: { id: "owner-123" }, scheduleId: "schedule-1",
    now: Date.parse("2026-12-03T03:00:00.000Z")
  });
  assert.deepEqual(result, { disabled: true });
  assert.deepEqual(db.calls[0].values.slice(1), ["schedule-1", "owner-123"]);
});

test("cron runner executes only due read-only research and records a result", async () => {
  const db = new FakeDb([{
    id: "schedule-1",
    owner_id: "owner-123",
    kind: "research_web",
    summary: "Monitor Cloudflare announcements",
    details: "Prefer official release notes.",
    interval_minutes: 60,
    next_run_at: "2026-12-03T02:00:00.000Z"
  }]);
  let modelCalls = 0;
  const result = await runDueSchedules({
    env: {
      DB: db,
      AI: { run: async () => { modelCalls += 1; return { response: "No major changes were found." }; } }
    },
    now: Date.parse("2026-12-03T03:00:00.000Z"),
    fetchImpl: async () => new Response('<a class="result__a" href="https://developers.cloudflare.com/changelog/">Cloudflare Changelog</a><div class="result__snippet">Official release notes</div>', { status: 200 })
  });
  assert.deepEqual(result, { processed: 1, skipped: false });
  assert.equal(modelCalls, 1);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 2);
  assert.ok(db.calls.some(call => call.sql.includes("INSERT INTO scheduled_task_runs")));
});

test("cron runner does not claim due schedules when AI is unavailable", async () => {
  const db = new FakeDb([{ id: "schedule-1" }]);
  const result = await runDueSchedules({ env: { DB: db }, now: Date.now() });
  assert.equal(result.skipped, true);
  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].sql, /SELECT id, owner_id/);
  assert.equal(db.calls.some(call => call.sql.includes("UPDATE scheduled_tasks")), false);
});

test("lists run history only for the authenticated owner and parses each result", async () => {
  const db = new FakeDb([{
    id: "run-1",
    status: "completed",
    result: '{"text":"A useful update"}',
    started_at: "2026-12-03T03:00:00.000Z",
    finished_at: "2026-12-03T03:00:12.000Z"
  }]);
  const scheduleId = "550e8400-e29b-41d4-a716-446655440000";
  const result = await listScheduledTaskRuns({
    db,
    identity: { id: "owner-123" },
    scheduleId,
    limit: 5
  });
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].result, { text: "A useful update" });
  assert.deepEqual(db.calls[0].values, [scheduleId, "owner-123", 5]);
  assert.match(db.calls[0].sql, /r\.owner_id = \?/);
});


test("creates a recurring multi-step workflow for the authenticated owner", async () => {
  const db = new FakeDb();
  const task = await createScheduledTask({
    db,
    identity: { id: "owner-workflow" },
    body: {
      kind: "workflow_run",
      summary: "Prepare a weekly product update",
      details: "Research public release notes and prepare a concise draft.",
      interval_minutes: 1440
    },
    now: Date.parse("2026-12-05T00:00:00.000Z")
  });
  assert.equal(task.kind, "workflow_run");
  assert.equal(task.owner_id, "owner-workflow");
  assert.equal(task.next_run_at, "2026-12-06T00:00:00.000Z");
});

test("cron runner executes scheduled bounded workflows without accessing private integrations", async () => {
  const db = new FakeDb([{
    id: "schedule-workflow",
    owner_id: "owner-workflow",
    kind: "workflow_run",
    summary: "Prepare weekly product update",
    details: "Research public release notes and prepare a concise draft.",
    interval_minutes: 1440,
    next_run_at: "2026-12-05T02:00:00.000Z"
  }]);
  let modelCalls = 0;
  const result = await runDueSchedules({
    env: {
      DB: db,
      AI: {
        run: async (_model, input) => {
          modelCalls += 1;
          const system = input.messages?.[0]?.content || "";
          if (system.includes("bounded workflow planner")) {
            return { response: JSON.stringify({
              title: "Prepare weekly product update",
              steps: [{ kind: "draft_reply", summary: "Draft product update", details: "Write a short public update." }]
            }) };
          }
          return { response: "A concise weekly product update draft." };
        }
      }
    },
    now: Date.parse("2026-12-05T03:00:00.000Z")
  });
  assert.deepEqual(result, { processed: 1, skipped: false });
  assert.equal(modelCalls, 2);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 2);
});
