import test from "node:test";
import assert from "node:assert/strict";
import { runDueRoutines } from "../src/cron/scheduler.js";

const now = new Date("2026-12-11T05:15:00.000Z");
const routine = {
  id: "17f3fd0b-2ac6-4096-901e-a2730032350d",
  user_id: "d8c83d86-e2cb-4f11-a12b-9198b2ed7a50",
  name: "Morning briefing",
  cron_expr: "0 9 * * 1-5",
  timezone: "Africa/Nairobi",
  is_enabled: true,
  next_run_at: "2026-12-11T05:15:00.000Z"
};

test("scheduler atomically claims a due routine and advances its next run", async () => {
  const claims = [];
  const executions = [];
  const updates = [];
  const result = await runDueRoutines({
    now,
    loadDue: async (timestamp, limit) => {
      assert.equal(timestamp, now.toISOString());
      assert.equal(limit, 5);
      return [routine];
    },
    claim: async (item, data) => { claims.push({ item, data }); return true; },
    execute: async item => { executions.push(item.id); return { status: "completed", summary: "Brief ready" }; },
    updateStatus: async (item, status, summary) => updates.push({ id: item.id, status, summary })
  });
  assert.equal(result.checked, 1);
  assert.deepEqual(executions, [routine.id]);
  assert.equal(claims[0].data.nextRunAt, "2026-12-11T06:00:00.000Z");
  assert.deepEqual(updates, [{ id: routine.id, status: "completed", summary: "Brief ready" }]);
});

test("scheduler does not execute a routine that another invocation already claimed", async () => {
  let executions = 0;
  const result = await runDueRoutines({
    now,
    loadDue: async () => [routine],
    claim: async () => false,
    execute: async () => { executions += 1; return { status: "completed" }; }
  });
  assert.equal(executions, 0);
  assert.equal(result.results[0].status, "already_claimed");
});

test("scheduler sends all write approvals back as awaiting_approval, not completed", async () => {
  const updates = [];
  const result = await runDueRoutines({
    now,
    loadDue: async () => [routine],
    claim: async () => true,
    execute: async () => ({ status: "awaiting_approval", summary: "Waiting for a user decision" }),
    updateStatus: async (_routine, status) => updates.push(status)
  });
  assert.equal(result.results[0].status, "awaiting_approval");
  assert.deepEqual(updates, ["awaiting_approval"]);
});

test("scheduler catches invalid cron schedules and disabled routines", async () => {
  const updates = [];
  const result = await runDueRoutines({
    now,
    loadDue: async () => [
      { ...routine, id: "bad-cron", cron_expr: "not cron" },
      { ...routine, id: "disabled", is_enabled: false }
    ],
    claim: async () => { throw new Error("Disabled routine should not reach claim"); },
    execute: async () => { throw new Error("Routine should not execute"); },
    updateStatus: async (item, status) => updates.push({ id: item.id, status })
  });
  assert.deepEqual(updates, [{ id: "bad-cron", status: "failed" }]);
  assert.deepEqual(result.results.map(item => item.status), ["failed"]);
});
