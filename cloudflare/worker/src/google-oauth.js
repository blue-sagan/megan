const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_SCOPES = Object.freeze([
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/drive.metadata.readonly"
]);

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}

export async function createPkcePair(cryptoImpl = globalThis.crypto) {
  const random = cryptoImpl.getRandomValues(new Uint8Array(32));
  const verifier = toBase64Url(random);
  const digest = await cryptoImpl.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: toBase64Url(new Uint8Array(digest)) };
}

export function buildGoogleAuthorizationUrl({ clientId, redirectUri, state, codeChallenge }) {
  if (![clientId, redirectUri, state, codeChallenge].every(value => typeof value === "string" && value.length > 0)) {
    throw new TypeError("Google OAuth configuration and PKCE state are required.");
  }
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256"
  }).toString();
  return url.toString();
}

function validateAesKey(rawKey) {
  if (!(rawKey instanceof Uint8Array) || rawKey.byteLength !== 32) {
    throw new TypeError("Google token encryption key must be exactly 32 bytes.");
  }
}

export async function encryptSecret(plaintext, rawKey, cryptoImpl = globalThis.crypto) {
  validateAesKey(rawKey);
  if (typeof plaintext !== "string" || !plaintext) throw new TypeError("A non-empty secret is required.");
  const iv = cryptoImpl.getRandomValues(new Uint8Array(12));
  const key = await cryptoImpl.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
  const ciphertext = await cryptoImpl.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext));
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptSecret(envelope, rawKey, cryptoImpl = globalThis.crypto) {
  validateAesKey(rawKey);
  if (typeof envelope !== "string") throw new TypeError("Encrypted secret is invalid.");
  const [version, encodedIv, encodedCiphertext, extra] = envelope.split(".");
  if (version !== "v1" || !encodedIv || !encodedCiphertext || extra !== undefined) {
    throw new TypeError("Encrypted secret envelope is invalid.");
  }
  const iv = fromBase64Url(encodedIv);
  const ciphertext = fromBase64Url(encodedCiphertext);
  if (iv.byteLength !== 12 || ciphertext.byteLength < 16) throw new TypeError("Encrypted secret envelope is invalid.");
  const key = await cryptoImpl.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  const plaintext = await cryptoImpl.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(plaintext);
}

export function decodeEncryptionKey(value) {
  if (typeof value !== "string") throw new TypeError("Google token encryption key is not configured.");
  const bytes = fromBase64Url(value.trim());
  validateAesKey(bytes);
  return bytes;
}

export { GOOGLE_SCOPES };

export async function refreshGoogleAccessToken({
  encryptedRefreshToken,
  encryptionKey,
  clientId,
  clientSecret,
  fetchImpl = fetch
}) {
  if (![encryptedRefreshToken, clientId, clientSecret].every(value => typeof value === "string" && value.length > 0)) {
    throw new TypeError("Google connection credentials are incomplete.");
  }
  const refreshToken = await decryptSecret(encryptedRefreshToken, encryptionKey);
  const response = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result.access_token !== "string" || !result.access_token) {
    throw new Error("Google token refresh failed. Reconnect the Google account.");
  }
  return result;
}

export function hasGoogleReadScopes(scopeValue) {
  if (typeof scopeValue !== "string") return false;
  const granted = new Set(scopeValue.split(/\s+/).filter(Boolean));
  return [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/calendar.readonly"
  ].every(scope => granted.has(scope));
}


export function hasGoogleDriveReadScope(scopeValue) {
  if (typeof scopeValue !== "string") return false;
  return new Set(scopeValue.split(/\s+/).filter(Boolean))
    .has("https://www.googleapis.com/auth/drive.metadata.readonly");
}
