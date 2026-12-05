import assert from "node:assert/strict";
import { test } from "node:test";
import {
  claimAction,
  claimApprovedAction,
  completeAction,
  saveActionProgress,
  recoverStaleActions
} from "../src/task-runner.js";

class LeaseDb {
  constructor() {
    this.actions = new Map();
    this.last = null;
  }
  prepare(sql) {
    const db = this;
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      async first() {
        db.last = { sql, values };
        if (sql.includes("SET status = 'executing'")) {
          const [token, updatedAt, id, owner] = values;
          const row = db.actions.get(id);
          if (!row || row.owner_id !== owner || row.status !== "queued") return null;
          row.status = "executing";
          row.execution_token = token;
          row.attempt_count += 1;
          row.updated_at = updatedAt;
          return { attempt_count: row.attempt_count };
        }
        if (sql.includes("SET status = ?") && sql.includes("execution_token = ?")) {
          const [status, result, updatedAt, id, owner, token] = values;
          const row = db.actions.get(id);
          if (!row || row.owner_id !== owner || row.status !== "executing" || row.execution_token !== token) return null;
          row.status = status;
          row.result = result;
          row.updated_at = updatedAt;
          row.execution_token = null;
          return { ...row };
        }
        throw new Error("Unexpected SQL: " + sql);
      },
      async run() {
        db.last = { sql, values };
        if (sql.includes("SET status = CASE WHEN decision = 'requires_approval' THEN 'failed' ELSE 'queued' END")) {
          const [updatedAt, cutoff] = values;
          let changes = 0;
          for (const row of db.actions.values()) {
            if (row.status !== "executing" || !row.execution_token || row.updated_at >= cutoff) continue;
            if (row.decision === "requires_approval") {
              row.status = "failed";
              row.result = JSON.stringify({
                error: "Execution timed out; delivery status is unknown. Check the WhatsApp conversation before sending again."
              });
            } else {
              row.status = "queued";
            }
            row.execution_token = null;
            row.updated_at = updatedAt;
            changes += 1;
          }
          return { meta: { changes } };
        }
        throw new Error("Unexpected SQL: " + sql);
      }
    };
  }
}

test("claims a queued action with a unique lease and increments its attempt count", async () => {
  const db = new LeaseDb();
  db.actions.set("action-1", {
    id: "action-1", owner_id: "owner-1", status: "queued",
    execution_token: null, attempt_count: 0, updated_at: "2026-12-03T00:00:00.000Z"
  });
  const lease = await claimAction(db, "owner-1", "action-1", new Date("2026-12-03T01:00:00.000Z"));
  assert.equal(typeof lease.token, "string");
  assert.ok(lease.token.length > 20);
  assert.equal(lease.attemptCount, 1);
  assert.equal(db.actions.get("action-1").status, "executing");
});

test("prevents a second worker from claiming an action that is already executing", async () => {
  const db = new LeaseDb();
  db.actions.set("action-1", {
    id: "action-1", owner_id: "owner-1", status: "queued",
    execution_token: null, attempt_count: 0, updated_at: "2026-12-03T00:00:00.000Z"
  });
  const first = await claimAction(db, "owner-1", "action-1", new Date("2026-12-03T01:00:00.000Z"));
  const second = await claimAction(db, "owner-1", "action-1", new Date("2026-12-03T01:00:01.000Z"));
  assert.ok(first);
  assert.equal(second, null);
});

test("accepts completion only from the worker holding the current lease", async () => {
  const db = new LeaseDb();
  db.actions.set("action-1", {
    id: "action-1", owner_id: "owner-1", status: "executing",
    execution_token: "current-lease", attempt_count: 1, updated_at: "2026-12-03T00:00:00.000Z"
  });
  const stale = await completeAction(db, "owner-1", "action-1", "old-lease", "completed", "stale", new Date("2026-12-03T01:00:00.000Z"));
  assert.equal(stale, null);
  const completed = await completeAction(db, "owner-1", "action-1", "current-lease", "completed", "verified result", new Date("2026-12-03T01:00:01.000Z"));
  assert.equal(completed.status, "completed");
  assert.equal(completed.result, "verified result");
  assert.equal(completed.execution_token, null);
});

test("requeues stale automatic actions but fails closed for stale approved external actions", async () => {
  const db = new LeaseDb();
  db.actions.set("stale", {
    id: "stale", owner_id: "owner-1", status: "executing",
    execution_token: "stale-token", attempt_count: 1, updated_at: "2026-12-03T00:00:00.000Z"
  });
  db.actions.set("stale-approved", {
    id: "stale-approved", owner_id: "owner-1", status: "executing",
    execution_token: "approved-token", decision: "requires_approval",
    kind: "send_whatsapp_message", attempt_count: 1, updated_at: "2026-12-03T00:00:00.000Z"
  });
  db.actions.set("fresh", {
    id: "fresh", owner_id: "owner-1", status: "executing",
    execution_token: "fresh-token", attempt_count: 1, updated_at: "2026-12-03T01:10:00.000Z"
  });
  const recovered = await recoverStaleActions(db, {
    now: new Date("2026-12-03T01:20:00.000Z"),
    leaseMilliseconds: 15 * 60 * 1000
  });
  assert.equal(recovered, 2);
  assert.equal(db.actions.get("stale").status, "queued");
  assert.equal(db.actions.get("stale").execution_token, null);
  assert.equal(db.actions.get("stale-approved").status, "failed");
  assert.equal(db.actions.get("stale-approved").execution_token, null);
  assert.match(db.actions.get("stale-approved").result, /delivery status is unknown/);
  assert.equal(db.actions.get("fresh").status, "executing");
});


test("saves live action progress only while the same tenant action lease is current", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async run() {
          calls.push({ sql, values });
          return { meta: { changes: 1 } };
        }
      };
    }
  };
  const progress = JSON.stringify({
    title: "Review tasks",
    status: "running",
    completed_steps: 1,
    total_steps: 2,
    steps: [{ index: 1, kind: "read_outlook_todo", summary: "Read tasks", status: "completed", result: { text: "One task." } }]
  });
  const saved = await saveActionProgress(db, "tenant-1", "action-1", "lease-1", progress, new Date("2026-12-05T17:00:00.000Z"));
  assert.equal(saved, true);
  assert.match(calls[0].sql, /owner_id = \?/);
  assert.match(calls[0].sql, /execution_token = \?/);
  assert.deepEqual(calls[0].values.slice(0, 4), [progress, "2026-12-05T17:00:00.000Z", "action-1", "tenant-1"]);
  assert.equal(calls[0].values[4], "lease-1");
});

test("does not overwrite progress after a workflow lease has been replaced", async () => {
  const db = { prepare: () => ({ bind() { return this; }, async run() { return { meta: { changes: 0 } }; } }) };
  const saved = await saveActionProgress(db, "tenant-1", "action-1", "stale-lease", "{}", new Date("2026-12-05T17:00:00.000Z"));
  assert.equal(saved, false);
});

test("claims only approved workspace tool actions when the requested kind matches", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async first() {
          calls.push({ sql, values });
          assert.match(sql, /status = 'approved'/);
          assert.match(sql, /decision = 'requires_approval'/);
          assert.match(sql, /kind = \?/);
          return { attempt_count: 1 };
        }
      };
    }
  };
  const lease = await claimApprovedAction(db, "owner-1", "action-1", new Date("2026-12-06T10:00:00.000Z"), "agent_tool_execution");
  assert.ok(lease.token);
  assert.equal(calls[0].values[4], "agent_tool_execution");
});
