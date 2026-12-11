import test from "node:test";
import assert from "node:assert/strict";
import worker, { encryptSecret } from "../worker.js";

const KEY = "a".repeat(64);
const ACCOUNT_ID = "eb434b85f9078cd715f8970dbb66d97e";
const BASE_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/v1`;
const MODEL_ID = "@cf/google/gemma-4-26b-a4b-it";
const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: KEY
};
const cloudflareModelResponse = {
  success: true,
  errors: [],
  messages: [],
  result: [{ name: MODEL_ID, task: { name: "Text Generation" }, source: 1 }]
};

test("Cloudflare Workers AI provider saves credentials and discovers models through the Cloudflare catalog API", async () => {
  const originalFetch = globalThis.fetch;
  let savedRow;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, method: init.method || "GET" });
    if (url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    }
    if (url.pathname === `/client/v4/accounts/${ACCOUNT_ID}/ai/models/search`) {
      assert.equal(url.searchParams.get("task"), "Text Generation");
      assert.equal(url.searchParams.get("per_page"), "100");
      assert.equal(init.headers.authorization, "Bearer cloudflare-token");
      return new Response(JSON.stringify(cloudflareModelResponse), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_model_credentials" && init.method === "POST") {
      savedRow = JSON.parse(init.body);
      return new Response(JSON.stringify([savedRow]), { status: 201 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/providers", {
      method: "POST",
      headers: {
        authorization: "Bearer supabase-user-token",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        provider: "cloudflare-primary",
        display_name: "Cloudflare Workers AI",
        protocol: "openai",
        base_url: BASE_URL,
        api_key: "cloudflare-token"
      })
    }), env);
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.discovery_warning, null);
    assert.equal(data.provider.provider, "cloudflare-primary");
    assert.equal(savedRow.key_hint, "oken");
    assert.notEqual(savedRow.encrypted_secret, "cloudflare-token");
    assert.equal(savedRow.model_profiles.fast, MODEL_ID);
    assert.equal(calls.some((call) => call.url.pathname === "/ai/v1/models"), false);
    assert.equal(calls.some((call) => call.url.pathname.endsWith("/ai/models/search")), true);
    assert.equal(JSON.stringify(data).includes("cloudflare-token"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Cloudflare Workers AI Test Key verifies the API token with a real chat-completion request", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = await encryptSecret("cloudflare-token", env);
  const storedRow = {
    provider: "cloudflare-primary",
    display_name: "Cloudflare Workers AI",
    base_url: BASE_URL,
    protocol: "openai",
    model_profiles: { fast: MODEL_ID },
    encrypted_secret: encrypted,
    key_hint: "oken",
    enabled: true,
    is_enabled: true
  };
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, method: init.method || "GET" });
    if (url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_model_credentials" && (init.method || "GET") === "GET") {
      return new Response(JSON.stringify([storedRow]), { status: 200 });
    }
    if (url.pathname === `/client/v4/accounts/${ACCOUNT_ID}/ai/models/search`) {
      return new Response(JSON.stringify(cloudflareModelResponse), { status: 200 });
    }
    if (url.pathname === `/client/v4/accounts/${ACCOUNT_ID}/ai/v1/chat/completions` && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.equal(body.model, MODEL_ID);
      assert.equal(body.messages[0].content, "Reply with OK.");
      assert.equal(init.headers.authorization, "Bearer cloudflare-token");
      return new Response(JSON.stringify({
        choices: [{ message: { role: "assistant", content: "OK" } }]
      }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_model_credentials" && init.method === "PATCH") {
      return new Response(null, { status: 204 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/providers/cloudflare-primary/test", {
      method: "POST",
      headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: "{}"
    }), env);
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.provider, "cloudflare-primary");
    assert.equal(data.model_count, 1);
    assert.equal(data.test_model, MODEL_ID);
    assert.equal(calls.some((call) => call.url.pathname.endsWith("/ai/models/search")), true);
    assert.equal(calls.some((call) => call.url.pathname === "/client/v4/accounts/" + ACCOUNT_ID + "/ai/v1/models"), false);
    assert.equal(calls.some((call) => call.url.pathname.endsWith("/ai/v1/chat/completions")), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("production command centre exposes Cloudflare Workers AI with Account ID input", async () => {
  const { readFile } = await import("node:fs/promises");
  const component = await readFile(new URL("../megan-command-center/src/components/RightRail.tsx", import.meta.url), "utf8");
  assert.match(component, /cloudflare:\{name:'Cloudflare Workers AI',protocol:'openai'/);
  assert.match(component, /Cloudflare Account ID/);
  assert.match(component, /\/client\/v4\/accounts\/\s*'\+accountId\+'\/ai\/v1/);
});
