import assert from "node:assert/strict";
import { test } from "node:test";

import { AccessAuthError, authenticateAccessRequest } from "../src/access.js";
import { createAccessFixture } from "./helpers.js";

test("fails closed when Cloudflare Access configuration is missing", async () => {
  const request = new Request("https://agent.example.test/");
  await assert.rejects(
    authenticateAccessRequest(request, {}),
    (error) => error instanceof AccessAuthError && error.status === 503
  );
});

test("rejects requests without a Cloudflare Access assertion", async () => {
  const fixture = await createAccessFixture();
  const request = new Request("https://agent.example.test/");

  await assert.rejects(
    authenticateAccessRequest(request, fixture.env, { fetchImpl: fixture.fetchImpl }),
    (error) => error instanceof AccessAuthError && error.status === 401
  );
});

test("validates RS256 signature, issuer, audience and expiry", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const request = new Request("https://agent.example.test/", {
    headers: { "Cf-Access-Jwt-Assertion": token }
  });

  const identity = await authenticateAccessRequest(request, fixture.env, {
    fetchImpl: fixture.fetchImpl
  });

  assert.deepEqual(identity, {
    id: "user-subject-123",
    email: "owner@example.test"
  });
});

test("rejects a validly signed token with the wrong audience", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken({ aud: ["another-application"] });
  const request = new Request("https://agent.example.test/", {
    headers: { "Cf-Access-Jwt-Assertion": token }
  });

  await assert.rejects(
    authenticateAccessRequest(request, fixture.env, { fetchImpl: fixture.fetchImpl }),
    (error) => error instanceof AccessAuthError && error.status === 401
  );
});

test("rejects an expired token", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken({ exp: Math.floor(Date.now() / 1000) - 10 });
  const request = new Request("https://agent.example.test/", {
    headers: { "Cf-Access-Jwt-Assertion": token }
  });

  await assert.rejects(
    authenticateAccessRequest(request, fixture.env, { fetchImpl: fixture.fetchImpl }),
    (error) => error instanceof AccessAuthError && error.status === 401
  );
});
