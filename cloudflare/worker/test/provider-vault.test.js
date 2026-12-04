import assert from "node:assert/strict";
import { test } from "node:test";
import {
  listModelProviders,
  decodeProviderEncryptionKey,
  encryptProviderSecret,
  decryptProviderSecret,
  testProviderConnection
} from "../src/provider-vault.js";

const key = crypto.getRandomValues(new Uint8Array(32));
const encodedKey = Buffer.from(key).toString("base64url");

test("lists supported AI API providers without exposing credentials", () => {
  const providers = listModelProviders();
  assert.ok(providers.some(provider => provider.id === "openai"));
  assert.ok(providers.some(provider => provider.id === "anthropic"));
  assert.ok(providers.some(provider => provider.id === "gemini"));
  assert.ok(providers.every(provider => !("api_key" in provider) && !("endpoint" in provider)));
});

test("encrypts provider credentials and decrypts only with the correct key", async () => {
  const encrypted = await encryptProviderSecret("sk-user-secret", key);
  assert.notEqual(encrypted, "sk-user-secret");
  assert.equal(await decryptProviderSecret(encrypted, key), "sk-user-secret");
  await assert.rejects(() => decryptProviderSecret(encrypted, crypto.getRandomValues(new Uint8Array(32))));
});

test("rejects unsupported providers and empty credentials", async () => {
  await assert.rejects(() => testProviderConnection({ provider: "custom-url", apiKey: "key", fetchImpl: async () => Response.json({}) }), /Unsupported/);
  await assert.rejects(() => testProviderConnection({ provider: "openai", apiKey: " ", fetchImpl: async () => Response.json({}) }), /API key/);
});

test("tests OpenAI-compatible providers against fixed provider origins", async () => {
  let calledUrl = "";
  let authorization = "";
  const result = await testProviderConnection({
    provider: "openai",
    apiKey: "sk-test",
    model: "gpt-4o-mini",
    encryptionKey: encodedKey,
    fetchImpl: async (url, init) => {
      calledUrl = String(url);
      authorization = init.headers.Authorization;
      return Response.json({ data: [{ id: "gpt-4o-mini" }] });
    }
  });
  assert.equal(calledUrl, "https://api.openai.com/v1/models");
  assert.equal(authorization, "Bearer sk-test");
  assert.equal(result.provider, "openai");
  assert.equal(result.model, "gpt-4o-mini");
  assert.equal(result.connected, true);
  assert.equal(JSON.stringify(result).includes("sk-test"), false);
});

test("reports provider authentication failures without returning provider response bodies", async () => {
  const result = await testProviderConnection({
    provider: "groq",
    apiKey: "invalid",
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: "invalid key invalid" } }), { status: 401 })
  });
  assert.equal(result.connected, false);
  assert.match(result.message, /credentials/);
  assert.equal(JSON.stringify(result).includes("invalid key"), false);
});


test("decodes a 32-byte Base64URL provider encryption secret", () => {
  assert.equal(decodeProviderEncryptionKey(encodedKey).byteLength, 32);
});
