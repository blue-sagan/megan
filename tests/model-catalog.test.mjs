import test from "node:test";
import assert from "node:assert/strict";
import worker, { encryptSecret } from "../worker.js";

const KEY = "a".repeat(64);
const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: KEY
};

test("provider credentials can be saved when model discovery is temporarily unavailable", async () => {
  const originalFetch = globalThis.fetch;
  let savedRow;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/v1/models") return new Response(JSON.stringify({ error: { message: "model list unavailable" } }), { status: 503 });
    if (url.pathname === "/rest/v1/megan_model_credentials" && init.method === "POST") {
      savedRow = JSON.parse(init.body);
      return new Response(JSON.stringify([savedRow]), { status: 201 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/providers", {
      method: "POST",
      headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: JSON.stringify({
        provider: "custom", display_name: "Custom", protocol: "openai",
        base_url: "https://api.example.com/v1", api_key: "provider-secret-value"
      })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.ok(savedRow.encrypted_secret);
    assert.notEqual(savedRow.encrypted_secret, "provider-secret-value");
    assert.deepEqual(savedRow.model_profiles, {});
    assert.match(data.discovery_warning, /HTTP 503/);
    assert.equal(JSON.stringify(data).includes("provider-secret-value"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("model catalogue returns every discovered model, including models outside automatic profiles", async () => {
  const originalFetch = globalThis.fetch;
  let storedRow;
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    calls.push(url.toString());
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response(JSON.stringify([storedRow]), { status: 200 });
    if (url.pathname === "/v1/models" && !url.searchParams.has("after")) {
      return new Response(JSON.stringify({ data: [{ id: "model-alpha" }, { id: "model-beta" }], has_more: true }), { status: 200 });
    }
    if (url.pathname === "/v1/models" && url.searchParams.get("after") === "model-beta") {
      return new Response(JSON.stringify({ data: [{ id: "model-gamma" }], has_more: false }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    storedRow = {
      provider: "custom", display_name: "Custom", base_url: "https://api.example.com/v1",
      protocol: "openai", model_profiles: { fast: "model-alpha", coding: "model-beta" },
      encrypted_secret: await encryptSecret("provider-secret-value", env),
      key_hint: "alue", enabled: true
    };
    const response = await worker.fetch(new Request("https://megan.test/api/models", {
      headers: { authorization: "Bearer supabase-user-token" }
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(data.data.map((item) => item.id), [
      "auto", "custom:model-alpha", "custom:model-beta", "custom:model-gamma"
    ]);
    assert.ok(calls.some((call) => call.includes("after=model-beta")));
    assert.equal(JSON.stringify(data).includes("provider-secret-value"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("clients can explicitly use a selected model even when automatic profiles are empty", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = await encryptSecret("provider-secret-value", env);
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, init });
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response(JSON.stringify([{
      provider: "custom", display_name: "Custom", base_url: "https://api.example.com/v1",
      protocol: "openai", model_profiles: {}, encrypted_secret: encrypted, enabled: true
    }]), { status: 200 });
    if (url.pathname === "/rest/v1/megan_memories") return new Response("[]", { status: 200 });
    if (url.pathname === "/v1/chat/completions") {
      const payload = JSON.parse(init.body);
      assert.equal(payload.model, "my-selected-model");
      return new Response(JSON.stringify({
        id: "completion-1",
        choices: [{ message: { role: "assistant", content: "Selected model works." } }]
      }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/chat", {
      method: "POST",
      headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Hello" }],
        model: "custom:my-selected-model"
      })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.routed.model, "my-selected-model");
    assert.equal(data.choices[0].message.content, "Selected model works.");
    assert.equal(calls.some((call) => call.url.pathname === "/v1/chat/completions"), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("chat does not route to a provider model when its API credential is missing", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response(JSON.stringify([{
      provider: "custom", display_name: "Custom", base_url: "https://api.example.com/v1",
      protocol: "openai", model_profiles: { fast: "model-without-key" },
      encrypted_secret: null, enabled: true, is_enabled: true
    }]), { status: 200 });
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/chat", {
      method: "POST",
      headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Hello" }], model: "auto" })
    }), env);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /connect an AI provider/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
