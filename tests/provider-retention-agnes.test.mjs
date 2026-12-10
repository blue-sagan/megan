import test from "node:test";
import assert from "node:assert/strict";
import worker, { encryptSecret } from "../worker.js";

const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: "a".repeat(64)
};
const authHeaders = { authorization: "Bearer supabase-user-token", "content-type": "application/json" };

test("Agnes AI video generation submits and polls using video_id", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = await encryptSecret("agnes-secret", env);
  const calls = [];
  let savedJob = null;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, init });
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }));
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response(JSON.stringify([{
      provider: "agnes", display_name: "Agnes AI", base_url: "https://apihub.agnes-ai.com/v1",
      encrypted_secret: encrypted, enabled: true
    }]));
    if (url.pathname === "/rest/v1/video_jobs" && init.method === "POST") {
      const row = JSON.parse(init.body);
      savedJob = { id: "job-agnes-123", ...row };
      return new Response(JSON.stringify([{ id: savedJob.id }]), { status: 201 });
    }
    if (url.pathname === "/rest/v1/video_jobs" && (!init.method || init.method === "GET")) {
      return new Response(JSON.stringify(savedJob ? [savedJob] : []), { status: 200 });
    }
    if (url.pathname === "/rest/v1/video_jobs" && init.method === "PATCH") {
      const patch = JSON.parse(init.body);
      savedJob = savedJob ? { ...savedJob, ...patch } : null;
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
    const poll = await worker.fetch(new Request("https://megan.test/api/video/tasks/agnes-123", { headers: authHeaders }), env);
    const status = await poll.json();
    assert.equal(poll.status, 200);
    assert.equal(status.task_status, "SUCCEED");
    assert.equal(status.video_url, "https://cdn.example.com/agnes.mp4");
    assert.ok(calls.some((call) => call.url.pathname === "/v1/videos"));
  } finally { globalThis.fetch = originalFetch; }
});

test("separately named custom providers remain stored side by side", async () => {
  const originalFetch = globalThis.fetch;
  const saved = new Map();
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }));
    if (url.pathname === "/rest/v1/megan_model_credentials" && (!init.method || init.method === "GET")) return new Response("[]");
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
if (url.pathname === "/rest/v1/megan_model_credentials" && (!init.method || init.method === "GET")) return new Response("[]");
if (url.pathname === "/rest/v1/megan_model_credentials" && (!init.method || init.method === "GET")) return new Response("[]");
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


test("duplicate API connection labels are rejected without overwriting an existing key", async () => {
  const originalFetch = globalThis.fetch;
  let postCount = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }));
    if (url.pathname === "/rest/v1/megan_model_credentials" && (!init.method || init.method === "GET")) {
      assert.match(url.search, /display_name=eq\.OpenAI%20Work/);
      return new Response(JSON.stringify([{ provider: "openai-existing" }]));
    }
    if (url.pathname === "/rest/v1/megan_model_credentials" && init.method === "POST") {
      postCount++;
      return new Response(JSON.stringify([]), { status: 201 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/providers", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        provider: "openai-new",
        display_name: "OpenAI Work",
        base_url: "https://api.openai.com/v1",
        protocol: "openai",
        api_key: "replacement-secret"
      })
    }), env);
    const result = await response.json();
    assert.equal(response.status, 409);
    assert.match(result.error, /label is already in use/i);
    assert.equal(postCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
