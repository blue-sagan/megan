import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";

const encryptionKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

test("workspace WhatsApp APIs require authentication", async () => {
  const env = {
    DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) },
    MEGAN_INTEGRATION_ENCRYPTION_KEY: encryptionKey
  };
  const paths = [
    ["/api/workspace/whatsapp/status", "GET"],
    ["/api/workspace/whatsapp/messages", "GET"],
    ["/api/workspace/whatsapp/connect", "POST"],
    ["/api/workspace/whatsapp", "DELETE"],
    ["/api/actions/00000000-0000-4000-8000-000000000000/execute", "POST"]
  ];
  for (const [path, method] of paths) {
    const response = await handleRequest(new Request("https://megan.melyqratech.site" + path, {
      method,
      ...(method === "POST" ? {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      } : {})
    }), env);
    assert.equal(response.status, 401, path + " must require Google sign-in");
  }
});

test("Meta callback uses a public high-entropy path while a non-existent callback remains unavailable", async () => {
  const env = {
    DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) },
    MEGAN_INTEGRATION_ENCRYPTION_KEY: encryptionKey
  };
  const callback = "/api/webhooks/whatsapp/" + "a".repeat(43);
  const publicWebhook = await handleRequest(new Request("https://megan.melyqratech.site" + callback), env);
  assert.equal(publicWebhook.status, 404);
  assert.match(await publicWebhook.text(), /WhatsApp webhook not found/);
});
