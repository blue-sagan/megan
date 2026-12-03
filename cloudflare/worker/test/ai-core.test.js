import assert from "node:assert/strict";
import { test } from "node:test";
import { listAgents, selectAgent, runWithModelFallback } from "../src/ai-core.js";

test("registers distinct specialist agents without granting executable tools", () => {
  const agents = listAgents();
  assert.ok(agents.some(agent => agent.id === "research"));
  assert.ok(agents.some(agent => agent.id === "planner"));
  assert.ok(agents.every(agent => Array.isArray(agent.capabilities)));
  assert.ok(agents.every(agent => agent.tools.length === 0));
});

test("routes research requests to the research specialist", () => {
  assert.equal(selectAgent("Research the latest Cloudflare Workers releases").id, "research");
});

test("routes coding requests to the engineering specialist", () => {
  assert.equal(selectAgent("Help me debug this JavaScript API error").id, "engineering");
});

test("uses the configured fallback model only after primary inference fails", async () => {
  const calls = [];
  const result = await runWithModelFallback(
    { run: async model => {
      calls.push(model);
      if (model === "primary-model") throw new Error("primary unavailable");
      return { response: "Fallback response" };
    }},
    { messages: [] },
    { primaryModel: "primary-model", fallbackModel: "fallback-model" }
  );
  assert.deepEqual(calls, ["primary-model", "fallback-model"]);
  assert.equal(result.model, "fallback-model");
  assert.equal(result.fallbackUsed, true);
  assert.equal(result.output.response, "Fallback response");
});

test("does not retry the same model or invent a fallback", async () => {
  let calls = 0;
  await assert.rejects(() => runWithModelFallback(
    { run: async () => { calls += 1; throw new Error("unavailable"); } },
    { messages: [] },
    { primaryModel: "primary-model", fallbackModel: "primary-model" }
  ), /AI inference failed/);
  assert.equal(calls, 1);
});

test("rejects missing primary model configuration", async () => {
  await assert.rejects(() => runWithModelFallback(
    { run: async () => ({ response: "no" }) },
    { messages: [] },
    {}
  ), /primary AI model is not configured/i);
});


test("normalizes supported provider response shapes into usable text", async () => {
  const { extractAssistantText } = await import("../src/ai-core.js");
  assert.equal(extractAssistantText({ response: "  hello  " }), "hello");
  assert.equal(extractAssistantText({ choices: [{ message: { content: "OpenAI response" } }] }), "OpenAI response");
  assert.equal(extractAssistantText({ content: [{ type: "text", text: "Anthropic response" }] }), "Anthropic response");
  assert.equal(extractAssistantText({ candidates: [{ content: { parts: [{ text: "Gemini response" }] } }] }), "Gemini response");
});

test("uses the fallback model when the primary returns an empty response", async () => {
  const calls = [];
  const result = await runWithModelFallback(
    { run: async model => {
      calls.push(model);
      return model === "primary-model" ? { response: "   " } : { response: "Recovered response" };
    }},
    { messages: [] },
    { primaryModel: "primary-model", fallbackModel: "fallback-model" }
  );
  assert.deepEqual(calls, ["primary-model", "fallback-model"]);
  assert.equal(result.model, "fallback-model");
  assert.equal(result.fallbackUsed, true);
});

test("does not treat non-text model metadata as a successful assistant response", async () => {
  const { extractAssistantText } = await import("../src/ai-core.js");
  assert.equal(extractAssistantText({ usage: { total_tokens: 10 } }), "");
  assert.equal(extractAssistantText({ response: "" }), "");
});


test("supports connecting an OpenAI-compatible model with a server-side API key", async () => {
  const { runApiKeyProvider } = await import("../src/ai-core.js");
  let requestUrl = "";
  let requestBody;
  const result = await runApiKeyProvider({
    provider: "openai",
    apiKey: "test-secret",
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: "Hello" }],
    fetchImpl: async (url, init) => {
      requestUrl = String(url);
      assert.equal(init.headers.Authorization, "Bearer test-secret");
      requestBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: "Hello from OpenAI" } }] }), { status: 200 });
    }
  });
  assert.equal(requestUrl, "https://api.openai.com/v1/chat/completions");
  assert.equal(requestBody.model, "gpt-4o-mini");
  assert.equal(result.text, "Hello from OpenAI");
});

test("rejects an API provider response without assistant text", async () => {
  const { runApiKeyProvider } = await import("../src/ai-core.js");
  await assert.rejects(() => runApiKeyProvider({
    provider: "openai",
    apiKey: "test-secret",
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: "Hello" }],
    fetchImpl: async () => new Response(JSON.stringify({ choices: [] }), { status: 200 })
  }), /empty response/i);
});
