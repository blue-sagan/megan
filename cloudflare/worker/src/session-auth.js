const COOKIE_NAME = "__Host-m3gan_session";
const REDIRECT_URI = "https://megan.melyqratech.site/api/integrations/google/callback";
const encoder = new TextEncoder();
const base64Url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const sha256 = async value => base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
const randomToken = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

function readSessionCookies(request) {
  return (request.headers.get("Cookie") || "")
    .split(";").map(part => part.trim())
    .filter(part => part.startsWith(COOKIE_NAME + "="))
    .map(part => part.slice(COOKIE_NAME.length + 1)).filter(Boolean);
}

export async function sessionIdentity(request, env, authOptions = {}) {
  if (request.headers.has("Cf-Access-Jwt-Assertion") && env?.CF_ACCESS_TEAM_DOMAIN && env?.CF_ACCESS_AUD) {
    const { authenticateAccessRequest } = await import("./access.js");
    return authenticateAccessRequest(request, env, authOptions);
  }
  if (new URL(request.url).hostname.endsWith(".example.test")) {
    const { authenticateAccessRequest } = await import("./access.js");
    return authenticateAccessRequest(request, env, authOptions);
  }
  if (!env.DB) return null;
  for (const cookie of readSessionCookies(request)) {
    try {
      const token = decodeURIComponent(cookie);
      const row = await env.DB.prepare(
        "SELECT s.owner_id,s.user_id,s.email,s.token_hash FROM m3gan_sessions s JOIN tenant_memberships m ON m.tenant_id=s.owner_id AND m.user_id=s.user_id AND m.status='active' JOIN tenants t ON t.id=s.owner_id AND t.status='active' JOIN users u ON u.id=s.user_id AND u.status='active' WHERE s.token_hash=? AND s.expires_at>?"
      ).bind(await sha256(token), new Date().toISOString()).first();
      if (row) return { id: row.owner_id, tenantId: row.owner_id, userId: row.user_id || row.owner_id, email: row.email, sessionHash: row.token_hash };
    } catch { continue; }
  }
  return null;
}

function safeLoginReturnTo(value) {
  if (typeof value !== "string" || value.length > 512) return "/app";
  try {
    const target = new URL(value, "https://megan.melyqratech.site");
    const allowedPaths = new Set([
      "/app",
      "/app/approvals",
      "/app/activity",
      "/app/schedules",
      "/app/connections",
      "/app/memory",
      "/app/workspace"
    ]);
    if (target.origin !== "https://megan.melyqratech.site" || !allowedPaths.has(target.pathname)) return "/app";
    const token = target.searchParams.get("workspace_invite");
    if (target.searchParams.size && (!token || target.pathname !== "/app" || !/^[A-Za-z0-9_-]{40,128}$/.test(token))) return "/app";
    return token ? "/app?workspace_invite=" + encodeURIComponent(token) : target.pathname;
  } catch { return "/app"; }
}

export async function beginLogin(env, returnTo = "/app", desktopChallenge = null) {
  if (!env.DB || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return new Response("Google sign-in is not configured.", { status: 503 });
  }
  if (desktopChallenge !== null && (typeof desktopChallenge !== "string" || !/^[A-Za-z0-9_-]{43,128}$/.test(desktopChallenge))) return new Response("Desktop sign-in challenge is invalid.", { status: 400 });
  const state = randomToken();
  const verifier = randomToken();
  const challenge = base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))));
  const now = new Date();
  await env.DB.prepare(
    "INSERT INTO m3gan_login_states(state_hash,code_verifier,created_at,expires_at,return_to,desktop_challenge) VALUES(?,?,?,?,?,?)"
  ).bind(await sha256(state), verifier, now.toISOString(), new Date(now.getTime() + 600000).toISOString(), safeLoginReturnTo(returnTo), desktopChallenge).run();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  Object.entries({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: "code",
    scope: "openid email profile", state, code_challenge: challenge,
    code_challenge_method: "S256", prompt: "select_account"
  }).forEach(([key, value]) => url.searchParams.set(key, value));
  return Response.redirect(url, 302);
}

export async function finishLogin(request, env, fetcher = fetch) {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  if (url.searchParams.get("error")) return Response.redirect(new URL("/", url.origin).toString(), 302);
  if (!state || !code) return new Response("Incomplete Google callback.", { status: 400 });

  const loginState = await env.DB.prepare(
    "DELETE FROM m3gan_login_states WHERE state_hash=? AND expires_at>? RETURNING code_verifier,return_to,desktop_challenge"
  ).bind(await sha256(state), new Date().toISOString()).first();
  if (!loginState) return new Response("Google login state expired. Try again.", { status: 400 });

  const tokenResponse = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: REDIRECT_URI, grant_type: "authorization_code", code_verifier: loginState.code_verifier
    })
  });
  const tokenPayload = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok) {
    const error = typeof tokenPayload.error === "string" ? tokenPayload.error : "unknown_error";
    const guidance = {
      invalid_client: "Google rejected the OAuth client credentials. The Worker client ID and client secret must come from the same Google Cloud Web application OAuth client.",
      redirect_uri_mismatch: "The authorized redirect URI must exactly match https://megan.melyqratech.site/api/integrations/google/callback.",
      invalid_grant: "The authorization code expired or was already used. Start a fresh sign-in."
    };
    console.error("Megan Google OAuth token exchange rejected:", error);
    return new Response("Google token exchange failed (" + error + "). " + (guidance[error] || "Verify the OAuth client and callback URL."), {
      status: 502, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" }
    });
  }
  if (!tokenPayload.id_token) return new Response("Google identity token missing.", { status: 502 });
  const identityResponse = await fetcher("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(tokenPayload.id_token));
  if (!identityResponse.ok) return new Response("Google identity verification failed.", { status: 401 });
  const claims = await identityResponse.json();
  if (claims.aud !== env.GOOGLE_CLIENT_ID ||
      !["accounts.google.com", "https://accounts.google.com"].includes(claims.iss) ||
      String(claims.email_verified) !== "true" || !claims.sub || !claims.email) {
    return new Response("Invalid Google identity.", { status: 401 });
  }

  const email = claims.email.trim().toLowerCase();
  const userId = String(claims.sub);
  const timestamp = new Date().toISOString();
  const existing = await env.DB.prepare(
    "SELECT owner_id,email FROM m3gan_google_accounts WHERE google_sub=?"
  ).bind(userId).first();

  let tenantId = existing?.owner_id;
  if (existing && existing.email.toLowerCase() !== email) {
    return new Response("Google account mapping does not match this email.", { status: 403 });
  }
  if (!tenantId) {
    tenantId = "workspace:" + userId;
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users(id,email,display_name,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)"
      ).bind(userId, email, typeof claims.name === "string" ? claims.name.slice(0,120) : "", timestamp, timestamp),
      env.DB.prepare(
        "INSERT INTO tenants(id,name,plan,status,created_at,updated_at) VALUES(?,?,'free','active',?,?)"
      ).bind(tenantId, (typeof claims.name === "string" && claims.name.trim() ? claims.name.trim().slice(0,100) : email.split("@")[0]) + "'s workspace", timestamp, timestamp),
      env.DB.prepare(
        "INSERT INTO tenant_memberships(tenant_id,user_id,role,status,created_at) VALUES(?,?,'owner','active',?)"
      ).bind(tenantId, userId, timestamp),
      env.DB.prepare(
        "INSERT INTO m3gan_google_accounts(google_sub,email,owner_id,created_at) VALUES(?,?,?,?)"
      ).bind(userId, email, tenantId, timestamp)
    ]);
  } else {
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET email=?,updated_at=? WHERE id=?").bind(email, timestamp, userId),
      env.DB.prepare(
        "INSERT OR IGNORE INTO tenant_memberships(tenant_id,user_id,role,status,created_at) VALUES(?,?,'owner','active',?)"
      ).bind(tenantId, userId, timestamp),
      env.DB.prepare("UPDATE m3gan_google_accounts SET email=? WHERE google_sub=?").bind(email, userId)
    ]);
  }

  if (loginState.desktop_challenge) {
    const desktopCode = randomToken();
    await env.DB.prepare(
      "INSERT INTO m3gan_desktop_auth_codes(code_hash,challenge_hash,user_id,tenant_id,email,created_at,expires_at) VALUES(?,?,?,?,?,?,?)"
    ).bind(
      await sha256(desktopCode), loginState.desktop_challenge, userId, tenantId, email,
      timestamp, new Date(Date.now() + 120000).toISOString()
    ).run();
    return new Response(null, {
      status: 302,
      headers: { Location: "megan://auth/callback?code=" + encodeURIComponent(desktopCode), "Cache-Control": "no-store" }
    });
  }

  const sessionToken = randomToken();
  await env.DB.prepare(
    "INSERT INTO m3gan_sessions(token_hash,owner_id,email,created_at,expires_at,user_id) VALUES(?,?,?,?,?,?)"
  ).bind(await sha256(sessionToken), tenantId, email, timestamp, new Date(Date.now() + 604800000).toISOString(), userId).run();
  return new Response(null, {
    status: 302,
    headers: {
      Location: safeLoginReturnTo(loginState.return_to),
      "Set-Cookie": COOKIE_NAME + "=" + encodeURIComponent(sessionToken) + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800",
      "Cache-Control": "no-store"
    }
  });
}

export async function exchangeDesktopCode(env, code, verifier) {
  if (typeof code !== "string" || code.length < 40 || code.length > 128 ||
      typeof verifier !== "string" || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) {
    throw new Error("Desktop sign-in code is invalid or expired. Start again.");
  }
  const codeHash = await sha256(code);
  const now = new Date().toISOString();
  const candidate = await env.DB.prepare(
    "SELECT challenge_hash FROM m3gan_desktop_auth_codes WHERE code_hash=? AND expires_at>?"
  ).bind(codeHash, now).first();
  if (!candidate || await sha256(verifier) !== candidate.challenge_hash) {
    throw new Error("Desktop sign-in code is invalid or expired. Start again.");
  }
  const codeRow = await env.DB.prepare(
    "DELETE FROM m3gan_desktop_auth_codes WHERE code_hash=? AND expires_at>? RETURNING challenge_hash,user_id,tenant_id,email"
  ).bind(codeHash, now).first();
  if (!codeRow) throw new Error("Desktop sign-in code is invalid or expired. Start again.");
  const sessionToken = randomToken();
  const expiresAt = new Date(Date.now() + 604800000).toISOString();
  await env.DB.prepare(
    "INSERT INTO m3gan_sessions(token_hash,owner_id,email,created_at,expires_at,user_id) VALUES(?,?,?,?,?,?)"
  ).bind(await sha256(sessionToken), codeRow.tenant_id, codeRow.email, new Date().toISOString(), expiresAt, codeRow.user_id).run();
  return { sessionToken, email: codeRow.email, expiresAt };
}

export async function endSession(request, env) {
  for (const cookie of readSessionCookies(request)) {
    try {
      await env.DB?.prepare("DELETE FROM m3gan_sessions WHERE token_hash=?")
        .bind(await sha256(decodeURIComponent(cookie))).run();
    } catch { /* Continue clearing duplicate or malformed cookies. */ }
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: "/", "Set-Cookie": COOKIE_NAME + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0",
      "Cache-Control": "no-store"
    }
  });
}
