import test from "node:test";
import assert from "node:assert/strict";
import worker, { encryptSecret } from "../worker.js";

const KEY = "a".repeat(64);
const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: KEY
};
const authHeaders = { authorization: "Bearer supabase-user-token", "content-type": "application/json" };

test("model defaults are stored and returned only for the authenticated account", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = await encryptSecret("provider-secret-value", env);
  let preferenceRow = null;
  let preferenceQuery = "";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_model_preferences" && init.method === "GET") {
      preferenceQuery = url.search;
      return new Response(JSON.stringify(preferenceRow ? [preferenceRow] : []), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_model_preferences" && init.method === "POST") {
      preferenceRow = JSON.parse(init.body);
      return new Response(JSON.stringify([preferenceRow]), { status: 201 });
    }
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response(JSON.stringify([{
      provider: "custom", enabled: true, model_profiles: {}, encrypted_secret: encrypted
    }]), { status: 200 });
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const save = await worker.fetch(new Request("https://megan.test/api/model-preferences", {
      method: "PUT", headers: authHeaders,
      body: JSON.stringify({
        default_model_id: "custom:model-alpha",
        profile_models: { fast: "custom:model-beta", reasoning: "auto", coding: "auto", vision: "auto" }
      })
    }), env);
    assert.equal(save.status, 200);
    assert.equal(preferenceRow.user_id, "user-123");
    assert.equal(preferenceRow.default_model_id, "custom:model-alpha");
    assert.deepEqual(preferenceRow.profile_models.fast, "custom:model-beta");

    const read = await worker.fetch(new Request("https://megan.test/api/model-preferences", {
      headers: authHeaders
    }), env);
    const data = await read.json();
    assert.equal(read.status, 200);
    assert.match(preferenceQuery, /user_id=eq.user-123/);
    assert.equal(data.data.default_model_id, "custom:model-alpha");
    assert.equal(data.data.profile_models.fast, "custom:model-beta");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("model defaults reject models that are not in the user's connected provider accounts", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response(JSON.stringify([{
      provider: "custom", enabled: true, model_profiles: {}
    }]), { status: 200 });
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/model-preferences", {
      method: "PUT", headers: authHeaders,
      body: JSON.stringify({ default_model_id: "other-provider:private-model", profile_models: {} })
    }), env);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /connected provider/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("automatic task routing honors the user's profile default before provider auto-routing", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = await encryptSecret("provider-secret-value", env);
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, init });
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_model_credentials") return new Response(JSON.stringify([{
      provider: "custom", display_name: "Custom", base_url: "https://api.example.com/v1",
      protocol: "openai", model_profiles: { fast: "model-fast" },
      encrypted_secret: encrypted, enabled: true
    }]), { status: 200 });
    if (url.pathname === "/rest/v1/megan_model_preferences") return new Response(JSON.stringify([{
      user_id: "user-123", default_model_id: "custom:model-default",
      profile_models: { coding: "custom:model-coder" }
    }]), { status: 200 });
    if (url.pathname === "/rest/v1/megan_memories" || url.pathname === "/rest/v1/megan_messages" ||
        url.pathname === "/rest/v1/megan_skills" || url.pathname === "/rest/v1/megan_platform_skills") {
      return new Response("[]", { status: 200 });
    }
    if (url.pathname === "/v1/chat/completions") {
      const payload = JSON.parse(init.body);
      assert.equal(payload.model, "model-coder");
      return new Response(JSON.stringify({
        id: "completion-1",
        choices: [{ message: { role: "assistant", content: "Using your coding default." } }]
      }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_conversations" && init.method === "POST") {
      return new Response(JSON.stringify([{ id: "conversation-1" }]), { status: 201 });
    }
    if (url.pathname === "/rest/v1/megan_messages" && init.method === "POST") return new Response("", { status: 201 });
    if (url.pathname === "/rest/v1/megan_conversations" && init.method === "PATCH") return new Response("", { status: 204 });
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/chat", {
      method: "POST", headers: authHeaders,
      body: JSON.stringify({ messages: [{ role: "user", content: "Please debug this code and fix the TypeScript test" }], model: "auto" })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.routed.model, "model-coder");
    assert.equal(data.routed.profile, "coding");
    assert.ok(calls.some(call => call.url.pathname === "/rest/v1/megan_model_preferences"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
