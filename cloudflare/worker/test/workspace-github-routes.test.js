import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";

test("workspace GitHub routes require the active Google session before any outbound request", async () => {
  let outboundRequests = 0;
  const env = {
    DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) },
    MEGAN_INTEGRATION_ENCRYPTION_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")
  };
  const paths = [
    ["/api/workspace/github/status", "GET"],
    ["/api/workspace/github/repos", "GET"],
    ["/api/workspace/github/issues?repository=owner%2Frepo", "GET"],
    ["/api/workspace/github/pull-requests?repository=owner%2Frepo", "GET"],
    ["/api/workspace/github/branches?repository=owner%2Frepo", "GET"],
    ["/api/workspace/github/commits?repository=owner%2Frepo", "GET"],
    ["/api/workspace/github/connect", "POST"],
    ["/api/workspace/github", "DELETE"]
  ];
  for (const [path, method] of paths) {
    const response = await handleRequest(new Request("https://megan.melyqratech.site" + path, {
      method,
      ...(method === "POST" ? {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ access_token: "github_pat_" + "a".repeat(65) })
      } : {})
    }), env, {
      fetchImpl: async () => {
        outboundRequests += 1;
        return Response.json([]);
      }
    });
    assert.equal(response.status, 401, path + " must require Google sign-in");
  }
  assert.equal(outboundRequests, 0, "unauthenticated requests must not contact GitHub");
});
