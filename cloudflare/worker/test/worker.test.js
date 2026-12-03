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
    service: "melyqra-ai-cloud",
    status: "ok",
    mode: "cloudflare",
    version: "0.1.0"
  });
});
