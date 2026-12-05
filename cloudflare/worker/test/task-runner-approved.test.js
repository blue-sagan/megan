import assert from "node:assert/strict";
import { test } from "node:test";
import { claimApprovedAction, completeAction, recoverStaleActions } from "../src/task-runner.js";

class ActionDb {
  constructor() { this.action = null; this.sql = []; }
  prepare(sql) {
    const db = this;
    return {
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() {
        db.sql.push({ sql, values: this.values });
        const [token, updatedAt, actionId, ownerId] = this.values;
        if (sql.includes("UPDATE actions") && sql.includes("status = 'executing'")) {
          if (!db.action || db.action.id !== actionId || db.action.owner_id !== ownerId ||
              db.action.status !== "approved" || db.action.decision !== "requires_approval" ||
              db.action.kind !== "send_whatsapp_message") return null;
          db.action.status = "executing";
          db.action.execution_token = token;
          db.action.attempt_count += 1;
          db.action.updated_at = updatedAt;
          return { id: actionId, attempt_count: db.action.attempt_count };
        }
        return null;
      },
      async run() {
        db.sql.push({ sql, values: this.values });
        return { meta: { changes: 1 } };
      }
    };
  }
}

test("only claims a WhatsApp action after an explicit approval and only once", async () => {
  const db = new ActionDb();
  db.action = {
    id: "action-one", owner_id: "workspace-one", kind: "send_whatsapp_message",
    decision: "requires_approval", status: "approved", attempt_count: 0
  };
  const claim = await claimApprovedAction(db, "workspace-one", "action-one", new Date("2026-12-05T10:00:00Z"));
  assert.ok(claim?.token);
  assert.equal(claim.attemptCount, 1);
  assert.equal(db.action.status, "executing");
  assert.equal(await claimApprovedAction(db, "workspace-one", "action-one"), null);
  assert.equal(await claimApprovedAction(db, "workspace-two", "action-one"), null);
});

test("does not claim an automatic action or a non-WhatsApp action through the approval executor", async () => {
  const db = new ActionDb();
  db.action = {
    id: "action-two", owner_id: "workspace-one", kind: "prepare_form",
    decision: "requires_approval", status: "approved", attempt_count: 0
  };
  assert.equal(await claimApprovedAction(db, "workspace-one", "action-two"), null);
  db.action.kind = "send_whatsapp_message";
  db.action.decision = "auto";
  assert.equal(await claimApprovedAction(db, "workspace-one", "action-two"), null);
});

test("completes an approved WhatsApp action only with the claimed lease token", async () => {
  let captured;
  const db = {
    prepare(sql) {
      return {
        bind(...values) { this.values = values; return this; },
        async first() { captured = { sql, values: this.values }; return { id: this.values[3], status: this.values[0] }; }
      };
    }
  };
  const result = await completeAction(db, "workspace-one", "action-three", "lease-token", "completed", '{"message_id":"wamid"}');
  assert.equal(result.status, "completed");
  assert.match(captured.sql, /execution_token = \?/);
  assert.equal(captured.values[5], "lease-token");
});

test("stale approved executions fail closed instead of being automatically retried", async () => {
  let captured;
  const db = {
    prepare(sql) {
      return {
        bind(...values) { this.values = values; return this; },
        async run() { captured = { sql, values: this.values }; return { meta: { changes: 1 } }; }
      };
    }
  };
  const count = await recoverStaleActions(db, { now: new Date("2026-12-05T12:00:00Z") });
  assert.equal(count, 1);
  assert.match(captured.sql, /CASE WHEN decision = 'requires_approval' THEN 'failed' ELSE 'queued' END/);
  assert.match(captured.sql, /delivery status is unknown/);
  assert.match(captured.sql, /execution_agent_id = NULL/);
});
