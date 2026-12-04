import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildGoogleAuthorizationUrl,
  createPkcePair,
  encryptSecret,
  decryptSecret,
  refreshGoogleAccessToken,
  hasGoogleReadScopes,
  hasGoogleDriveReadScope
} from "../src/google-oauth.js";

test("builds a Google authorization URL with only read-only Gmail and Calendar scopes", () => {
  const url = new URL(buildGoogleAuthorizationUrl({
    clientId: "client-id",
    redirectUri: "https://megan.example/api/integrations/google/callback",
    state: "opaque-state",
    codeChallenge: "challenge"
  }));
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("client_id"), "client-id");
  assert.equal(url.searchParams.get("state"), "opaque-state");
  assert.equal(url.searchParams.get("code_challenge"), "challenge");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.deepEqual(url.searchParams.get("scope").split(" "), [
    "openid",
    "email",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/drive.metadata.readonly"
  ]);
});

test("creates independent valid PKCE verifier and challenge values", async () => {
  const pair = await createPkcePair();
  assert.match(pair.verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.match(pair.challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(pair.verifier, pair.challenge);
});

test("encrypts and decrypts refresh tokens without storing plaintext", async () => {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const encrypted = await encryptSecret("refresh-token-example", key);
  assert.notEqual(encrypted, "refresh-token-example");
  assert.equal(await decryptSecret(encrypted, key), "refresh-token-example");
});

test("rejects tampered ciphertext and invalid encryption keys", async () => {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const encrypted = await encryptSecret("refresh-token-example", key);
  await assert.rejects(() => decryptSecret(encrypted.slice(0, -2) + "AA", key));
  await assert.rejects(() => encryptSecret("token", new Uint8Array(8)));
});

test("does not expose a Google connection when required OAuth secrets are missing", async () => {
  const { handleRequest } = await import("../src/index.js");
  const { createAccessFixture } = await import("./helpers.js");
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/integrations/google/connect", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, DB: { prepare() { throw new Error("Database should not be accessed before config validation"); } } },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 503);
  assert.match((await response.json()).detail, /client ID is not configured/);
});

test("refreshes a Google access token using the encrypted refresh token", async () => {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const encrypted = await encryptSecret("refresh-token", key);
  let requested = null;
  const token = await refreshGoogleAccessToken({
    encryptedRefreshToken: encrypted,
    encryptionKey: key,
    clientId: "client-id",
    clientSecret: "client-secret",
    fetchImpl: async (url, init) => {
      requested = { url, init };
      return Response.json({ access_token: "short-lived-access-token", expires_in: 3600 });
    }
  });
  assert.equal(token.access_token, "short-lived-access-token");
  assert.equal(requested.url, "https://oauth2.googleapis.com/token");
  assert.equal(new URLSearchParams(requested.init.body).get("refresh_token"), "refresh-token");
  assert.equal(new URLSearchParams(requested.init.body).get("grant_type"), "refresh_token");
});

test("does not return access tokens when Google refresh fails", async () => {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const encrypted = await encryptSecret("refresh-token", key);
  await assert.rejects(() => refreshGoogleAccessToken({
    encryptedRefreshToken: encrypted,
    encryptionKey: key,
    clientId: "client-id",
    clientSecret: "client-secret",
    fetchImpl: async () => Response.json({ error: "invalid_grant" }, { status: 400 })
  }), /Google token refresh failed/);
});

test("requires both read-only Google scopes before activating the connection", () => {
  assert.equal(hasGoogleReadScopes("openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly"), true);
  assert.equal(hasGoogleReadScopes("https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly"), true);
  assert.equal(hasGoogleReadScopes("openid email https://www.googleapis.com/auth/gmail.readonly"), false);
  assert.equal(hasGoogleReadScopes("openid email"), false);
});


test("does not consume a pending OAuth state when the callback belongs to another Access user", async () => {
  const { handleRequest } = await import("../src/index.js");
  const { createAccessFixture } = await import("./helpers.js");
  const fixture = await createAccessFixture();
  const token = await fixture.signToken({ sub: "different-user", email: "other@example.test" });
  let stateConsumed = false;
  const pendingState = {
    owner_id: "user-subject-123",
    code_verifier: "stored-pkce-verifier",
    expires_at: new Date(Date.now() + 60_000).toISOString()
  };
  const db = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (sql.startsWith("SELECT owner_id, code_verifier")) return pendingState;
              if (sql.startsWith("DELETE FROM oauth_states")) {
                stateConsumed = true;
                return pendingState;
              }
              throw new Error("Unexpected SQL in OAuth state test.");
            }
          };
        }
      };
    }
  };
  const env = {
    ...fixture.env,
    DB: db,
    GOOGLE_CLIENT_ID: "client-id",
    GOOGLE_CLIENT_SECRET: "client-secret",
    GOOGLE_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"),
    GOOGLE_REDIRECT_URI: "https://megan.melyqratech.site/api/integrations/google/callback"
  };
  const response = await handleRequest(
    new Request("https://megan.melyqratech.site/api/integrations/google/callback?state=opaque-state&code=authorization-code", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    env,
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 403);
  assert.equal(stateConsumed, false);
});


test("reports Google setup as incomplete until all Worker OAuth secrets are configured", async () => {
  const { handleRequest } = await import("../src/index.js");
  const { createAccessFixture } = await import("./helpers.js");
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/integrations/google/status", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    {
      ...fixture.env,
      DB: { prepare() { return { bind() { return { async first() { return null; } }; } }; } }
    },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 200);
  const status = await response.json();
  assert.equal(status.connected, false);
  assert.equal(status.configured, false);
});


test("recognizes only the least-privilege Google Drive read-only scope", () => {
  assert.equal(hasGoogleDriveReadScope("https://www.googleapis.com/auth/drive.metadata.readonly"), true);
  assert.equal(hasGoogleDriveReadScope("openid email https://www.googleapis.com/auth/drive.metadata.readonly"), true);
  assert.equal(hasGoogleDriveReadScope("https://www.googleapis.com/auth/drive.file"), false);
  assert.equal(hasGoogleDriveReadScope("https://www.googleapis.com/auth/drive.readonly"), false);
  assert.equal(hasGoogleDriveReadScope("https://www.googleapis.com/auth/drive"), false);
  assert.equal(hasGoogleDriveReadScope(""), false);
});


test("reports the provider error code when Google rejects the login token exchange", async () => {
  const { finishLogin } = await import("../src/session-auth.js");
  const db = { prepare() { return { bind() { return { async first() { return { code_verifier: "stored-verifier" }; } }; } }; } };
  const response = await finishLogin(
    new Request("https://megan.melyqratech.site/api/integrations/google/callback?state=state&code=code"),
    { DB: db, GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret" },
    async () => Response.json({ error: "invalid_client" }, { status: 401 })
  );
  assert.equal(response.status, 502);
  const message = await response.text();
  assert.match(message, /invalid_client/);
  assert.match(message, /same Google Cloud Web application OAuth client/);
});
