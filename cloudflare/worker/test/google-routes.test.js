import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";
import { createAccessFixture } from "./helpers.js";

class ConnectionDb {
  constructor() { this.calls = []; }
  prepare(sql) {
    return {
      bind: (...values) => ({
        first: async () => { this.calls.push({ sql, values }); return null; },
        run: async () => { this.calls.push({ sql, values }); return { success: true, meta: { changes: 1 } }; }
      })
    };
  }
}

test("Google OAuth start fails closed until server-side credentials are configured", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/connections/google/start", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, DB: new ConnectionDb() },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 503);
  assert.match((await response.json()).detail, /GOOGLE_CLIENT_ID/);
});

test("Google connection status is owner-scoped and returns no token fields", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new ConnectionDb();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/connections/google", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, DB: db },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    provider: "google",
    connected: false,
    services: { gmail: false, calendar: false }
  });
  assert.deepEqual(db.calls[0].values, ["user-subject-123"]);
});

test("Gmail endpoint refuses access when no Google account is connected", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/google/gmail/messages", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    {
      ...fixture.env,
      DB: new ConnectionDb(),
      GOOGLE_CLIENT_ID: "client-id",
      GOOGLE_CLIENT_SECRET: "client-secret",
      GOOGLE_TOKEN_ENCRYPTION_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64")
    },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 404);
  assert.match((await response.json()).detail, /not connected/i);
});

test("Google disconnect removes only the authenticated owner's connection", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const db = new ConnectionDb();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/connections/google", {
      method: "DELETE",
      headers: {
        "Origin": "https://agent.example.test",
        "Cf-Access-Jwt-Assertion": token
      }
    }),
    { ...fixture.env, DB: db },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { disconnected: true, provider_revoked: false });
  assert.equal(db.calls.length, 2);
  assert.ok(db.calls.every(call => call.values[0] === "user-subject-123"));
});
