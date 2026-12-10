import test from "node:test";
import assert from "node:assert/strict";
import worker, { encryptSecret } from "../worker.js";

const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: "a".repeat(64),
  MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-example"
};
const authHeaders = { authorization: "Bearer supabase-user-token", "content-type": "application/json" };

test("Agnes AI video generation submits and polls using video_id", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = await encryptSecret("agnes-secret", env);
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, init });
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }));
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response(JSON.stringify([{
      provider: "agnes", display_name: "Agnes AI", base_url: "https://apihub.agnes-ai.com/v1",
      encrypted_secret: encrypted, enabled: true
    }]));
    if (url.pathname === "/rest/v1/video_jobs" && init.method === "POST") {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer service-role-example");
      const saved = JSON.parse(init.body);
      assert.equal(saved.user_id, "user-123");
      assert.equal(saved.provider, "agnes");
      assert.equal(saved.external_job_id, "agnes-123");
      return new Response(JSON.stringify([{ id: "agnes-job-123" }]), { status: 201 });
    }
    if (url.pathname === "/rest/v1/video_jobs" && (init.method || "GET") === "GET") {
      assert.match(url.search, /user_id=eq\.user-123/);
      assert.match(url.search, /external_job_id=eq\.agnes-123/);
      return new Response(JSON.stringify([{
        id: "agnes-job-123", user_id: "user-123", provider: "agnes",
        model_id: "agnes-video-2.5-flash", external_job_id: "agnes-123", status: "running"
      }]));
    }
    if (url.pathname === "/rest/v1/video_jobs" && init.method === "PATCH") {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer service-role-example");
      const update = JSON.parse(init.body);
      assert.equal(update.status, "completed");
      assert.equal(update.video_url, "https://cdn.example.com/agnes.mp4");
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/v1/videos") {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer agnes-secret");
      const body = JSON.parse(init.body);
      assert.equal(body.model, "agnes-video-2.5-flash");
      assert.equal(body.seconds, "5");
      assert.equal(body.size, "720P");
      return new Response(JSON.stringify({ video_id: "agnes-123", status: "queued" }));
    }
    if (url.pathname === "/agnesapi") {
      assert.equal(url.searchParams.get("video_id"), "agnes-123");
      assert.equal(url.searchParams.get("model_name"), "agnes-video-2.5-flash");
      return new Response(JSON.stringify({ status: "completed", url: "https://cdn.example.com/agnes.mp4" }));
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const submit = await worker.fetch(new Request("https://megan.test/api/video/generations", {
      method: "POST", headers: authHeaders,
      body: JSON.stringify({ prompt: "A red kite over the sea", model: "agnes-video-2.5-flash", duration: 5, size: "720P" })
    }), env);
    const task = await submit.json();
    assert.equal(submit.status, 202);
    assert.equal(task.task_id, "agnes-123");
    assert.equal(task.id, "agnes-job-123");
    const poll = await worker.fetch(new Request("https://megan.test/api/video/tasks/agnes-123", { headers: authHeaders }), env);
    const status = await poll.json();
    assert.equal(poll.status, 200);
    assert.equal(status.task_status, "SUCCEED");
    assert.equal(status.id, "agnes-job-123");
    assert.equal(status.video_url, "https://cdn.example.com/agnes.mp4");
    assert.ok(calls.some((call) => call.url.pathname === "/v1/videos"));
  } finally { globalThis.fetch = originalFetch; }
});

test("provider verification stamps last_verified_at and resets circuit-breaker failures", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = await encryptSecret("verified-provider-secret", env);
  const writes = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }));
    if (url.pathname === "/rest/v1/megan_model_credentials" && init.method === "GET") {
      return new Response(JSON.stringify([{
        provider: "openai-work", display_name: "Work key", base_url: "https://api.openai.com/v1",
        protocol: "openai", encrypted_secret: encrypted, enabled: true, is_enabled: true,
        failure_count: 3, cooldown_until: "2026-12-11T00:00:00.000Z"
      }]));
    }
    if (url.pathname.endsWith("/models")) {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer verified-provider-secret");
      return new Response(JSON.stringify({ data: [{ id: "gpt-compatible-model" }] }));
    }
    if (url.pathname === "/rest/v1/megan_model_credentials" && init.method === "PATCH") {
      writes.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/providers/openai-work/test", {
      method: "POST", headers: authHeaders, body: "{}"
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.model_count, 1);
    assert.ok(data.checked_at);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].failure_count, 0);
    assert.equal(writes[0].failure_window_started_at, null);
    assert.equal(writes[0].cooldown_until, null);
    assert.equal(writes[0].last_verified_at, data.checked_at);
  } finally { globalThis.fetch = originalFetch; }
});

test("disabled provider keys remain visible in management but are never route candidates", async () => {
  const originalFetch = globalThis.fetch;
  let query = "";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }));
    if (url.pathname === "/rest/v1/megan_model_credentials" && init.method === "GET") {
      query = url.search;
      return new Response(JSON.stringify([{
        provider: "openai-backup", display_name: "Disabled backup", base_url: "https://api.openai.com/v1",
        protocol: "openai", enabled: false, is_enabled: false, priority_order: 20, key_hint: "1234"
      }]));
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/providers", {
      headers: { authorization: "Bearer supabase-user-token" }
    }), env);
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.data.length, 1);
    assert.equal(result.data[0].is_enabled, false);
    assert.equal(result.data[0].priority_order, 20);
    assert.doesNotMatch(query, /enabled=eq\.true/);
  } finally { globalThis.fetch = originalFetch; }
});

test("provider lifecycle updates enable state and priority only for the owning account", async () => {
  const originalFetch = globalThis.fetch;
  const writes = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }));
    if (url.pathname === "/rest/v1/megan_model_credentials" && init.method === "PATCH") {
      assert.match(url.search, /provider=eq\.openai-work/);
      assert.match(url.search, /user_id=eq\.user-123/);
      const body = JSON.parse(init.body);
      writes.push(body);
      return new Response(JSON.stringify([{
        provider: "openai-work", display_name: "Work key", enabled: false, is_enabled: false,
        priority_order: 10, ...body
      }]));
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/providers/openai-work", {
      method: "PATCH", headers: authHeaders,
      body: JSON.stringify({ is_enabled: false, priority_order: 10 })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.provider.is_enabled, false);
    assert.equal(data.provider.priority_order, 10);
    assert.deepEqual(writes[0] && { enabled: writes[0].enabled, is_enabled: writes[0].is_enabled, priority_order: writes[0].priority_order },
      { enabled: false, is_enabled: false, priority_order: 10 });
  } finally { globalThis.fetch = originalFetch; }
});

test("separately named custom providers remain stored side by side", async () => {
  const originalFetch = globalThis.fetch;
  const saved = new Map();
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }));
    if (url.pathname.endsWith("/models")) return new Response(JSON.stringify({ data: [] }));
    if (url.pathname === "/rest/v1/megan_model_credentials" && init.method === "POST") {
      const row = JSON.parse(init.body);
      saved.set(row.provider, row);
      return new Response(JSON.stringify([row]));
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    for (const [provider, display_name, base_url] of [
      ["custom-agnes-proxy", "Agnes Proxy", "https://proxy-one.example/v1"],
      ["custom-local-gateway", "Local Gateway", "https://proxy-two.example/v1"]
    ]) {
      const response = await worker.fetch(new Request("https://megan.test/api/providers", {
        method: "POST", headers: authHeaders,
        body: JSON.stringify({ provider, display_name, base_url, protocol: "openai", api_key: "secret-" + provider })
      }), env);
      assert.equal(response.status, 200);
    }
    assert.equal(saved.size, 2);
    assert.deepEqual([...saved.keys()].sort(), ["custom-agnes-proxy", "custom-local-gateway"]);
  } finally { globalThis.fetch = originalFetch; }
});


test("multiple API keys for the same provider and endpoint are retained independently", async () => {
  const originalFetch = globalThis.fetch;
  const saved = new Map();
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }));
    if (url.pathname.endsWith("/models")) return new Response(JSON.stringify({ data: [{ id: "gpt-compatible-model" }] }));
    if (url.pathname === "/rest/v1/megan_model_credentials" && init.method === "POST") {
      const row = JSON.parse(init.body);
      saved.set(row.provider, row);
      return new Response(JSON.stringify([row]));
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    for (const [provider, display_name, api_key] of [
      ["openai-111111111111111111111111", "OpenAI Work", "first-secret"],
      ["openai-222222222222222222222222", "OpenAI Personal", "second-secret"]
    ]) {
      const response = await worker.fetch(new Request("https://megan.test/api/providers", {
        method: "POST", headers: authHeaders,
        body: JSON.stringify({ provider, display_name, base_url: "https://api.openai.com/v1", protocol: "openai", api_key })
      }), env);
      assert.equal(response.status, 200);
    }
    assert.equal(saved.size, 2);
    assert.equal(saved.get("openai-111111111111111111111111").encrypted_secret !== saved.get("openai-222222222222222222222222").encrypted_secret, true);
    assert.deepEqual([...saved.keys()].sort(), ["openai-111111111111111111111111", "openai-222222222222222222222222"]);
  } finally { globalThis.fetch = originalFetch; }
});


test("provider catalogue paginates so accounts can keep more than one database page of keys", async () => {
  const originalFetch = globalThis.fetch;
  const allRows = Array.from({ length: 501 }, (_, index) => ({
    provider: "custom-key-" + index,
    display_name: "Custom key " + index,
    base_url: "https://api.example.com/v1",
    protocol: "openai",
    model_profiles: {},
    key_hint: "1234",
    enabled: true,
    created_at: new Date(index * 1000).toISOString()
  }));
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }));
    if (url.pathname === "/rest/v1/megan_model_credentials") {
      const offset = Number(url.searchParams.get("offset") || 0);
      const limit = Number(url.searchParams.get("limit") || 1000);
      return new Response(JSON.stringify(allRows.slice(offset, offset + limit)));
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/providers", {
      headers: { authorization: "Bearer supabase-user-token" }
    }), env);
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.data.length, 501);
    assert.equal(result.data[500].provider, "custom-key-500");
    assert.equal("encrypted_secret" in result.data[0], false);
  } finally { globalThis.fetch = originalFetch; }
});
