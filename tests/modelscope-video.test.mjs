import test from "node:test";
import assert from "node:assert/strict";
import worker, { encryptSecret } from "../worker.js";

const KEY = "a".repeat(64);
const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: KEY,
  MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-example"
};

test("ModelScope video generation submits an authenticated async task", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = await encryptSecret("modelscope-secret", env);
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, init });
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response(JSON.stringify([{
      provider: "modelscope", display_name: "ModelScope", encrypted_secret: encrypted, enabled: true
    }]), { status: 200 });
    if (url.pathname === "/rest/v1/video_jobs" && (init.method || "GET") === "GET") {
      assert.match(url.search, /user_id=eq\.user-123/);
      assert.match(url.search, /external_job_id=eq\.task-123/);
      return new Response(JSON.stringify([{
        id: "video-job-123", user_id: "user-123", provider: "modelscope",
        model_id: "muse/Wan2.2-I2V-A14B-FP8", external_job_id: "task-123",
        status: "running"
      }]), { status: 200 });
    }
    if (url.pathname === "/rest/v1/video_jobs" && init.method === "PATCH") {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer service-role-example");
      const updated = JSON.parse(init.body);
      assert.equal(updated.status, "completed");
      assert.equal(updated.video_url, "https://cdn.example.com/video.mp4");
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/rest/v1/video_jobs" && init.method === "POST") {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer service-role-example");
      const saved = JSON.parse(init.body);
      assert.equal(saved.user_id, "user-123");
      assert.equal(saved.provider, "modelscope");
      assert.equal(saved.external_job_id, "task-123");
      return new Response(JSON.stringify([{ id: "video-job-123" }]), { status: 201 });
    }
    if (url.pathname === "/v1/videos/generations") {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer modelscope-secret");
      const body = JSON.parse(init.body);
      assert.equal(body.model, "muse/Wan2.2-I2V-A14B-FP8");
      assert.equal(body.prompt, "A red kite flying over the ocean");
      return new Response(JSON.stringify({ task_id: "task-123", status: "PENDING" }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/video/generations", {
      method: "POST",
      headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: JSON.stringify({ prompt: "A red kite flying over the ocean", model: "muse/Wan2.2-I2V-A14B-FP8", duration: 3, size: "768x1280" })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 202);
    assert.equal(data.task_id, "task-123");
    assert.equal(data.provider, "modelscope");
    assert.equal(data.id, "video-job-123");
    assert.equal(JSON.stringify(data).includes("modelscope-secret"), false);
    assert.ok(calls.some((call) => call.url.pathname === "/v1/videos/generations"));
  } finally { globalThis.fetch = originalFetch; }
});

test("ModelScope video task status is polled with the required task-type header", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = await encryptSecret("modelscope-secret", env);
  const savedCalls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    savedCalls.push({ url, init });
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response(JSON.stringify([{
      provider: "modelscope", display_name: "ModelScope", encrypted_secret: encrypted, enabled: true
    }]), { status: 200 });
    if (url.pathname === "/rest/v1/video_jobs" && (init.method || "GET") === "GET") {
      assert.match(url.search, /user_id=eq\.user-123/);
      assert.match(url.search, /external_job_id=eq\.task-123/);
      return new Response(JSON.stringify([{
        id: "video-job-123", user_id: "user-123", provider: "modelscope",
        model_id: "muse/Wan2.2-I2V-A14B-FP8", external_job_id: "task-123", status: "running"
      }]), { status: 200 });
    }
    if (url.pathname === "/rest/v1/video_jobs" && init.method === "PATCH") {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer service-role-example");
      const update = JSON.parse(init.body);
      assert.equal(update.status, "completed");
      assert.equal(update.video_url, "https://cdn.example.com/video.mp4");
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/v1/tasks/task-123") {
      assert.equal(new Headers(init.headers).get("x-modelscope-task-type"), "video_generation");
      return new Response(JSON.stringify({ task_status: "SUCCEED", outputs: { url: "https://cdn.example.com/video.mp4" } }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/video/tasks/task-123", {
      headers: { authorization: "Bearer supabase-user-token" }
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.task_status, "SUCCEED");
    assert.equal(data.id, "video-job-123");
    assert.equal(data.video_url, "https://cdn.example.com/video.mp4");
  } finally { globalThis.fetch = originalFetch; }
});

test("ModelScope video generation fails clearly when the provider is not connected", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response("[]", { status: 200 });
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/video/generations", {
      method: "POST",
      headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: JSON.stringify({ prompt: "A video" })
    }), env);
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /Connect ModelScope/);
  } finally { globalThis.fetch = originalFetch; }
});
