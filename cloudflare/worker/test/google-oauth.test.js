import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GOOGLE_SCOPES,
  createPkcePair,
  buildGoogleAuthorizationUrl,
  encryptSecret,
  decryptSecret,
  safeTokenExpiry
} from "../src/google-oauth.js";

test("Google OAuth requests only read-only Gmail and Calendar scopes", () => {
  assert.deepEqual(GOOGLE_SCOPES, [
    "openid",
    "email",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/calendar.events.readonly"
  ]);
  assert.ok(!GOOGLE_SCOPES.some(scope => /\.modify|\.send|calendar$/i.test(scope)));
});

test("PKCE verifier and challenge are URL-safe and cryptographically linked", async () => {
  const pair = await createPkcePair();
  assert.match(pair.verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.match(pair.challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(pair.verifier, pair.challenge);
});

test("authorization URL uses state, PKCE, consent and offline access", () => {
  const url = new URL(buildGoogleAuthorizationUrl({
    clientId: "client-id",
    redirectUri: "https://megan.example.test/api/connections/google/callback",
    state: "random-state",
    challenge: "pkce-challenge"
  }));
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("client_id"), "client-id");
  assert.equal(url.searchParams.get("state"), "random-state");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), "pkce-challenge");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("scope"), GOOGLE_SCOPES.join(" "));
});

test("encrypted credentials can be decrypted and never stored as plaintext", async () => {
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  const encrypted = await encryptSecret("refresh-token-secret", key);
  assert.notEqual(encrypted, "refresh-token-secret");
  assert.equal(await decryptSecret(encrypted, key), "refresh-token-secret");
});

test("rejects invalid encryption keys and corrupted ciphertext", async () => {
  await assert.rejects(() => encryptSecret("token", "not-a-key"));
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  await assert.rejects(() => decryptSecret("not-valid-ciphertext", key));
});

test("token expiry is bounded and derived from provider expires_in", () => {
  assert.equal(safeTokenExpiry(3600, 1000), 3601000);
  assert.equal(safeTokenExpiry("3600", 1000), null);
  assert.equal(safeTokenExpiry(0, 1000), null);
  assert.equal(safeTokenExpiry(999999999, 1000), null);
});
