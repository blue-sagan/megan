import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";

test("Supabase project and credential routes require an authenticated Google session", async () => {
  let outboundRequests = 0;
  const env = {
    DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) },
    MEGAN_INTEGRATION_ENCRYPTION_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")
  };
  const paths = [
    ["/api/integrations/supabase/status", "GET"],
    ["/api/integrations/supabase/projects", "GET"],
    ["/api/integrations/supabase/connect", "POST"],
    ["/api/integrations/supabase", "DELETE"]
  ];
  for (const [path, method] of paths) {
    const response = await handleRequest(new Request("https://megan.melyqratech.site" + path, {
      method,
      ...(method === "POST" ? {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ access_token: "sbp_private_test_token_123456789" })
      } : {})
    }), env, {
      fetchImpl: async () => {
        outboundRequests += 1;
        return Response.json([]);
      }
    });
    assert.equal(response.status, 401, path + " must require Google sign-in");
  }
  assert.equal(outboundRequests, 0, "unauthenticated requests must not contact Supabase");
});
