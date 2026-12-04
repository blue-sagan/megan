import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";
import { createAccessFixture } from "./helpers.js";

class ProviderDatabase {
  constructor() { this.batches = []; this.credentials = []; this.settings = null; }
  prepare(sql) {
    const db = this;
    return {
      sql, values: [],
      bind(...values) { this.values = values; return this; },
      async all() {
        if (sql.includes("tenant_provider_credentials")) return { results: db.credentials };
        return { results: [] };
      },
      async first() {
        if (sql.includes("tenant_ai_settings")) return db.settings;
        return null;
      },
      async run() { return { meta: { changes: 1 } }; }
    };
  }
  async batch(statements) {
    this.batches.push(statements.map(statement => ({ sql: statement.sql, values: statement.values })));
    return [];
  }
}

async function setup() {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new ProviderDatabase();
  const encryptionKey = crypto.getRandomValues(new Uint8Array(32));
  const env = { ...fixture.env, DB: db, MEGAN_PROVIDER_ENCRYPTION_KEY: Buffer.from(encryptionKey).toString("base64url") };
  const fetchImpl = async (url, init) => {
    if (String(url).includes("/cdn-cgi/access/certs")) return fixture.fetchImpl(url, init);
    assert.equal(String(url), "https://api.openai.com/v1/models");
    return Response.json({ data: [{ id: "gpt-4o-mini" }] });
  };
  return { token, db, env, fetchImpl };
}

test("stores a verified AI provider key encrypted and scoped to the signed-in tenant", async () => {
  const { token, db, env, fetchImpl } = await setup();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/ai/providers", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "https://agent.example.test", "Cf-Access-Jwt-Assertion": token },
      body: JSON.stringify({ provider: "openai", api_key: "sk-private-test-key", model: "gpt-4o-mini" })
    }),
    env,
    { fetchImpl }
  );
  const payload = await response.json();
  assert.equal(response.status, 201);
  assert.equal(payload.connected, true);
  assert.equal(payload.provider, "openai");
  assert.equal(JSON.stringify(payload).includes("sk-private-test-key"), false);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0][0].values[0], "user-subject-123");
  assert.notEqual(db.batches[0][0].values[2], "sk-private-test-key");
  assert.equal(db.batches[0][1].values[0], "user-subject-123");
});

test("lists only the current tenant's connected model providers", async () => {
  const { token, db, env, fetchImpl } = await setup();
  db.credentials = [{ provider: "openai" }];
  db.settings = { provider: "openai", model: "gpt-4o-mini" };
  const response = await handleRequest(
    new Request("https://agent.example.test/api/ai/providers", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    env,
    { fetchImpl }
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.active_provider, "openai");
  assert.equal(payload.providers.find(provider => provider.id === "openai").connected, true);
  assert.equal(payload.providers.find(provider => provider.id === "anthropic").connected, false);
});

test("rejects arbitrary provider IDs before making any outbound request", async () => {
  const { token, db, env } = await setup();
  let outbound = false;
  const response = await handleRequest(
    new Request("https://agent.example.test/api/ai/providers", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "https://agent.example.test", "Cf-Access-Jwt-Assertion": token },
      body: JSON.stringify({ provider: "https://attacker.example", api_key: "key" })
    }),
    env,
    { fetchImpl: async () => { outbound = true; return Response.json({}); } }
  );
  assert.equal(response.status, 422);
  assert.equal(outbound, false);
  assert.equal(db.batches.length, 0);
});
