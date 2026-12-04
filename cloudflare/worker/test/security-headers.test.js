import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";
import { createAccessFixture } from "./helpers.js";

const expectedHeaders = {
  "content-security-policy": /default-src 'self'/,
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "permissions-policy": /microphone=\(self\)/,
  "strict-transport-security": /max-age=/
};

test("applies browser security headers to authenticated API responses", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/health", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    {
      ...fixture.env,
      DB: { prepare: () => ({ bind() { return this; }, async first() { return null; } }) }
    },
    { fetchImpl: fixture.fetchImpl }
  );

  assert.equal(response.status, 200);
  for (const [name, expected] of Object.entries(expectedHeaders)) {
    const actual = response.headers.get(name);
    assert.ok(actual, name + " header is present");
    if (expected instanceof RegExp) assert.match(actual, expected, name);
    else assert.equal(actual, expected, name);
  }
});

test("retires the old login URL with browser security headers", async () => {
  const response = await handleRequest(
    new Request("https://agent.example.test/login"),
    {
      ASSETS: {
        fetch: async () => new Response("<!doctype html><title>Sign in</title>", {
          headers: { "Content-Type": "text/html; charset=utf-8" }
        })
      }
    }
  );

  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), "https://agent.example.test/");
  /* retired login page no longer returns HTML */
  assert.match(response.headers.get("content-security-policy") || "", /style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com/);
  for (const name of Object.keys(expectedHeaders)) {
    assert.ok(response.headers.has(name), name + " header is present");
  }
});
