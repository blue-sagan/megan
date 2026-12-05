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
