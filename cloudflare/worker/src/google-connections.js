import {
  buildGoogleAuthorizationUrl,
  createPkcePair,
  GOOGLE_SCOPES,
  decryptSecret,
  encryptSecret,
  hashOAuthState,
  safeTokenExpiry
} from "./google-oauth.js";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";
const CALLBACK_PATH = "/api/connections/google/callback";

function httpError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function requireGoogleConfig(env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_TOKEN_ENCRYPTION_KEY) {
    throw httpError("Google connection setup is incomplete. Configure GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_TOKEN_ENCRYPTION_KEY in Cloudflare Worker secrets.", 503);
  }
  return true;
}

function callbackUrl(request) {
  return new URL(CALLBACK_PATH, new URL(request.url).origin).toString();
}

export async function startGoogleConnection({ request, env, identity, db, cryptoImpl = globalThis.crypto, now = Date.now() }) {
  requireGoogleConfig(env);
  const stateBytes = cryptoImpl.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of stateBytes) binary += String.fromCharCode(byte);
  const state = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  const stateHash = await hashOAuthState(state, cryptoImpl);
  const pkce = await createPkcePair(cryptoImpl);
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + 10 * 60 * 1000).toISOString();

  await db.prepare(
    "DELETE FROM google_oauth_states WHERE expires_at <= ?"
  ).bind(createdAt).run();
  await db.prepare(
    `INSERT INTO google_oauth_states (state_hash, owner_id, code_verifier, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).bind(stateHash, identity.id, pkce.verifier, expiresAt, createdAt).run();

  const authorizationUrl = buildGoogleAuthorizationUrl({
    clientId: env.GOOGLE_CLIENT_ID,
    redirectUri: callbackUrl(request),
    state,
    challenge: pkce.challenge
  });
  return Response.redirect(authorizationUrl, 302);
}

export async function completeGoogleConnection({ request, env, identity, db, fetchImpl = fetch, cryptoImpl = globalThis.crypto, now = Date.now() }) {
  requireGoogleConfig(env);
  const url = new URL(request.url);
  const state = url.searchParams.get("state") || "";
  if (!state) throw httpError("Google OAuth state is missing.", 400);
  const stateHash = await hashOAuthState(state, cryptoImpl);
  const timestamp = new Date(now).toISOString();
  const pending = await db.prepare(
    `DELETE FROM google_oauth_states
      WHERE state_hash = ? AND owner_id = ? AND expires_at > ?
      RETURNING code_verifier`
  ).bind(stateHash, identity.id, timestamp).first();

  if (!pending?.code_verifier) {
    throw httpError("Google authorization expired or did not match this signed-in account. Start the connection again.", 403);
  }
  if (url.searchParams.has("error")) {
    throw httpError("Google authorization was cancelled or denied.", 400);
  }
  const code = url.searchParams.get("code") || "";
  if (!code || code.length > 4096) throw httpError("Google authorization code is missing or invalid.", 400);

  const tokenResponse = await fetchImpl(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callbackUrl(request),
      grant_type: "authorization_code",
      code_verifier: pending.code_verifier
    })
  });
  const tokens = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || typeof tokens.access_token !== "string" || typeof tokens.refresh_token !== "string") {
    throw httpError("Google did not return the required offline access grant. Reconnect and approve the requested permissions.", 502);
  }
  const expiresAtMs = safeTokenExpiry(tokens.expires_in, now);
  if (!expiresAtMs) throw httpError("Google returned an invalid access-token lifetime.", 502);

  const [encryptedAccessToken, encryptedRefreshToken] = await Promise.all([
    encryptSecret(tokens.access_token, env.GOOGLE_TOKEN_ENCRYPTION_KEY, cryptoImpl),
    encryptSecret(tokens.refresh_token, env.GOOGLE_TOKEN_ENCRYPTION_KEY, cryptoImpl)
  ]);

  let accountEmail = null;
  try {
    const profileResponse = await fetchImpl(USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${tokens.access_token}` }
    });
    if (profileResponse.ok) {
      const profile = await profileResponse.json();
      if (typeof profile.email === "string" && profile.email.length <= 320) accountEmail = profile.email;
    }
  } catch {
    // Account email is optional; token storage must not fail solely because profile lookup is unavailable.
  }

  const grantedScopes = typeof tokens.scope === "string" && tokens.scope.trim()
    ? tokens.scope.trim().split(/\s+/)
    : [...GOOGLE_SCOPES];
  if (grantedScopes.some(scope => !GOOGLE_SCOPES.includes(scope))) {
    await fetchImpl("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: tokens.access_token })
    }).catch(() => {});
    throw httpError("Google returned permissions beyond Megan's read-only allowlist. No credentials were stored.", 403);
  }
  const scope = grantedScopes.join(" ");
  const updatedAt = new Date(now).toISOString();
  await db.prepare(
    `INSERT INTO google_connections
      (owner_id, account_email, scopes, encrypted_access_token, encrypted_refresh_token, access_token_expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id) DO UPDATE SET
       account_email = excluded.account_email,
       scopes = excluded.scopes,
       encrypted_access_token = excluded.encrypted_access_token,
       encrypted_refresh_token = excluded.encrypted_refresh_token,
       access_token_expires_at = excluded.access_token_expires_at,
       updated_at = excluded.updated_at`
  ).bind(
    identity.id, accountEmail, scope, encryptedAccessToken, encryptedRefreshToken,
    new Date(expiresAtMs).toISOString(), updatedAt, updatedAt
  ).run();

  return Response.redirect(new URL("/?google=connected", url.origin).toString(), 303);
}

export async function getGoogleConnectionStatus({ db, identity }) {
  const row = await db.prepare(
    `SELECT account_email, scopes, access_token_expires_at, created_at, updated_at
       FROM google_connections WHERE owner_id = ?`
  ).bind(identity.id).first();
  if (!row) return { provider: "google", connected: false, services: { gmail: false, calendar: false } };
  const scopes = new Set(String(row.scopes || "").split(/\s+/).filter(Boolean));
  return {
    provider: "google",
    connected: true,
    account_email: row.account_email || null,
    services: {
      gmail: scopes.has("https://www.googleapis.com/auth/gmail.readonly"),
      calendar: scopes.has("https://www.googleapis.com/auth/calendar.events.readonly")
    },
    access_token_expires_at: row.access_token_expires_at,
    connected_at: row.created_at,
    updated_at: row.updated_at
  };
}

export async function disconnectGoogleConnection({ db, identity, env = {}, fetchImpl = fetch, cryptoImpl = globalThis.crypto }) {
  const existing = await db.prepare(
    "SELECT encrypted_refresh_token FROM google_connections WHERE owner_id = ?"
  ).bind(identity.id).first();

  let providerRevoked = false;
  if (existing?.encrypted_refresh_token && env.GOOGLE_TOKEN_ENCRYPTION_KEY) {
    try {
      const refreshToken = await decryptSecret(
        existing.encrypted_refresh_token,
        env.GOOGLE_TOKEN_ENCRYPTION_KEY,
        cryptoImpl
      );
      const response = await fetchImpl("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refreshToken })
      });
      providerRevoked = response.ok;
    } catch {
      providerRevoked = false;
    }
  }

  const result = await db.prepare(
    "DELETE FROM google_connections WHERE owner_id = ?"
  ).bind(identity.id).run();
  await db.prepare(
    "DELETE FROM google_oauth_states WHERE owner_id = ?"
  ).bind(identity.id).run();
  return {
    disconnected: Number(result.meta?.changes || 0) > 0,
    provider_revoked: providerRevoked
  };
}

export async function getGoogleAccessToken({ db, identity, env, fetchImpl = fetch, cryptoImpl = globalThis.crypto, now = Date.now() }) {
  requireGoogleConfig(env);
  const row = await db.prepare(
    `SELECT encrypted_access_token, encrypted_refresh_token, access_token_expires_at
       FROM google_connections WHERE owner_id = ?`
  ).bind(identity.id).first();
  if (!row) throw httpError("Google account is not connected.", 404);

  const expiresAt = Date.parse(row.access_token_expires_at || "");
  if (Number.isFinite(expiresAt) && expiresAt > now + 60_000) {
    return decryptSecret(row.encrypted_access_token, env.GOOGLE_TOKEN_ENCRYPTION_KEY, cryptoImpl);
  }

  const refreshToken = await decryptSecret(row.encrypted_refresh_token, env.GOOGLE_TOKEN_ENCRYPTION_KEY, cryptoImpl);
  const response = await fetchImpl(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    })
  });
  const tokens = await response.json().catch(() => ({}));
  if (!response.ok || typeof tokens.access_token !== "string") {
    throw httpError("Google access could not be refreshed. Reconnect the Google account.", 502);
  }
  const nextExpiry = safeTokenExpiry(tokens.expires_in, now);
  if (!nextExpiry) throw httpError("Google returned an invalid access-token lifetime.", 502);
  const encryptedAccess = await encryptSecret(tokens.access_token, env.GOOGLE_TOKEN_ENCRYPTION_KEY, cryptoImpl);
  await db.prepare(
    "UPDATE google_connections SET encrypted_access_token = ?, access_token_expires_at = ?, updated_at = ? WHERE owner_id = ?"
  ).bind(encryptedAccess, new Date(nextExpiry).toISOString(), new Date(now).toISOString(), identity.id).run();
  return tokens.access_token;
}
