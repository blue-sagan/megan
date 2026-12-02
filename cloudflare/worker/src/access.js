const jwksCache = new Map();
const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_TOKEN_LENGTH = 16 * 1024;

export class AccessAuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.name = "AccessAuthError";
    this.status = status;
  }
}

function normalizeIssuer(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new AccessAuthError("Cloudflare Access authentication is not configured.", 503);
  }

  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new AccessAuthError("Cloudflare Access team domain is invalid.", 503);
  }

  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash) {
    throw new AccessAuthError("Cloudflare Access team domain must be an HTTPS origin.", 503);
  }

  return url.origin;
}

function decodeBase64Url(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJsonSegment(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function loadJwks(issuer, fetchImpl, forceRefresh = false) {
  const cached = jwksCache.get(issuer);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cached.keys;
  }

  let response;
  try {
    response = await fetchImpl(`${issuer}/cdn-cgi/access/certs`, {
      headers: { Accept: "application/json" }
    });
  } catch {
    throw new AccessAuthError("Unable to reach Cloudflare Access to verify this session.", 503);
  }

  if (!response.ok) {
    throw new AccessAuthError("Cloudflare Access signing keys are currently unavailable.", 503);
  }

  let jwks;
  try {
    jwks = await response.json();
  } catch {
    throw new AccessAuthError("Cloudflare Access returned invalid signing-key data.", 503);
  }

  if (!jwks || !Array.isArray(jwks.keys)) {
    throw new AccessAuthError("Cloudflare Access returned an invalid signing-key set.", 503);
  }

  jwksCache.set(issuer, { keys: jwks.keys, fetchedAt: Date.now() });
  return jwks.keys;
}

export async function authenticateAccessRequest(
  request,
  env,
  {
    fetchImpl = fetch,
    cryptoImpl = globalThis.crypto,
    nowMs = Date.now()
  } = {}
) {
  const issuer = normalizeIssuer(env?.CF_ACCESS_TEAM_DOMAIN);
  const audience = typeof env?.CF_ACCESS_AUD === "string" ? env.CF_ACCESS_AUD.trim() : "";
  if (!audience) {
    throw new AccessAuthError("Cloudflare Access application audience is not configured.", 503);
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) {
    throw new AccessAuthError("Authentication required. Sign in through Cloudflare Access.", 401);
  }
  if (token.length > MAX_TOKEN_LENGTH) {
    throw new AccessAuthError("Authentication token is too large.", 401);
  }

  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) {
    throw new AccessAuthError("Invalid Cloudflare Access token.", 401);
  }

  let header;
  let claims;
  let signature;
  try {
    header = decodeJsonSegment(parts[0]);
    claims = decodeJsonSegment(parts[1]);
    signature = decodeBase64Url(parts[2]);
  } catch {
    throw new AccessAuthError("Invalid Cloudflare Access token encoding.", 401);
  }

  if (header.alg !== "RS256" || typeof header.kid !== "string") {
    throw new AccessAuthError("Unsupported Cloudflare Access token signature.", 401);
  }

  let keys = await loadJwks(issuer, fetchImpl);
  let jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA" && (!key.use || key.use === "sig"));
  if (!jwk) {
    keys = await loadJwks(issuer, fetchImpl, true);
    jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA" && (!key.use || key.use === "sig"));
  }
  if (!jwk) {
    throw new AccessAuthError("Cloudflare Access token signing key was not found.", 401);
  }

  let validSignature = false;
  try {
    const publicKey = await cryptoImpl.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    validSignature = await cryptoImpl.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      signature,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
  } catch {
    throw new AccessAuthError("Unable to verify Cloudflare Access token signature.", 401);
  }

  if (!validSignature) {
    throw new AccessAuthError("Cloudflare Access token signature is invalid.", 401);
  }

  const now = Math.floor(nowMs / 1000);
  const tokenAudiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];

  if (claims.iss !== issuer || !tokenAudiences.includes(audience)) {
    throw new AccessAuthError("Cloudflare Access token issuer or audience does not match.", 401);
  }
  if (!Number.isFinite(claims.exp) || claims.exp <= now) {
    throw new AccessAuthError("Cloudflare Access session has expired.", 401);
  }
  if (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now)) {
    throw new AccessAuthError("Cloudflare Access session is not active yet.", 401);
  }
  if (typeof claims.sub !== "string" || !claims.sub.trim()) {
    throw new AccessAuthError("Cloudflare Access token has no stable subject identifier.", 401);
  }

  return {
    id: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null
  };
}
