import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { handleRequest } from "../src/index.js";
import { createAccessFixture } from "./helpers.js";

test("serves the public landing page without authentication", async () => {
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

  assert.equal(response.status, 200);
  assert.equal(assetRequests, 1);
});

test("retires the separate login URL by returning visitors to the public landing page", async () => {
  const response = await handleRequest(
    new Request("https://megan.melyqratech.site/login"),
    { ASSETS: { fetch: async () => new Response("landing") } }
  );
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), "https://megan.melyqratech.site/");
});

test("sends unauthenticated dashboard visits straight to Google OAuth", async () => {
  let insertedState = null;
  const response = await handleRequest(
    new Request("https://megan.melyqratech.site/app"),
    {
      DB: { prepare: (sql) => ({ bind: (...values) => ({ run: async () => { insertedState = { sql, values }; } }) }) },
      GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "test-secret"
    }
  );
  assert.equal(response.status, 302);
  const destination = new URL(response.headers.get("Location"));
  assert.equal(destination.origin, "https://accounts.google.com");
  assert.equal(destination.pathname, "/o/oauth2/v2/auth");
  assert.equal(destination.searchParams.get("client_id"), "test-client.apps.googleusercontent.com");
  assert.ok(destination.searchParams.get("state"));
  assert.ok(insertedState?.sql.includes("m3gan_login_states"));
});

test("landing page launch actions start Google OAuth without a separate login screen", async () => {
  const html = await readFile(new URL("../../../apps/web/landing.html", import.meta.url), "utf8");
  assert.match(html, /href="\/auth\/google"/);
  assert.doesNotMatch(html, /href="\/app"/);
});


test("serves the legacy /landing route as the public landing page", async () => {
  let servedPath = null;
  const response = await handleRequest(
    new Request("https://megan.melyqratech.site/landing"),
    { ASSETS: { fetch: async (request) => { servedPath = new URL(request.url).pathname; return new Response("<h1>M3GAN</h1>", { headers: { "Content-Type": "text/html" } }); } } }
  );
  assert.equal(response.status, 200);
  assert.equal(servedPath, "/landing.html");
  assert.match(await response.text(), /M3GAN/);
});

test("serves dashboard JavaScript assets without requiring an application session", async () => {
  let servedPath = null;
  const response = await handleRequest(
    new Request("https://megan.melyqratech.site/assets/app.js"),
    { ASSETS: { fetch: async (request) => { servedPath = new URL(request.url).pathname; return new Response("window.meganAppLoaded = true;", { headers: { "Content-Type": "text/javascript" } }); } } }
  );
  assert.equal(response.status, 200);
  assert.equal(servedPath, "/app.js");
  assert.match(response.headers.get("Content-Type"), /javascript/);
  assert.match(await response.text(), /meganAppLoaded/);
});

test("recovers a valid Google session when an expired duplicate session cookie is also present", async () => {
  let sessionLookups = 0;
  const response = await handleRequest(
    new Request("https://megan.melyqratech.site/app", {
      headers: { Cookie: "__Host-m3gan_session=expired; __Host-m3gan_session=valid", "Cf-Access-Jwt-Assertion": "obsolete-access-token" }
    }),
    {
      DB: { prepare: () => ({ bind: () => ({ first: async () => {
        sessionLookups += 1;
        return sessionLookups === 1 ? null : { owner_id: "google:owner", email: "owner@example.com" };
      } }) }) },
      ASSETS: { fetch: async () => new Response("dashboard") }
    }
  );
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "dashboard");
  assert.equal(sessionLookups, 2);
});



test("does not bypass Access for mutations to the public login path", async () => {
  const fixture = await createAccessFixture();
  const response = await handleRequest(
    new Request("https://agent.example.test/login", {
      method: "POST",
      headers: { "Origin": "https://agent.example.test" }
    }),
    fixture.env,
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 401);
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

  async first() {
    this.db.lastStatement = { sql: this.sql, values: this.values };
    return null;
  }

  async run() {
    this.db.lastStatement = { sql: this.sql, values: this.values };
    return { meta: { changes: 1 } };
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
    {
      ...fixture.env,
      DB: { prepare: () => ({ bind() { return this; }, async first() { return null; } }) }
    },
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    service: "megan-cloud",
    status: "ok",
    mode: "cloudflare",
    version: "0.4.0",
    ai_configured: false,
    preparation_execution_enabled: false,
    model: "@cf/google/gemma-4-26b-a4b-it",
    provider: "workers_ai",
    fallback_model: null,
    task_execution_enabled: false
  });
});


class FakeChatStatement {
  constructor(db, sql) { this.db = db; this.sql = sql; this.values = []; }
  bind(...values) { this.values = values; return this; }
  async first() {
    this.db.reads.push({ sql: this.sql, values: this.values });
    if (this.sql.includes("INSERT INTO ai_usage_minute")) return { request_count: 1 };
    if (this.sql.includes("INSERT INTO ai_usage_daily")) return { request_count: 1 };
    if (this.sql.includes("SELECT request_count, input_characters, output_characters")) {
      return this.db.usage.get(this.values[0] + ":" + this.values[1]) || null;
    }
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
  async run() {
    this.db.reads.push({ sql: this.sql, values: this.values });
    return { meta: { changes: 1 } };
  }
}
class FakeChatDatabase {
  constructor({ history = [], memories = [], conversations = [] } = {}) {
    this.history = history; this.memories = memories;
    this.conversations = new Set(conversations); this.reads = []; this.batches = [];
    this.usage = new Map();
  }
  prepare(sql) { return new FakeChatStatement(this, sql); }
  async batch(statements) {
    this.batches.push(statements);
    return statements.map(() => ({ success: true, meta: { changes: 1 } }));
  }
}

test("exposes Cloud Browser availability without requiring a Windows companion", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/browser/status", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, BROWSER: { quickAction: async () => new Response("{}") } },
    { fetchImpl: fixture.fetchImpl }
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.available, true);
  assert.equal(payload.provider, "cloudflare_browser_run");
  assert.equal(payload.mode, "read_only");
  assert.equal(payload.requires_windows_companion, false);
});

test("inspects a public webpage through Browser Run only for an authenticated workspace", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  let visitedUrl = null;
  const response = await handleRequest(
    new Request("https://agent.example.test/api/browser/inspect", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json", "Origin": "https://agent.example.test" },
      body: JSON.stringify({ url: "https://example.com/article#section" })
    }),
    {
      ...fixture.env,
      BROWSER: {
        quickAction: async (action, options) => {
          visitedUrl = options.url;
          assert.equal(action, "markdown");
          return new Response(JSON.stringify({ success: true, result: "# Example\n\nPublic content" }), {
            headers: { "Content-Type": "application/json" }
          });
        }
      }
    },
    { fetchImpl: fixture.fetchImpl }
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(visitedUrl, "https://example.com/article");
  assert.equal(payload.markdown, "# Example\n\nPublic content");
  assert.equal(payload.untrusted_content, true);
  assert.equal(payload.mode, "read_only");
});

test("rejects unsafe browser destinations before launching Browser Run", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  let browserCalls = 0;
  const response = await handleRequest(
    new Request("https://agent.example.test/api/browser/inspect", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json", "Origin": "https://agent.example.test" },
      body: JSON.stringify({ url: "http://127.0.0.1/" })
    }),
    {
      ...fixture.env,
      BROWSER: { quickAction: async () => { browserCalls += 1; return new Response("{}"); } }
    },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 422);
  assert.equal(browserCalls, 0);
});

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
    voice: { wake_phrase: "Hey Megan", speech_recognition: "cloudflare_workers_ai_whisper", speech_synthesis: "browser_dependent", requires_user_activation: true },
    personalities: ["balanced", "friendly", "concise", "professional", "coach", "creative"],
    autonomous_execution: false,
    bounded_autonomous_execution: false,
    preparation_execution: false,
    workflow_execution: "not_configured",
    integrations: {
      web_research: "not_configured",
      websites_apis: "not_configured",
      gmail: "not_connected",
      google_calendar: "not_connected",
      google_drive: "not_connected",
      github: "not_connected",
      cloudflare: "not_connected",
      supabase: "not_connected",
      outlook: "not_connected",
      outlook_tasks: "not_connected",
      outlook_contacts: "not_connected",
      whatsapp: "not_connected",
      slack: "not_connected"
    },
    local_companion: "deferred",
    windows_companion: "deferred"
  });
});

test("returns AI usage quotas only for the authenticated owner", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new FakeChatDatabase();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/usage", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, DB: db },
    { fetchImpl: fixture.fetchImpl }
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.requests_today, 0);
  assert.equal(payload.daily_limit, 500);
  assert.equal(payload.remaining_today, 500);
  assert.ok(db.reads.some(read =>
    read.sql.includes("FROM ai_usage_daily") &&
    read.values[0] === "user-subject-123"
  ));
});

test("answers authenticated cloud chat with Workers AI and owner-scoped conversation context", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new FakeChatDatabase({
    conversations: ["conversation-1"],
    history: [
      { role: "assistant", content: "I will keep answers concise." },
      { role: "user", content: "I prefer concise answers." }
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
      body: JSON.stringify({ conversation_id: "conversation-1", message: "Help me plan my day.", personality: "friendly" })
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
  assert.equal(payload.agent.id, "planner");
  assert.equal(payload.fallback_used, false);
  assert.equal(modelUsed, "@cf/google/gemma-4-26b-a4b-it");
  assert.equal(modelMessages[1].content, "I prefer concise answers.");
  assert.match(modelMessages[0].content, /Prefers concise practical explanations/);
  assert.match(modelMessages[0].content, /warm, friendly and encouraging tone/);
  assert.match(modelMessages[0].content, /chat itself does not browse the web/);
  assert.ok(db.reads.every((read) => read.values.includes("user-subject-123")));
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 3);
  assert.ok(db.batches[0].every((statement) => statement.values.includes("user-subject-123")));
});

test("falls back to the configured backup brain when the primary chat model fails", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new FakeChatDatabase({ conversations: ["conversation-backup"] });
  const models = [];
  const response = await handleRequest(
    new Request("https://agent.example.test/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({ conversation_id: "conversation-backup", message: "Explain this error and debug the code." })
    }),
    {
      ...fixture.env,
      DB: db,
      MEGAN_AI_FALLBACK_MODEL: "@cf/mistralai/mistral-small-3.1-24b-instruct",
      AI: { run: async (model) => {
        models.push(model);
        if (model === "@cf/google/gemma-4-26b-a4b-it") throw new Error("primary unavailable");
        return { response: "Backup brain is responding." };
      }}
    },
    { fetchImpl: fixture.fetchImpl }
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.reply, "Backup brain is responding.");
  assert.equal(payload.model, "@cf/mistralai/mistral-small-3.1-24b-instruct");
  assert.equal(payload.fallback_used, true);
  assert.equal(payload.agent.id, "engineering");
  assert.deepEqual(models, [
    "@cf/google/gemma-4-26b-a4b-it",
    "@cf/mistralai/mistral-small-3.1-24b-instruct"
  ]);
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
    { ...fixture.env, DB: new FakeChatDatabase() },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 503);
  assert.match((await response.json()).detail, /No AI model is connected/);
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


test("executes a research preparation task and persists its cited result", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  let aiCalled = false;
  let searchCalled = false;
  const statements = [];
  const action = {
    id: "task-123",
    owner_id: "user-subject-123",
    kind: "research_web",
    summary: "Research online task automation",
    details: "Prefer reliable sources.",
    payload_json: "{}",
    status: "queued",
    decision: "auto",
    created_at: "2026-12-03T00:00:00.000Z",
    updated_at: "2026-12-03T00:00:00.000Z",
    result: null
  };
  class Statement {
    constructor(sql) { this.sql = sql; this.values = []; }
    bind(...values) { this.values = values; return this; }
    async first() {
      statements.push({ sql: this.sql, values: this.values });
      if (this.sql.includes("SET status = 'executing'")) {
        action.status = "executing";
        return { id: action.id };
      }
      if (this.sql.includes("SET status = ?, result = ?")) {
        action.status = this.values[0];
        action.result = this.values[1];
        action.updated_at = this.values[2];
        return { ...action };
      }
      return null;
    }
    async all() { return { results: [] }; }
  }
  const db = {
    prepare: sql => new Statement(sql),
    batch: async batches => {
      assert.equal(batches.length, 2);
      return batches.map(() => ({ success: true, meta: { changes: 1 } }));
    }
  };
  const response = await handleRequest(
    new Request("https://agent.example.test/api/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({
        kind: "research_web",
        summary: action.summary,
        details: action.details
      })
    }),
    {
      ...fixture.env,
      DB: db,
      AI: { run: async (_model, input) => {
        aiCalled = true;
        assert.match(input.messages[1].content, /https:\/\/example.com\/source/);
        return { response: "Research summary. Source: https://example.com/source" };
      }}
    },
    {
      fetchImpl: fixture.fetchImpl,
      researchFetchImpl: async () => {
        searchCalled = true;
        return new Response(
          '<a class="result__a" href="https://example.com/source">Source</a><a class="result__snippet">A source snippet.</a>',
          { status: 200 }
        );
      }
    }
  );

  const payload = await response.json();
  assert.equal(response.status, 201);
  assert.equal(aiCalled, true);
  assert.equal(searchCalled, true);
  assert.equal(payload.status, "completed");
  assert.equal(payload.decision, "auto");
  assert.match(JSON.parse(payload.result).text, /Research summary/);
  assert.equal(JSON.parse(payload.result).sources[0].url, "https://example.com/source");
  assert.ok(statements.every(statement => statement.values.includes("user-subject-123")));
});

test("does not run external message actions automatically", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  let aiCalled = false;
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
        summary: "Send customer message",
        details: "Must remain approval-gated"
      })
    }),
    {
      ...fixture.env,
      DB: db,
      AI: { run: async () => { aiCalled = true; return { response: "sent" }; } }
    },
    { fetchImpl: fixture.fetchImpl }
  );

  const action = await response.json();
  assert.equal(response.status, 201);
  assert.equal(action.status, "pending_approval");
  assert.equal(aiCalled, false);
});

test("exposes the specialist agent registry without granting tool execution", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/agents", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    fixture.env,
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.routing, "keyword-assisted");
  assert.equal(payload.external_tools_enabled, false);
  assert.ok(payload.agents.some(agent => agent.id === "engineering"));
  assert.ok(payload.agents.every(agent => agent.tools.length === 0));
});


test("serves the public M3GAN logo used by the landing page", async () => {
  let servedPath = null;
  const response = await handleRequest(
    new Request("https://agent.example.test/m3gan-logo.svg"),
    {
      ASSETS: {
        fetch: async (request) => {
          servedPath = new URL(request.url).pathname;
          return new Response("<svg></svg>", { headers: { "Content-Type": "image/svg+xml" } });
        }
      }
    }
  );
  assert.equal(response.status, 200);
  assert.equal(servedPath, "/m3gan-logo.svg");
});


test("logout revokes the individual Google session cookie and clears it", async () => {
  let deletedTokenHash = null;
  const response = await handleRequest(
    new Request("https://megan.melyqratech.site/auth/logout", {
      headers: { Cookie: "__Host-m3gan_session=valid-session-token" }
    }),
    { DB: { prepare: () => ({ bind: (...values) => ({ run: async () => { deletedTokenHash = values[0]; } }) }) } }
  );
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), "/");
  assert.ok(typeof deletedTokenHash === "string" && deletedTokenHash.length > 20);
  assert.equal(response.headers.get("Set-Cookie").includes("Max-Age=0"), true);
});


test("processes the Google login callback even if Cloudflare adds an Access assertion header", async () => {
  const db = {
    prepare: (sql) => ({
      bind: () => ({
        first: async () => sql.includes("SELECT state_hash FROM m3gan_login_states")
          ? { state_hash: "known-login-state" }
          : null
      })
    })
  };
  const response = await handleRequest(
    new Request("https://megan.melyqratech.site/api/integrations/google/callback?state=known&code=known", {
      headers: { "Cf-Access-Jwt-Assertion": "stale-access-assertion" }
    }),
    { DB: db }
  );
  assert.equal(response.status, 400);
  assert.match(await response.text(), /Google login state expired/);
});


test("workspace tool capability endpoint reports private storage and no Windows requirement", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/tools", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, FILES: { get() {}, list() {}, put() {} }, AI: { run() {} } },
    { fetchImpl: fixture.fetchImpl }
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.storage.available, true);
  assert.equal(payload.windows_companion_required, false);
  assert.equal(payload.tools.find(tool => tool.id === "image_generation").available, true);
  assert.equal(payload.tools.find(tool => tool.id === "code_execution").available, false);
});

test("workspace file list and read routes are authenticated and tenant-scoped", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const files = {
    async list({ prefix }) {
      return { objects: [
        { key: prefix + "notes.txt", size: 5 },
        { key: "other-tenant/secret.txt", size: 6 }
      ] };
    },
    async get(key) {
      assert.equal(key, "user-subject-123/notes.txt");
      return { size: 5, httpMetadata: { contentType: "text/plain" }, text: async () => "hello" };
    }
  };
  const listResponse = await handleRequest(
    new Request("https://agent.example.test/api/workspace/files", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, FILES: files },
    { fetchImpl: fixture.fetchImpl }
  );
  const listing = await listResponse.json();
  assert.equal(listResponse.status, 200);
  assert.deepEqual(listing.files.map(file => file.path), ["notes.txt"]);

  const readResponse = await handleRequest(
    new Request("https://agent.example.test/api/workspace/files/read?path=notes.txt", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, FILES: files },
    { fetchImpl: fixture.fetchImpl }
  );
  const read = await readResponse.json();
  assert.equal(readResponse.status, 200);
  assert.equal(read.content, "hello");
});

test("workspace file routes reject unauthenticated access", async () => {
  const fixture = await createAccessFixture();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/workspace/files"),
    { ...fixture.env, FILES: { async list() { return { objects: [] }; } } },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 401);
});

test("image understanding route calls Workers AI for an authenticated user image", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  let calledModel = "";
  const response = await handleRequest(
    new Request("https://agent.example.test/api/tools/view-image", {
      method: "POST",
      headers: {
        "Cf-Access-Jwt-Assertion": token,
        "Origin": "https://agent.example.test",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ image_base64: "aGVsbG8=", mime_type: "image/jpeg", prompt: "Describe the image" })
    }),
    {
      ...fixture.env,
      AI: { run: async model => { calledModel = model; return { answer: "A simple test image." }; } }
    },
    { fetchImpl: fixture.fetchImpl }
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(calledModel, "@cf/moondream/moondream3.1-9B-A2B");
  assert.equal(payload.description, "A simple test image.");
});


test("workspace uploads use the authenticated owner prefix and never overwrite files", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const form = new FormData();
  form.append("file", new Blob(["hello upload"], { type: "text/plain" }), "hello.txt");
  let storedKey = "";
  const response = await handleRequest(
    new Request("https://agent.example.test/api/workspace/files/upload", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://agent.example.test" },
      body: form
    }),
    {
      ...fixture.env,
      FILES: {
        async put(key, value, options) {
          storedKey = key;
          assert.equal(options.onlyIf.etagDoesNotMatch, "*");
          assert.equal(options.httpMetadata.contentType, "text/plain");
          assert.equal(new TextDecoder().decode(value), "hello upload");
          return { etag: "new-etag" };
        }
      }
    },
    { fetchImpl: fixture.fetchImpl }
  );
  const payload = await response.json();
  assert.equal(response.status, 201);
  assert.equal(storedKey, "user-subject-123/uploads/hello.txt");
  assert.equal(payload.path, "uploads/hello.txt");
  assert.equal(payload.uploaded, true);
});

test("workspace file downloads are private, attachment-only and owner-scoped", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/workspace/files/download?path=uploads%2Freport.pdf", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    {
      ...fixture.env,
      FILES: {
        async get(key) {
          assert.equal(key, "user-subject-123/uploads/report.pdf");
          return {
            body: new Response("private pdf content").body,
            size: 19,
            httpMetadata: { contentType: "application/pdf" }
          };
        }
      }
    },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(response.headers.get("Content-Disposition"), /attachment/);
  assert.equal(await response.text(), "private pdf content");
});

test("workspace upload endpoint rejects unauthenticated requests", async () => {
  const fixture = await createAccessFixture();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/workspace/files/upload", {
      method: "POST",
      headers: { Origin: "https://agent.example.test" },
      body: new FormData()
    }),
    { ...fixture.env, FILES: { async put() {} } },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 401);
});
