import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";
import { createAccessFixture } from "./helpers.js";

test("keeps owner-managed GitHub and Cloudflare tokens private from other tenants", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken({ email: "customer@example.test" });
  const response = await handleRequest(
    new Request("https://agent.example.test/api/integrations/github/repos", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    {
      ...fixture.env,
      MEGAN_PLATFORM_OWNER_EMAIL: "owner@example.test",
      GITHUB_TOKEN: "owner-private-github-token",
      CLOUDFLARE_API_TOKEN: "owner-private-cloudflare-token",
      CLOUDFLARE_ACCOUNT_ID: "owner-account"
    },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 403);
  assert.match((await response.json()).detail, /owner-managed integration is private/);
});

test("allows the configured platform owner to retain existing read-only integrations", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken({ email: "owner@example.test" });
  const response = await handleRequest(
    new Request("https://agent.example.test/api/integrations/github/status", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    {
      ...fixture.env,
      MEGAN_PLATFORM_OWNER_EMAIL: "owner@example.test",
      GITHUB_TOKEN: "owner-private-github-token"
    },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).connected, true);
});
