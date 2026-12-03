import assert from "node:assert/strict";
import { test } from "node:test";

import { handleRequest } from "../src/index.js";
import { createAccessFixture } from "./helpers.js";

test("requires Cloudflare Access before serving the dashboard", async () => {
  let assetRequests = 0;
  const response = await handleRequest(
    new Request("https://agent.example.test/"),
    {
      ASSETS: {
        fetch: async () => {
          assetRequests += 1;
          return new Response("should not be served");
        }
      }
    }
  );

  assert.equal(response.status, 503);
  assert.equal(assetRequests, 0);
});

test("rejects a request without a signed Access assertion", async () => {
  const fixture = await createAccessFixture();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/health"),
    fixture.env,
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 401);
  assert.match((await response.json()).detail, /Authentication required/);
});

test("serves the existing /assets paths after validating Access", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  let servedPath = null;

  const response = await handleRequest(
    new Request("https://agent.example.test/assets/app.js", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    {
      ...fixture.env,
      ASSETS: {
        fetch: async (request) => {
          servedPath = new URL(request.url).pathname;
          return new Response("const app = true;");
        }
      }
    },
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 200);
  assert.equal(servedPath, "/app.js");
  assert.equal(await response.text(), "const app = true;");
});


test("rejects cross-origin state-changing requests even with an authenticated Access token", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/memories", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": "https://attacker.example.test",
        "Cf-Access-Jwt-Assertion": token
      },
      body: JSON.stringify({ category: "fact", content: "Should not be stored" })
    }),
    fixture.env,
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 403);
  assert.match((await response.json()).detail, /Cross-origin request blocked/);
});

test("returns cloud mode from the authenticated health endpoint", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/health", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    fixture.env,
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    service: "melyqra-ai-cloud",
    status: "ok",
    mode: "cloudflare",
    version: "0.1.0"
  });
});
