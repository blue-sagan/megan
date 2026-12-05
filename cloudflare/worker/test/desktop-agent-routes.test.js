import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";

function testDb() {
  return {
    prepare() {
      return {
        bind() { return this; },
        async first() { return null; },
        async run() { return { meta: { changes: 0 } }; },
        async all() { return { results: [] }; }
      };
    }
  };
}

test("desktop device-management routes require an active Google workspace session", async () => {
  const env = { DB: testDb() };
  for (const [path, method] of [
    ["/api/desktop/agents", "GET"],
    ["/api/desktop/agents/pairing", "POST"],
    ["/api/desktop/agents/00000000-0000-4000-8000-000000000001", "DELETE"],
    ["/api/desktop/agents/00000000-0000-4000-8000-000000000001/mode", "POST"]
  ]) {
    const response = await handleRequest(new Request("https://megan.melyqratech.site" + path, {
      method,
      ...(method === "POST" ? { headers: { "Content-Type":"application/json" }, body: JSON.stringify({device_name:"PC"}) } : {})
    }), env);
    assert.equal(response.status, 401, path + " must require Google sign-in");
  }
});

test("a public device pairing request still requires a valid, unexpired single-use pairing code", async () => {
  const env = { DB: testDb() };
  const response = await handleRequest(new Request("https://megan.melyqratech.site/api/desktop/agent/pair", {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({pairing_code:"x".repeat(43),device_name:"PC"})
  }), env);
  assert.equal(response.status,401);
});

test("device polling and result endpoints require a valid bearer credential", async () => {
  const env = { DB: testDb() };
  const paths = [
    ["/api/desktop/agent/claim","POST"],
    ["/api/desktop/agent/telemetry","POST"],
    ["/api/desktop/agent/result/00000000-0000-4000-8000-000000000001","POST"]
  ];
  for (const [path,method] of paths) {
    const response = await handleRequest(new Request("https://megan.melyqratech.site"+path, {
      method, headers:{"Content-Type":"application/json"}, body:"{}"
    }),env);
    assert.equal(response.status,401,path+" must reject missing device credentials");
  }
});
