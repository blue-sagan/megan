import assert from "node:assert/strict";
import { test } from "node:test";

import worker, { handleRequest } from "../src/index.js";
import { createAccessFixture } from "./helpers.js";

class ResearchStatement {
  constructor(db, sql) { this.db = db; this.sql = sql; this.values = []; }
  bind(...values) { this.values = values; return this; }

  async first() {
    if (this.sql.includes("SET status = 'executing'")) {
      const [token, updatedAt, id, ownerId] = this.values;
      if (!this.db.action || this.db.action.id !== id || this.db.action.owner_id !== ownerId || this.db.action.status !== "queued") {
        return null;
      }
      this.db.action.status = "executing";
      this.db.action.execution_token = token;
      this.db.action.attempt_count += 1;
      this.db.action.updated_at = updatedAt;
      return { id, attempt_count: this.db.action.attempt_count };
    }

    if (this.sql.includes("SET status = ?, result = ?")) {
      const [status, result, updatedAt, id, ownerId, token] = this.values;
      if (!this.db.action || this.db.action.id !== id || this.db.action.owner_id !== ownerId || this.db.action.status !== "executing" || this.db.action.execution_token !== token) {
        return null;
      }
      Object.assign(this.db.action, { status, result, updated_at: updatedAt, execution_token: null });
      return { ...this.db.action };
    }

    if (this.sql.includes("SELECT id, kind, summary")) {
      const [id, ownerId] = this.values;
      return this.db.action?.id === id && this.db.action?.owner_id === ownerId
        ? { ...this.db.action }
        : null;
    }

    return null;
  }

  async run() {
    if (this.sql.includes("SET status = CASE WHEN decision = 'requires_approval' THEN 'failed' ELSE 'queued' END")) {
      const [updatedAt, cutoff] = this.values;
      if (this.db.action?.status === "executing" && this.db.action.updated_at < cutoff) {
        const status = this.db.action.decision === "requires_approval" ? "failed" : "queued";
        const result = status === "failed"
          ? JSON.stringify({ error: "Execution timed out; delivery status is unknown. Check the WhatsApp conversation before sending again." })
          : this.db.action.result;
        Object.assign(this.db.action, { status, result, execution_token: null, updated_at: updatedAt });
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    return { success: true, meta: { changes: 1 } };
  }

  async all() {
    if (this.sql.includes("FROM actions") && this.sql.includes("status = 'queued'")) {
      return { results: this.db.action?.status === "queued" && this.db.action?.decision === "auto"
        ? [{ ...this.db.action }] : [] };
    }
    return { results: [] };
  }
}

class ResearchDatabase {
  constructor() {
    this.action = null;
    this.statements = [];
    this.batchCalls = [];
  }

  prepare(sql) {
    const statement = new ResearchStatement(this, sql);
    this.statements.push(statement);
    return statement;
  }

  async batch(statements) {
    this.batchCalls.push(statements);
    const insert = statements.find(statement => statement.sql.includes("INSERT INTO actions"));
    if (insert) {
      const [id, owner_id, kind, summary, details, payload_json, status, decision, created_at, updated_at] = insert.values;
      this.action = {
        id, owner_id, kind, summary, details, payload_json,
        status, decision, created_at, updated_at, result: null,
        execution_token: null, attempt_count: 0
      };
    }
    return statements.map(() => ({ success: true, meta: { changes: 1 } }));
  }
}

async function createAuthenticatedTask({ kind, ai, fetchImpl, db = new ResearchDatabase(), payload }) {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({
        kind,
        summary: "Research online task automation",
        details: "Prefer reliable current information.",
        ...(payload ? { payload } : {})
      })
    }),
    {
      ...fixture.env,
      DB: db,
      ...(ai ? { AI: ai } : {})
    },
    { fetchImpl: fixture.fetchImpl, researchFetchImpl: fetchImpl }
  );

  return { response, db };
}

test("automatically executes read-only web research and saves the result under the authenticated owner", async () => {
  let aiCalled = false;
  let searchCalled = false;
  const { response, db } = await createAuthenticatedTask({
    kind: "research_web",
    ai: {
      run: async (_model, input) => {
        aiCalled = true;
        assert.match(input.messages[1].content, /https:\/\/example.com\/source/);
        return { response: "Research summary. Source: https://example.com/source" };
      }
    },
    fetchImpl: async () => {
      searchCalled = true;
      return new Response(
        '<a class="result__a" href="https://example.com/source">Source</a><a class="result__snippet">A source snippet.</a>',
        { status: 200 }
      );
    }
  });

  const action = await response.json();
  assert.equal(response.status, 201);
  assert.equal(aiCalled, true);
  assert.equal(searchCalled, true);
  assert.equal(action.status, "completed");
  assert.equal(action.decision, "auto");
  const stored = JSON.parse(action.result);
  assert.match(stored.text, /Research summary/);
  assert.equal(stored.sources[0].url, "https://example.com/source");
  assert.equal(db.action.owner_id, "user-subject-123");
  assert.equal(db.action.status, "completed");
  assert.match(db.statements.find(s => s.sql.includes("SET status = 'executing'")).sql, /owner_id = \?/);
  assert.match(db.statements.find(s => s.sql.includes("SET status = ?, result = ?")).sql, /owner_id = \?/);
});

test("does not execute external actions even when the AI binding exists", async () => {
  let aiCalled = false;
  let searchCalled = false;
  const { response, db } = await createAuthenticatedTask({
    kind: "send_message",
    ai: { run: async () => { aiCalled = true; return { response: "sent" }; } },
    fetchImpl: async () => { searchCalled = true; return new Response("", { status: 200 }); }
  });

  const action = await response.json();
  assert.equal(response.status, 201);
  assert.equal(action.status, "pending_approval");
  assert.equal(aiCalled, false);
  assert.equal(searchCalled, false);
  assert.equal(db.action.status, "pending_approval");
});

test("leaves read-only preparation queued when Workers AI is not configured", async () => {
  const { response, db } = await createAuthenticatedTask({
    kind: "research_web",
    fetchImpl: async () => { throw new Error("Should not fetch without AI"); }
  });

  const action = await response.json();
  assert.equal(response.status, 201);
  assert.equal(action.status, "queued");
  assert.equal(db.action.status, "queued");
});

test("marks a read-only research task failed when search has no usable sources", async () => {
  const { response, db } = await createAuthenticatedTask({
    kind: "research_web",
    ai: { run: async () => { throw new Error("AI must not run without sources"); } },
    fetchImpl: async () => new Response("<html><body>No results</body></html>", { status: 200 })
  });

  const action = await response.json();
  assert.equal(response.status, 201);
  assert.equal(action.status, "queued");
  assert.match(JSON.parse(action.result).error, /No usable search results/);
  assert.equal(JSON.parse(action.result).retryable, true);
  assert.equal(db.action.status, "queued");
  assert.equal(db.action.attempt_count, 1);
});


test("scheduled recovery retries a transient preparation failure and completes the queued task", async () => {
  let calls = 0;
  const { response, db } = await createAuthenticatedTask({
    kind: "prepare_form",
    ai: {
      run: async () => {
        calls += 1;
        if (calls === 1) throw new Error("temporary model failure");
        return { response: "Prepared form draft is ready for review." };
      }
    },
    fetchImpl: async () => new Response("", { status: 200 })
  });
  const firstResult = await response.json();
  assert.equal(response.status, 201);
  assert.equal(firstResult.status, "queued");
  assert.equal(db.action.attempt_count, 1);

  let scheduledWork;
  worker.scheduled({}, {
    DB: db,
    AI: {
      run: async () => {
        calls += 1;
        return { response: "Prepared form draft is ready for review." };
      }
    }
  }, {
    waitUntil(promise) { scheduledWork = promise; }
  });
  await scheduledWork;

  assert.equal(calls, 2);
  assert.equal(db.action.status, "completed");
  assert.equal(db.action.attempt_count, 2);
  assert.equal(JSON.parse(db.action.result).text, "Prepared form draft is ready for review.");
});


test("stores WhatsApp sends as tenant-owned pending approvals with the exact reviewed payload", async () => {
  const { response, db } = await createAuthenticatedTask({
    kind: "send_whatsapp_message",
    payload: { to: "+254712345678", text: "Your booking is confirmed." }
  });
  const action = await response.json();
  assert.equal(response.status, 201);
  assert.equal(action.status, "pending_approval");
  assert.equal(action.decision, "requires_approval");
  assert.deepEqual(action.payload, { to: "254712345678", text: "Your booking is confirmed." });
  assert.equal(db.action.owner_id, "user-subject-123");
});

test("rejects invalid WhatsApp recipients and message bodies before creating an action", async () => {
  const { response, db } = await createAuthenticatedTask({
    kind: "send_whatsapp_message",
    payload: { to: "not-a-phone-number", text: "Hello" }
  });
  assert.equal(response.status, 422);
  assert.equal(db.action, null);
});


test("stores Windows app launches as tenant-owned pending approvals using a strict allowlist", async () => {
  const { response, db } = await createAuthenticatedTask({
    kind: "launch_app",
    payload: { app_id: "notepad", command: "powershell.exe -Command whoami" }
  });
  const action = await response.json();
  assert.equal(response.status, 201);
  assert.equal(action.status, "pending_approval");
  assert.equal(action.decision, "requires_approval");
  assert.deepEqual(action.payload, { app_id: "notepad" });
  assert.equal(db.action.owner_id, "user-subject-123");
});

test("rejects arbitrary shell commands and unknown Windows apps before creating an action", async () => {
  const { response, db } = await createAuthenticatedTask({
    kind: "launch_app",
    payload: { app_id: "powershell", command: "whoami" }
  });
  assert.equal(response.status, 422);
  assert.equal(db.action, null);
});
