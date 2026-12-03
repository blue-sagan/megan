import assert from "node:assert/strict";
import { test } from "node:test";
import { webcrypto } from "node:crypto";
import {
  GOOGLE_SCOPES,
  createPkcePair,
  buildGoogleAuthorizationUrl,
  encryptSecret,
  decryptSecret,
  safeTokenExpiry
} from "../src/google-oauth.js";
import {
  startGoogleConnection,
  completeGoogleConnection,
  getGoogleConnectionStatus,
  disconnectGoogleConnection
} from "../src/google-connections.js";

const cryptoImpl = webcrypto;
const encryptionKey = Buffer.from(cryptoImpl.getRandomValues(new Uint8Array(32))).toString("base64");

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
  const pair = await createPkcePair(cryptoImpl);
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
  const encrypted = await encryptSecret("refresh-token-secret", encryptionKey, cryptoImpl);
  assert.notEqual(encrypted, "refresh-token-secret");
  assert.equal(await decryptSecret(encrypted, encryptionKey, cryptoImpl), "refresh-token-secret");
});

test("rejects invalid encryption keys and corrupted ciphertext", async () => {
  await assert.rejects(() => encryptSecret("token", "not-a-key", cryptoImpl));
  await assert.rejects(() => decryptSecret("not-valid-ciphertext", encryptionKey, cryptoImpl));
});

test("token expiry is bounded and derived from provider expires_in", () => {
  assert.equal(safeTokenExpiry(3600, 1000), 3601000);
  assert.equal(safeTokenExpiry("3600", 1000), null);
  assert.equal(safeTokenExpiry(0, 1000), null);
  assert.equal(safeTokenExpiry(999999999, 1000), null);
});

test("start Google OAuth stores a hashed one-time state and returns a PKCE redirect", async () => {
  const calls = [];
  const db = { prepare(sql) { return { bind(...values) { calls.push({ sql, values }); return {
    run: async () => ({ success: true })
  }; } }; } };
  const response = await startGoogleConnection({
    request: new Request("https://megan.example.test/api/connections/google/start"),
    env: { GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret", GOOGLE_TOKEN_ENCRYPTION_KEY: encryptionKey },
    identity: { id: "owner-123" },
    db,
    cryptoImpl,
    now: 1000
  });
  assert.equal(response.status, 302);
  const url = new URL(response.headers.get("Location"));
  assert.equal(url.searchParams.get("client_id"), "client-id");
  assert.equal(calls.length, 2);
  assert.match(calls[1].sql, /INSERT INTO google_oauth_states/);
  assert.equal(calls[1].values[1], "owner-123");
  assert.notEqual(calls[1].values[0], url.searchParams.get("state"));
  assert.match(calls[1].values[2], /^[A-Za-z0-9_-]{43,128}$/);
  assert.equal(calls[1].values[3], "1970-01-01T00:10:01.000Z");
});

test("Google callback consumes state and persists only encrypted credentials for the same owner", async () => {
  const calls = [];
  const db = { prepare(sql) { return { bind(...values) { return {
    first: async () => {
      calls.push({ sql, values });
      if (sql.includes("DELETE FROM google_oauth_states")) return { code_verifier: "pkce-verifier" };
      return null;
    },
    run: async () => { calls.push({ sql, values }); return { success: true, meta: { changes: 1 } }; }
  }; } }; } };
  const fetchImpl = async (url, options) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      assert.equal(options.method, "POST");
      const body = new URLSearchParams(options.body);
      assert.equal(body.get("code_verifier"), "pkce-verifier");
      return Response.json({
        access_token: "access-secret",
        refresh_token: "refresh-secret",
        expires_in: 3600,
        scope: GOOGLE_SCOPES.join(" ")
      });
    }
    return Response.json({ email: "owner@gmail.test" });
  };
  const response = await completeGoogleConnection({
    request: new Request("https://megan.example.test/api/connections/google/callback?code=auth-code&state=abcdefghijklmnopqrstuvwxyz0123456789"),
    env: { GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret", GOOGLE_TOKEN_ENCRYPTION_KEY: encryptionKey },
    identity: { id: "owner-123" },
    db, fetchImpl, cryptoImpl, now: 1000
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("Location"), "https://megan.example.test/?google=connected");
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /DELETE FROM google_oauth_states/);
  assert.equal(calls[0].values[1], "owner-123");
  const insert = calls[1];
  assert.match(insert.sql, /INSERT INTO google_connections/);
  assert.equal(insert.values[0], "owner-123");
  assert.equal(insert.values[1], "owner@gmail.test");
  assert.notEqual(insert.values[3], "access-secret");
  assert.notEqual(insert.values[4], "refresh-secret");
  assert.equal(await decryptSecret(insert.values[3], encryptionKey, cryptoImpl), "access-secret");
  assert.equal(await decryptSecret(insert.values[4], encryptionKey, cryptoImpl), "refresh-secret");
});

test("rejects and revokes tokens carrying permissions outside the read-only allowlist", async () => {
  let storedCredentials = false;
  let revoked = false;
  const db = { prepare(sql) { return { bind() { return {
    first: async () => ({ code_verifier: "pkce-verifier" }),
    run: async () => { if (sql.includes("INSERT INTO google_connections")) storedCredentials = true; return { success: true }; }
  }; } }; } };
  const fetchImpl = async url => {
    if (String(url).includes("/token")) {
      return Response.json({
        access_token: "overbroad-access-token",
        refresh_token: "overbroad-refresh-token",
        expires_in: 3600,
        scope: [...GOOGLE_SCOPES, "https://www.googleapis.com/auth/gmail.send"].join(" ")
      });
    }
    if (String(url).includes("/revoke")) {
      revoked = true;
      return new Response(null, { status: 200 });
    }
    throw new Error("Unexpected provider request");
  };
  await assert.rejects(() => completeGoogleConnection({
    request: new Request("https://megan.example.test/api/connections/google/callback?code=auth-code&state=abcdefghijklmnopqrstuvwxyz0123456789"),
    env: { GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret", GOOGLE_TOKEN_ENCRYPTION_KEY: encryptionKey },
    identity: { id: "owner-123" },
    db, fetchImpl, cryptoImpl, now: 1000
  }), /permissions beyond Megan's read-only allowlist/);
  assert.equal(revoked, true);
  assert.equal(storedCredentials, false);
});

test("disconnect revokes the provider refresh token and removes local encrypted credentials", async () => {
  const encryptedRefresh = await encryptSecret("provider-refresh-token", encryptionKey, cryptoImpl);
  const calls = [];
  const db = { prepare(sql) { return { bind(...values) { return {
    first: async () => ({ encrypted_refresh_token: encryptedRefresh }),
    run: async () => { calls.push({ sql, values }); return { success: true, meta: { changes: 1 } }; }
  }; } }; } };
  let revoked = false;
  const result = await disconnectGoogleConnection({
    db,
    identity: { id: "owner-123" },
    env: { GOOGLE_TOKEN_ENCRYPTION_KEY: encryptionKey },
    cryptoImpl,
    fetchImpl: async (url, options) => {
      assert.equal(String(url), "https://oauth2.googleapis.com/revoke");
      assert.equal(new URLSearchParams(options.body).get("token"), "provider-refresh-token");
      revoked = true;
      return new Response(null, { status: 200 });
    }
  });
  assert.deepEqual(result, { disconnected: true, provider_revoked: true });
  assert.equal(revoked, true);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.values[0] === "owner-123"));
});

test("connection status exposes service grants but never token material", async () => {
  const db = { prepare(sql) { return { bind(owner) { assert.equal(owner, "owner-123"); return {
    first: async () => ({
      account_email: "owner@gmail.test",
      scopes: GOOGLE_SCOPES.join(" "),
      access_token_expires_at: "2026-12-03T04:00:00.000Z",
      created_at: "2026-12-03T03:00:00.000Z",
      updated_at: "2026-12-03T03:00:00.000Z",
      encrypted_access_token: "must-not-be-returned"
    })
  }; } }; } };
  const status = await getGoogleConnectionStatus({ db, identity: { id: "owner-123" } });
  assert.equal(status.connected, true);
  assert.equal(status.services.gmail, true);
  assert.equal(status.services.calendar, true);
  assert.equal(JSON.stringify(status).includes("must-not-be-returned"), false);
});
