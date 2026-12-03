export const GOOGLE_SCOPES = Object.freeze([
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly"
]);

const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64ToBytes(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    throw new TypeError("Encryption key or ciphertext is not valid base64.");
  }
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

export async function createPkcePair(cryptoImpl = globalThis.crypto) {
  const verifierBytes = cryptoImpl.getRandomValues(new Uint8Array(32));
  const verifier = bytesToBase64Url(verifierBytes);
  const digest = await cryptoImpl.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: bytesToBase64Url(new Uint8Array(digest)) };
}

export async function hashOAuthState(state, cryptoImpl = globalThis.crypto) {
  if (typeof state !== "string" || state.length < 32 || state.length > 256) {
    throw new TypeError("OAuth state is invalid.");
  }
  const digest = await cryptoImpl.subtle.digest("SHA-256", new TextEncoder().encode(state));
  return bytesToBase64Url(new Uint8Array(digest));
}

export function buildGoogleAuthorizationUrl({ clientId, redirectUri, state, challenge }) {
  if (![clientId, redirectUri, state, challenge].every(value => typeof value === "string" && value.length > 0)) {
    throw new TypeError("Google OAuth configuration is incomplete.");
  }
  const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256"
  }).toString();
  return url.toString();
}

function decodeEncryptionKey(keyBase64) {
  const bytes = base64ToBytes(keyBase64);
  if (bytes.byteLength !== 32) throw new TypeError("Google token encryption key must decode to exactly 32 bytes.");
  return bytes;
}

async function importAesKey(keyBase64, cryptoImpl) {
  return cryptoImpl.subtle.importKey("raw", decodeEncryptionKey(keyBase64), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(value, keyBase64, cryptoImpl = globalThis.crypto) {
  if (typeof value !== "string" || !value) throw new TypeError("A non-empty secret is required.");
  const key = await importAesKey(keyBase64, cryptoImpl);
  const iv = cryptoImpl.getRandomValues(new Uint8Array(12));
  const encrypted = await cryptoImpl.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(value)
  );
  const combined = new Uint8Array(iv.byteLength + encrypted.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(encrypted), iv.byteLength);
  return bytesToBase64Url(combined);
}

export async function decryptSecret(ciphertext, keyBase64, cryptoImpl = globalThis.crypto) {
  const combined = base64ToBytes(ciphertext);
  if (combined.byteLength < 29) throw new TypeError("Encrypted secret is truncated.");
  const key = await importAesKey(keyBase64, cryptoImpl);
  const iv = combined.slice(0, 12);
  const data = combined.slice(12);
  const plaintext = await cryptoImpl.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return new TextDecoder().decode(plaintext);
}

export function safeTokenExpiry(expiresInSeconds, now = Date.now()) {
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > 31_536_000) {
    return null;
  }
  return now + expiresInSeconds * 1000;
}
