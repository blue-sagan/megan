import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cloudflareConnectionStatus,
  listCloudflareWorkers,
  listCloudflareDeployments
} from "../src/cloudflare.js";

test("reports Cloudflare as disconnected until both account ID and token exist", () => {
  assert.deepEqual(cloudflareConnectionStatus({}), {
    configured: false, connected: false, mode: "read_only"
  });
  assert.equal(cloudflareConnectionStatus({ CLOUDFLARE_ACCOUNT_ID: "account" }).connected, false);
});

test("lists safe Worker metadata through the Cloudflare API without exposing the token", async () => {
  let request;
  const result = await listCloudflareWorkers({
    CLOUDFLARE_ACCOUNT_ID: "account-123",
    CLOUDFLARE_API_TOKEN: "server-only-token"
  }, async (url, init) => {
    request = { url, init };
    return Response.json({ success: true, result: [{
      id: "megan-assistant", etag: "etag", modified_on: "2026-12-04T00:00:00Z",
      created_on: "2026-11-01T00:00:00Z", usage_model: "standard",
      compatibility_date: "2026-12-01"
    }] });
  });
  assert.equal(new URL(request.url).origin, "https://api.cloudflare.com");
  assert.equal(new URL(request.url).pathname, "/client/v4/accounts/account-123/workers/scripts");
  assert.equal(request.init.method, "GET");
  assert.equal(request.init.headers.Authorization, "Bearer server-only-token");
  assert.deepEqual(result.workers, [{
    id: "megan-assistant", modified_on: "2026-12-04T00:00:00Z",
    created_on: "2026-11-01T00:00:00Z", usage_model: "standard",
    compatibility_date: "2026-12-01"
  }]);
  assert.equal(JSON.stringify(result).includes("server-only-token"), false);
});

test("rejects Worker script identifiers outside the safe name format", async () => {
  await assert.rejects(
    () => listCloudflareDeployments({
      CLOUDFLARE_ACCOUNT_ID: "account-123", CLOUDFLARE_API_TOKEN: "token"
    }, "../evil", async () => Response.json({ success: true, result: [] })),
    error => error.status === 422
  );
});

test("lists deployment metadata using a fixed Cloudflare API origin", async () => {
  let request;
  const result = await listCloudflareDeployments({
    CLOUDFLARE_ACCOUNT_ID: "account-123", CLOUDFLARE_API_TOKEN: "token"
  }, "megan-assistant", async (url, init) => {
    request = { url, init };
    return Response.json({ success: true, result: [{
      id: "deployment-1", source: "api", strategy: "percentage",
      created_on: "2026-12-04T00:00:00Z", versions: [{ version_id: "v1", percentage: 100 }]
    }] });
  });
  assert.equal(new URL(request.url).origin, "https://api.cloudflare.com");
  assert.equal(new URL(request.url).pathname, "/client/v4/accounts/account-123/workers/scripts/megan-assistant/deployments");
  assert.equal(request.init.method, "GET");
  assert.equal(result.deployments[0].id, "deployment-1");
  assert.equal(result.deployments[0].versions[0].percentage, 100);
});

test("does not leak Cloudflare provider error bodies", async () => {
  await assert.rejects(
    () => listCloudflareWorkers({
      CLOUDFLARE_ACCOUNT_ID: "account-123", CLOUDFLARE_API_TOKEN: "token"
    }, async () => new Response("private provider diagnostic", { status: 403 })),
    error => error.status === 502 && !error.message.includes("private provider diagnostic")
  );
});


test("GitHub and Cloudflare integration endpoints require an authenticated Google session", async () => {
  const { handleRequest } = await import("../src/index.js");
  const env = {
    GITHUB_TOKEN: "github-token",
    CLOUDFLARE_API_TOKEN: "cloudflare-token",
    CLOUDFLARE_ACCOUNT_ID: "account-123"
  };
  const paths = [
    "/api/integrations/github/status",
    "/api/integrations/github/repos",
    "/api/integrations/github/issues?repository=blue-sagan/megan",
    "/api/integrations/github/pull-requests?repository=blue-sagan/megan",
    "/api/integrations/cloudflare/status",
    "/api/integrations/cloudflare/workers",
    "/api/integrations/cloudflare/deployments?script=megan-assistant"
  ];
  for (const path of paths) {
    const response = await handleRequest(
      new Request("https://megan.melyqratech.site" + path),
      env
    );
    assert.equal(response.status, 401, path + " must require a Google session");
  }
});
