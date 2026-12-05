import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getOpenJarvisProvider,
  getOpenJarvisNamespaceName,
  isAllowedOpenJarvisEgressRequest,
  validateOpenJarvisChatPayload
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
