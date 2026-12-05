import assert from "node:assert/strict";
import { test } from "node:test";
import { listProviderModels, normalizeProviderModels } from "../src/provider-vault.js";

test("normalizes chat-capable OpenAI-compatible provider models and excludes non-chat APIs", () => {
  const models = normalizeProviderModels("openai", { data: [
    { id: "gpt-4.1-mini" },
    { id: "text-embedding-3-small" },
    { id: "whisper-1" },
    { id: "gpt-4o" }
  ] });
  assert.deepEqual(models.map(model => model.id), ["gpt-4.1-mini", "gpt-4o"]);
});

test("normalizes only Gemini models that support generateContent", () => {
  const models = normalizeProviderModels("gemini", { models: [
    { name: "models/gemini-2.5-flash", displayName: "Gemini 2.5 Flash", supportedGenerationMethods: ["generateContent"] },
    { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] }
  ] });
  assert.deepEqual(models, [{ id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" }]);
});

test("loads the connected provider model catalog with server-side authorization headers", async () => {
  let requestUrl = "";
  let authorization = "";
  const models = await listProviderModels({
    provider: "groq",
    apiKey: "private-test-key",
    fetchImpl: async (url, options) => {
      requestUrl = String(url);
      authorization = options.headers.Authorization;
      return Response.json({ data: [{ id: "llama-3.3-70b-versatile" }] });
    }
  });
  assert.equal(requestUrl, "https://api.groq.com/openai/v1/models");
  assert.equal(authorization, "Bearer private-test-key");
  assert.deepEqual(models, [{ id: "llama-3.3-70b-versatile", name: "llama-3.3-70b-versatile" }]);
});

test("does not expose provider response payloads when model discovery is rejected", async () => {
  await assert.rejects(
    listProviderModels({ provider: "openai", apiKey: "bad-key", fetchImpl: async () => new Response("{}", { status: 401 }) }),
    /Provider rejected the API credentials/
  );
});


test("advertises the expanded hosted model provider catalog without marking credentials connected", async () => {
  const { listModelProviders } = await import("../src/provider-vault.js");
  const providers = listModelProviders();
  const byId = new Map(providers.map(provider => [provider.id, provider]));
  for (const id of ["mistral", "deepseek", "xai", "together", "fireworks", "cerebras", "perplexity", "nvidia", "sambanova", "huggingface", "cohere", "nebius", "deepinfra"]) {
    assert.ok(byId.has(id), `missing provider: ${id}`);
    assert.equal(byId.get(id).connected, false, `${id} must remain disconnected until a user verifies a key`);
  }
});

test("routes DeepSeek through its own OpenAI-compatible API endpoint", async () => {
  const { runTenantModel } = await import("../src/provider-vault.js");
  let calledUrl = "";
  const result = await runTenantModel({
    provider: "deepseek",
    apiKey: "deepseek-test-key",
    model: "deepseek-chat",
    messages: [{ role: "user", content: "Hello" }],
    fetchImpl: async (url, init) => {
      calledUrl = String(url);
      assert.equal(init.headers.Authorization, "Bearer deepseek-test-key");
      return Response.json({ choices: [{ message: { content: "Hello from DeepSeek" } }] });
    }
  });
  assert.equal(calledUrl, "https://api.deepseek.com/v1/chat/completions");
  assert.equal(result.text, "Hello from DeepSeek");
});

test("routes Cohere through its compatibility chat endpoint", async () => {
  const { runTenantModel } = await import("../src/provider-vault.js");
  let calledUrl = "";
  const result = await runTenantModel({
    provider: "cohere",
    apiKey: "cohere-test-key",
    model: "command-a-plus-05-2026",
    messages: [{ role: "user", content: "Hello" }],
    fetchImpl: async (url, init) => {
      calledUrl = String(url);
      assert.equal(init.headers.Authorization, "Bearer cohere-test-key");
      return Response.json({ choices: [{ message: { content: "Hello from Cohere" } }] });
    }
  });
  assert.equal(calledUrl, "https://api.cohere.ai/compatibility/v1/chat/completions");
  assert.equal(result.text, "Hello from Cohere");
});
