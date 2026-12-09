import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { chooseModelProfile, inferModelProfiles, providerFailureMessage, encryptSecret, decryptSecret, validateProviderBaseUrl, validateVoiceSettings, signState, verifyState } from "../worker.js";

const KEY = "a".repeat(64);

test("health reports the configured services without exposing secrets", async () => {
  const response = await worker.fetch(new Request("https://megan.test/api/health"), {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: KEY,
    COMPOSIO_API_KEY: ""
  });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.services.supabase, true);
  assert.equal(data.services.encryption, true);
  assert.equal(data.services.composio, false);
  assert.equal(JSON.stringify(data).includes(KEY), false);
});

test("health exposes Composio readiness only when the private Worker project secret exists", async () => {
  const projectSecret = "composio-project-secret-must-not-leak";
  const response = await worker.fetch(new Request("https://megan.test/api/health"), {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: KEY,
    COMPOSIO_API_KEY: projectSecret
  });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.services.composio, true);
  assert.equal(JSON.stringify(data).includes(projectSecret), false);
});

test("unknown API routes fail closed", async () => {
  const response = await worker.fetch(new Request("https://megan.test/api/not-a-route"), {});
  assert.equal(response.status, 404);
});

test("private API routes require a verified Supabase bearer session", async () => {
  const response = await worker.fetch(new Request("https://megan.test/api/providers"), {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example"
  });
  assert.equal(response.status, 401);
});

test("Megan selects the correct model profile for each task", () => {
  assert.equal(chooseModelProfile("Debug this JavaScript function"), "coding");
  assert.equal(chooseModelProfile("Research and compare these architectures"), "reasoning");
  assert.equal(chooseModelProfile("What is in this image?", true), "vision");
  assert.equal(chooseModelProfile("What is the capital of Kenya?"), "fast");
});

test("provider endpoints must be public HTTPS URLs", () => {
  assert.equal(validateProviderBaseUrl("https://api.openai.com/v1"), "https://api.openai.com/v1");
  assert.throws(() => validateProviderBaseUrl("http://127.0.0.1:11434/v1"));
  assert.throws(() => validateProviderBaseUrl("https://localhost/v1"));
  assert.throws(() => validateProviderBaseUrl("https://user:pass@example.com/v1"));
});

test("provider credentials are encrypted and can only be decrypted with the Worker key", async () => {
  const env = { MEGAN_ENCRYPTION_KEY: KEY };
  const encrypted = await encryptSecret("provider-secret-value", env);
  assert.notEqual(encrypted, "provider-secret-value");
  assert.equal(encrypted.includes("provider-secret-value"), false);
  assert.equal(await decryptSecret(encrypted, env), "provider-secret-value");
  await assert.rejects(() => decryptSecret(encrypted, { MEGAN_ENCRYPTION_KEY: "b".repeat(64) }));
});

test("chat routes coding work to the coding model and never returns the provider key", async () => {
  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: KEY
  };
  const encrypted = await encryptSecret("provider-secret-value", env);
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url: url.toString(), init });
    if (url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: "user-123", email: "user@example.com" }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_model_credentials") {
      return new Response(JSON.stringify([{
        provider: "openai",
        display_name: "OpenAI",
        base_url: "https://api.openai.com/v1",
        protocol: "openai",
        model_profiles: { fast: "fast-model", coding: "code-model" },
        encrypted_secret: encrypted,
        key_hint: "alue",
        enabled: true
      }]), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_memories") {
      return new Response("[]", { status: 200 });
    }
    if (url.pathname === "/v1/chat/completions") {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer provider-secret-value");
      const payload = JSON.parse(init.body);
      assert.equal(payload.model, "code-model");
      return new Response(JSON.stringify({
        id: "completion-1",
        choices: [{ message: { role: "assistant", content: "The code is fixed." } }]
      }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_conversations" && init.method === "POST") {
      return new Response(JSON.stringify([{ id: "conversation-123" }]), { status: 201 });
    }
    if (url.pathname === "/rest/v1/megan_messages" && init.method === "POST") {
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/rest/v1/megan_conversations" && init.method === "PATCH") {
      return new Response(null, { status: 204 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/chat", {
      method: "POST",
      headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Debug this function and write a unit test." }],
        model: "auto"
      })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.routed.provider, "openai");
    assert.equal(data.routed.profile, "coding");
    assert.equal(data.routed.model, "code-model");
    assert.equal(data.choices[0].message.content, "The code is fixed.");
    assert.equal(data.thread_id, "conversation-123");
    assert.equal(JSON.stringify(data).includes("provider-secret-value"), false);
    assert.ok(calls.some((call) => call.url === "https://api.openai.com/v1/chat/completions"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Composio callback state is encrypted, signed, short-lived and tamper resistant", async () => {
  const env = { MEGAN_ENCRYPTION_KEY: KEY };
  const secret = "state-signing-secret";
  const payload = { uid: "user-123", access_token: "supabase-access-token", exp: Date.now() + 600000, nonce: "one-time-state" };
  const cookie = await signState(secret, payload, env);
  assert.equal(cookie.includes("supabase-access-token"), false);
  assert.deepEqual(await verifyState(secret, cookie, env), payload);
  const [encodedPayload, signature] = cookie.split(".");
  const tamperedSignature = (signature.startsWith("A") ? "B" : "A") + signature.slice(1);
  const tampered = encodedPayload + "." + tamperedSignature;
  assert.equal(await verifyState(secret, tampered, env), null);
});

test("voice endpoint accepts only public HTTPS and supported OpenAI speech settings", () => {
  assert.deepEqual(validateVoiceSettings({base_url:"https://tts.example.com/v1",model:"kokoro",voice:"af_heart"}), {base_url:"https://tts.example.com/v1",model:"kokoro",voice:"af_heart"});
  assert.throws(() => validateVoiceSettings({base_url:"http://localhost:8880/v1",model:"kokoro",voice:"af_heart"}));
  assert.throws(() => validateVoiceSettings({base_url:"https://tts.example.com/v1",model:"",voice:"af_heart"}));
});


test("the Worker enables redirect:error for authenticated upstream requests on its pinned compatibility date", () => {
  const config = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.match(config, /compatibility_flags\s*=\s*\[[^\]]*["']fetch_redirect_error["']/,
    "Cloudflare compatibility dates before 2026-12-22 must explicitly enable fetch_redirect_error");
});


test("custom MCP endpoints are retired and return not found", async () => {
  const response = await worker.fetch(new Request("https://megan.test/api/mcp/servers", {
    headers: { authorization: "Bearer supabase-user-token" }
  }), {});
  assert.equal(response.status, 404);
});

test("Composio app search uses the signed-in user's encrypted project key", async () => {
  const originalFetch = globalThis.fetch;
  const env = { SUPABASE_URL: "https://project.supabase.co", SUPABASE_ANON_KEY: "sb_publishable_example", MEGAN_ENCRYPTION_KEY: KEY };
  const encrypted = await encryptSecret("composio-test-key", env);
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_composio_credentials") return new Response(JSON.stringify([{ encrypted_secret: encrypted, key_hint: "t-key" }]), { status: 200 });
    if (url.pathname === "/api/v3.1/toolkits") {
      assert.equal(new Headers(init.headers).get("x-api-key"), "composio-test-key");
      assert.equal(url.searchParams.get("search"), "google");
      return new Response(JSON.stringify({ items: [{ slug: "gmail", name: "Gmail", meta: { description: "Email" } }] }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/composio/toolkits?search=google", {
      headers: { authorization: "Bearer supabase-user-token" }
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(data.data, [{ slug: "gmail", name: "Gmail", description: "Email" }]);
  } finally { globalThis.fetch = originalFetch; }
});


test("provider models are automatically assigned to task profiles", () => {
  const profiles = inferModelProfiles([
    { id: "gpt-4.1" },
    { id: "gpt-4.1-mini" },
    { id: "o3" },
    { id: "gpt-4.1-codex" },
    { id: "gpt-4o" }
  ]);
  assert.equal(profiles.fast, "gpt-4.1-mini");
  assert.equal(profiles.reasoning, "o3");
  assert.equal(profiles.coding, "gpt-4.1-codex");
  assert.equal(profiles.vision, "gpt-4o");
});

test("provider model assignment uses the available model as a safe fallback", () => {
  assert.deepEqual(inferModelProfiles([{ id: "provider-default" }]), {
    fast: "provider-default", reasoning: "provider-default", coding: "provider-default"
  });
});


test("connecting a provider discovers its models and saves automatic task profiles", async () => {
  const originalFetch = globalThis.fetch;
  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: KEY
  };
  let savedRow;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push(url.toString());
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/v1/models") return new Response(JSON.stringify({ data: [
      { id: "gpt-4.1" }, { id: "gpt-4.1-mini" }, { id: "o3" }, { id: "gpt-4.1-codex" }, { id: "gpt-4o" }
    ] }), { status: 200 });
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
        provider: "openai", display_name: "OpenAI", protocol: "openai",
        base_url: "https://api.openai.com/v1", api_key: "provider-secret-value"
      })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(savedRow.model_profiles, { fast: "gpt-4.1-mini", reasoning: "o3", coding: "gpt-4.1-codex", vision: "gpt-4o" });
    assert.ok(calls.includes("https://api.openai.com/v1/models"));
    assert.equal(data.provider.model_profiles.fast, "gpt-4.1-mini");
    assert.equal(JSON.stringify(data).includes("provider-secret-value"), false);
  } finally { globalThis.fetch = originalFetch; }
});


test("provider failures surface safe upstream status and message without leaking credentials", async () => {
  const message = providerFailureMessage(401, JSON.stringify({
    error: { message: "Invalid API key sk-apx-abcdefghijklmnop" }
  }));
  assert.match(message, /HTTP 401/);
  assert.match(message, /Invalid API key/);
  assert.doesNotMatch(message, /sk-apx/);
});

test("provider failures fall back to status when upstream body is not JSON", () => {
  assert.equal(providerFailureMessage(503, "<html>upstream unavailable</html>"), "The AI provider returned HTTP 503. Check its status and try again.");
});

test("Composio project API keys are stored encrypted per signed-in user", async () => {
  const originalFetch = globalThis.fetch;
  const env = { SUPABASE_URL: "https://project.supabase.co", SUPABASE_ANON_KEY: "sb_publishable_example", MEGAN_ENCRYPTION_KEY: KEY };
  let stored;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/api/v3.1/toolkits") {
      assert.equal(new Headers(init.headers).get("x-api-key"), "composio-project-api-key-123");
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_composio_credentials" && init.method === "POST") {
      stored = JSON.parse(init.body);
      return new Response(null, { status: 204 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/composio/key", {
      method: "POST",
      headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: JSON.stringify({ api_key: "composio-project-api-key-123" })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.configured, true);
    assert.equal(stored.user_id, "user-123");
    assert.equal(stored.key_hint, "-123");
    assert.notEqual(stored.encrypted_secret, "composio-project-api-key-123");
    assert.equal(await decryptSecret(stored.encrypted_secret, env), "composio-project-api-key-123");
    assert.equal(JSON.stringify(data).includes("composio-project-api-key-123"), false);
  } finally { globalThis.fetch = originalFetch; }
});

test("Composio Connect Links no longer require a project callback verifier", async () => {
  const originalFetch = globalThis.fetch;
  const env = { SUPABASE_URL: "https://project.supabase.co", SUPABASE_ANON_KEY: "sb_publishable_example", MEGAN_ENCRYPTION_KEY: KEY };
  const encrypted = await encryptSecret("composio-project-api-key-123", env);
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input); calls.push({ url, init });
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.pathname === "/rest/v1/megan_composio_credentials") return new Response(JSON.stringify([{ encrypted_secret: encrypted, key_hint: "y-123" }]), { status: 200 });
    if (url.pathname === "/api/v3.1/auth_configs") return new Response(JSON.stringify({ items: [{ id: "auth-config-1", status: "ENABLED" }] }), { status: 200 });
    if (url.pathname === "/api/v3.1/connected_accounts/link") {
      assert.equal(new Headers(init.headers).get("x-api-key"), "composio-project-api-key-123");
      const body = JSON.parse(init.body);
      assert.equal(body.user_id, "user-123");
      assert.equal(body.callback_url, "https://megan.melyqratech.site/app?composio=connected");
      return new Response(JSON.stringify({ redirect_url: "https://connect.composio.dev/session" }), { status: 201 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/composio/connect", {
      method: "POST", headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: JSON.stringify({ toolkit_slug: "gmail", alias: "Work Gmail" })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.redirect_url, "https://connect.composio.dev/session");
    assert.ok(calls.some((call) => call.url.pathname === "/api/v3.1/connected_accounts/link"));
  } finally { globalThis.fetch = originalFetch; }
});
