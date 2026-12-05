import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getOpenJarvisProvider,
  getOpenJarvisNamespaceName,
  isAllowedOpenJarvisEgressRequest,
  validateOpenJarvisChatPayload,
  isOpenJarvisEnabled,
  requestOpenJarvisChat,
  validateOpenJarvisProviderRequest
} from "../src/openjarvis-gateway.js";

test("only exposes the reviewed OpenAI-compatible providers to OpenJarvis", () => {
  assert.deepEqual(getOpenJarvisProvider("openai"), {
    hostname: "api.openai.com",
    base_url: "https://api.openai.com",
    api_path: "/v1/chat/completions",
    default_model: "gpt-4o-mini"
  });
  assert.equal(getOpenJarvisProvider("groq").hostname, "api.groq.com");
  assert.equal(getOpenJarvisProvider("openrouter").hostname, "openrouter.ai");
  assert.equal(getOpenJarvisProvider("anthropic"), null);
  assert.equal(getOpenJarvisProvider("gemini"), null);
  assert.equal(getOpenJarvisProvider("workers_ai"), null);
});

test("derives stable opaque runtime names without exposing the tenant identifier", async () => {
  const a = await getOpenJarvisNamespaceName("workspace:tenant-a");
  const b = await getOpenJarvisNamespaceName("workspace:tenant-a");
  const other = await getOpenJarvisNamespaceName("workspace:tenant-b");
  assert.equal(a, b);
  assert.notEqual(a, other);
  assert.match(a, /^tenant-[a-f0-9]{64}$/);
  assert.equal(a.includes("tenant-a"), false);
});

test("allows only HTTPS chat-completion egress to the selected provider host", () => {
  assert.equal(isAllowedOpenJarvisEgressRequest("openai", "https://api.openai.com/v1/chat/completions", "POST"), true);
  assert.equal(isAllowedOpenJarvisEgressRequest("groq", "https://api.groq.com/openai/v1/chat/completions", "POST"), true);
  assert.equal(isAllowedOpenJarvisEgressRequest("openrouter", "https://openrouter.ai/api/v1/chat/completions", "POST"), true);
  assert.equal(isAllowedOpenJarvisEgressRequest("openai", "https://attacker.example/v1/chat/completions", "POST"), false);
  assert.equal(isAllowedOpenJarvisEgressRequest("openai", "http://api.openai.com/v1/chat/completions", "POST"), false);
  assert.equal(isAllowedOpenJarvisEgressRequest("openai", "https://api.openai.com/v1/models", "GET"), false);
  assert.equal(isAllowedOpenJarvisEgressRequest("openai", "https://api.openai.com.evil.example/v1/chat/completions", "POST"), false);
});

test("accepts bounded chat messages but rejects tool roles and model-selected tools", () => {
  const valid = {
    provider: "openai",
    model: "gpt-4o-mini",
    messages: [
      { role: "system", content: "You are Megan." },
      { role: "user", content: "Hello." }
    ]
  };
  assert.equal(validateOpenJarvisChatPayload(valid).valid, true);
  assert.equal(validateOpenJarvisChatPayload({ ...valid, provider: "anthropic" }).valid, false);
  assert.equal(validateOpenJarvisChatPayload({ ...valid, model: "" }).valid, false);
  assert.equal(validateOpenJarvisChatPayload({ ...valid, messages: [{ role: "tool", content: "run this" }] }).valid, false);
  assert.equal(validateOpenJarvisChatPayload({ ...valid, messages: [{ role: "user", content: "run this", tool_calls: [] }] }).valid, false);
  assert.equal(validateOpenJarvisChatPayload({ ...valid, messages: Array(16).fill({ role: "user", content: "x" }) }).valid, false);
  assert.equal(validateOpenJarvisChatPayload({ ...valid, messages: [{ role: "user", content: "x".repeat(12001) }] }).valid, false);
});

test("keeps OpenJarvis disabled unless an explicit feature flag and runtime binding exist", () => {
  const binding = { idFromName: () => "tenant-id", get: () => ({ fetch: async () => Response.json({ reply: "ok" }) }) };
  assert.equal(isOpenJarvisEnabled({}, "openai"), false);
  assert.equal(isOpenJarvisEnabled({ MEGAN_OPENJARVIS_ENABLED: "true" }, "openai"), false);
  assert.equal(isOpenJarvisEnabled({ MEGAN_OPENJARVIS_ENABLED: "true", OPENJARVIS_RUNTIME: binding }, "anthropic"), false);
  assert.equal(isOpenJarvisEnabled({ MEGAN_OPENJARVIS_ENABLED: "true", OPENJARVIS_RUNTIME: binding }, "openai"), true);
  assert.equal(isOpenJarvisEnabled({ MEGAN_OPENJARVIS_ENABLED: "false", OPENJARVIS_RUNTIME: binding }, "openai"), false);
});

test("routes an isolated chat to the hashed tenant runtime without credentials", async () => {
  const calls = [];
  const binding = {
    idFromName(name) { calls.push({ type: "name", name }); return "tenant-object"; },
    get(id) {
      calls.push({ type: "get", id });
      return {
        async fetch(url, options) {
          calls.push({ type: "fetch", url, options, payload: JSON.parse(options.body) });
          return Response.json({ reply: "Hello from OpenJarvis" });
        }
      };
    }
  };
  const result = await requestOpenJarvisChat({
    binding,
    tenantId: "workspace:tenant-a",
    provider: "openai",
    model: "gpt-4o-mini",
    messages: [{ role: "system", content: "You are Megan." }, { role: "user", content: "Hello." }]
  });
  assert.equal(result.output.response, "Hello from OpenJarvis");
  assert.equal(result.model, "openjarvis:openai:gpt-4o-mini");
  assert.match(calls[0].name, /^tenant-[a-f0-9]{64}$/);
  assert.deepEqual(calls[2].payload, {
    tenant_id: "workspace:tenant-a",
    provider: "openai",
    model: "gpt-4o-mini",
    messages: [{ role: "system", content: "You are Megan." }, { role: "user", content: "Hello." }]
  });
  assert.equal(JSON.stringify(calls).includes("api_key"), false);
  assert.equal(JSON.stringify(calls).includes("Authorization"), false);
});

test("fails closed when the tenant runtime response is invalid", async () => {
  const binding = {
    idFromName: () => "tenant",
    get: () => ({ fetch: async () => Response.json({ tool_calls: [{ name: "send_email" }] }) })
  };
  await assert.rejects(() => requestOpenJarvisChat({
    binding, tenantId: "tenant-a", provider: "openai", model: "gpt-4o-mini",
    messages: [{ role: "user", content: "Hello." }]
  }), /invalid response/i);
});

test("provider egress permits only bounded non-streaming chat-completion requests", () => {
  const valid = {
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: "Hello." }],
    temperature: 0.4,
    max_tokens: 900,
    stream: false
  };
  assert.equal(validateOpenJarvisProviderRequest("openai", valid).valid, true);
  assert.equal(validateOpenJarvisProviderRequest("openai", { ...valid, n: 4 }).valid, false);
  assert.equal(validateOpenJarvisProviderRequest("openai", { ...valid, stream: true }).valid, false);
  assert.equal(validateOpenJarvisProviderRequest("openai", { ...valid, max_tokens: 901 }).valid, false);
  assert.equal(validateOpenJarvisProviderRequest("openai", { ...valid, temperature: 2 }).valid, false);
  assert.equal(validateOpenJarvisProviderRequest("openai", { ...valid, tools: [] }).valid, false);
  assert.equal(validateOpenJarvisProviderRequest("openai", { ...valid, messages: [{ role: "tool", content: "send it" }] }).valid, false);
});
