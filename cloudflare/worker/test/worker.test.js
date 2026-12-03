import assert from "node:assert/strict";
import { test } from "node:test";

import { handleRequest } from "../src/index.js";
import { createAccessFixture } from "./helpers.js";

test("requires Cloudflare Access before serving the dashboard", async () => {
  let assetRequests = 0;
  const response = await handleRequest(
    new Request("https://agent.example.test/"),
    {
      ASSETS: {
        fetch: async () => {
          assetRequests += 1;
          return new Response("should not be served");
        }
      }
    }
  );

  assert.equal(response.status, 503);
  assert.equal(assetRequests, 0);
});

test("rejects a request without a signed Access assertion", async () => {
  const fixture = await createAccessFixture();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/health"),
    fixture.env,
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 401);
  assert.match((await response.json()).detail, /Authentication required/);
});

test("serves the existing /assets paths after validating Access", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  let servedPath = null;

  const response = await handleRequest(
    new Request("https://agent.example.test/assets/app.js", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    {
      ...fixture.env,
      ASSETS: {
        fetch: async (request) => {
          servedPath = new URL(request.url).pathname;
          return new Response("const app = true;");
        }
      }
    },
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 200);
  assert.equal(servedPath, "/app.js");
  assert.equal(await response.text(), "const app = true;");
});



class FakeStatement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.values = [];
  }

  bind(...values) {
    this.values = values;
    return this;
  }

  async all() {
    this.db.lastStatement = { sql: this.sql, values: this.values };
    return { results: [] };
  }
}

class FakeDatabase {
  constructor() {
    this.statements = [];
    this.batches = [];
    this.lastStatement = null;
  }

  prepare(sql) {
    const statement = new FakeStatement(this, sql);
    this.statements.push(statement);
    return statement;
  }

  async batch(statements) {
    this.batches.push(statements);
    return statements.map(() => ({ success: true, meta: { changes: 1 } }));
  }
}

test("scopes action reads to the authenticated Access subject", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new FakeDatabase();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/actions?limit=20", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, DB: db },
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
  assert.match(db.lastStatement.sql, /WHERE owner_id = \?/);
  assert.deepEqual(db.lastStatement.values, ["user-subject-123", 20]);
});

test("writes action and audit rows with the authenticated owner ID", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new FakeDatabase();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({
        kind: "send_message",
        summary: "Prepare customer reply",
        details: "Draft only"
      })
    }),
    { ...fixture.env, DB: db },
    { fetchImpl: fixture.fetchImpl }
  );

  const action = await response.json();
  assert.equal(response.status, 201);
  assert.equal(action.status, "pending_approval");
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 2);
  assert.equal(db.batches[0][0].values[1], "user-subject-123");
  assert.equal(db.batches[0][1].values[1], "user-subject-123");
  assert.match(db.batches[0][0].sql, /owner_id/);
  assert.match(db.batches[0][1].sql, /owner_id/);
});

test("allows a same-origin mutation after Access authentication", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new FakeDatabase();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({
        kind: "draft_reply",
        summary: "Draft a response",
        details: ""
      })
    }),
    { ...fixture.env, DB: db },
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 201);
  assert.equal((await response.json()).status, "queued");
});

test("rejects cross-origin state-changing requests even with an authenticated Access token", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/memories", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://attacker.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({ category: "fact", content: "Should not be stored" })
    }),
    fixture.env,
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 403);
  assert.match((await response.json()).detail, /Cross-origin request blocked/);
});

test("returns cloud mode from the authenticated health endpoint", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/health", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    fixture.env,
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    service: "megan-cloud",
    status: "ok",
    mode: "cloudflare",
    version: "0.2.0",
    ai_configured: false,
    model: "@cf/google/gemma-4-26b-a4b-it",
    task_execution_enabled: false
  });
});


class FakeChatStatement {
  constructor(db, sql) { this.db = db; this.sql = sql; this.values = []; }
  bind(...values) { this.values = values; return this; }
  async first() {
    this.db.reads.push({ sql: this.sql, values: this.values });
    if (this.sql.includes("FROM conversations")) {
      return this.db.conversations.has(this.values[0]) && this.values[1] === "user-subject-123"
        ? { id: this.values[0] } : null;
    }
    return null;
  }
  async all() {
    this.db.reads.push({ sql: this.sql, values: this.values });
    if (this.sql.includes("FROM conversation_messages")) return { results: this.db.history };
    if (this.sql.includes("FROM memories")) return { results: this.db.memories };
    return { results: [] };
  }
}
class FakeChatDatabase {
  constructor({ history = [], memories = [], conversations = [] } = {}) {
    this.history = history; this.memories = memories;
    this.conversations = new Set(conversations); this.reads = []; this.batches = [];
  }
  prepare(sql) { return new FakeChatStatement(this, sql); }
  async batch(statements) {
    this.batches.push(statements);
    return statements.map(() => ({ success: true, meta: { changes: 1 } }));
  }
}

test("serves an online-first Megan capability manifest without claiming connectors are live", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/capabilities", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    fixture.env,
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    name: "Megan",
    mode: "online-first",
    cloud_ai: false,
    task_planning: true,
    autonomous_execution: false,
    integrations: {
      web_research: "not_connected",
      gmail: "not_connected",
      google_calendar: "not_connected",
      slack: "not_connected"
    },
    local_companion: "deferred"
  });
});

test("answers authenticated cloud chat with Workers AI and owner-scoped conversation context", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new FakeChatDatabase({
    conversations: ["conversation-1"],
    history: [
      { role: "user", content: "I prefer concise answers." },
      { role: "assistant", content: "I will keep answers concise." }
    ],
    memories: [{ category: "Preference", content: "Prefers concise practical explanations." }]
  });
  let modelUsed = null;
  let modelMessages = null;
  const response = await handleRequest(
    new Request("https://agent.example.test/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({ conversation_id: "conversation-1", message: "Help me plan my day." })
    }),
    {
      ...fixture.env,
      DB: db,
      AI: { run: async (model, input) => {
        modelUsed = model; modelMessages = input.messages;
        return { response: "Let's list your top priorities first." };
      }}
    },
    { fetchImpl: fixture.fetchImpl }
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.conversation_id, "conversation-1");
  assert.equal(payload.reply, "Let's list your top priorities first.");
  assert.equal(modelUsed, "@cf/google/gemma-4-26b-a4b-it");
  assert.equal(modelMessages[1].content, "I prefer concise answers.");
  assert.match(modelMessages[0].content, /Prefers concise practical explanations/);
  assert.match(modelMessages[0].content, /do not have live web search/);
  assert.ok(db.reads.every((read) => read.values.includes("user-subject-123")));
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 3);
  assert.ok(db.batches[0].every((statement) => statement.values.includes("user-subject-123")));
});

test("fails cloud chat clearly when the Workers AI binding is absent", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({ message: "Hello Megan" })
    }),
    fixture.env,
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 503);
  assert.match((await response.json()).detail, /Workers AI binding is not configured/);
});

test("does not allow an owner to resume another owner's conversation", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new FakeChatDatabase();
  let modelCalled = false;
  const response = await handleRequest(
    new Request("https://agent.example.test/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({ conversation_id: "private-conversation", message: "Continue" })
    }),
    { ...fixture.env, DB: db, AI: { run: async () => {
      modelCalled = true; return { response: "Not allowed." };
    }}},
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 404);
  assert.equal(modelCalled, false);
});
