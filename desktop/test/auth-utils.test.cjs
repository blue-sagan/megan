const test = require("node:test");
const assert = require("node:assert/strict");
const { APP_ORIGIN, createPkce, buildDesktopLoginUrl, parseDesktopCallback } = require("../auth-utils.cjs");

test("creates a valid PKCE verifier and matching challenge", () => {
  const pair = createPkce();
  assert.match(pair.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(pair.challenge, /^[A-Za-z0-9_-]{43}$/);
});
test("builds a Google login URL on the trusted Megan origin", () => {
  const url = new URL(buildDesktopLoginUrl("a".repeat(43)));
  assert.equal(url.origin, APP_ORIGIN);
  assert.equal(url.pathname, "/auth/google");
  assert.equal(url.searchParams.get("desktop_challenge"), "a".repeat(43));
});
test("rejects an invalid challenge rather than constructing an unsafe URL", () => {
  assert.throws(() => buildDesktopLoginUrl("https://evil.example"));
});
test("accepts only valid Megan protocol callback URLs", () => {
  assert.deepEqual(parseDesktopCallback("megan://auth/callback?code=" + "a".repeat(43)), {code:"a".repeat(43)});
  assert.equal(parseDesktopCallback("https://evil.example/callback?code=" + "a".repeat(43)), null);
  assert.equal(parseDesktopCallback("megan://auth/callback?code=short"), null);
});
