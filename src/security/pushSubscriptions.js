const MAX_ENDPOINT_LENGTH = 2048;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const ALLOWED_PUSH_HOST = host => host === "fcm.googleapis.com" || host === "web.push.apple.com" || host.endsWith(".push.services.mozilla.com");
function decodedLength(value) { if (!BASE64URL.test(value)) return -1; const padding = (4 - value.length % 4) % 4; try { return atob(value.replace(/-/g,"+").replace(/_/g,"/") + "=".repeat(padding)).length; } catch { return -1; } }
export function normalizePushSubscription(input) {
  if (!input || typeof input !== "object") throw new Error("A valid push subscription is required.");
  const endpoint = String(input.endpoint || "");
  if (!endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) throw new Error("The push endpoint is missing or too long.");
  let parsed;
  try { parsed = new URL(endpoint); } catch { throw new Error("The push endpoint is invalid."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443") || !ALLOWED_PUSH_HOST(parsed.hostname.toLowerCase())) throw new Error("The push endpoint host is not supported.");
  const p256dh = String(input.keys?.p256dh || "");
  const auth = String(input.keys?.auth || "");
  if (decodedLength(p256dh) !== 65 || decodedLength(auth) !== 16) throw new Error("The push subscription keys are invalid.");
  const expirationTime = input.expirationTime == null ? null : Number(input.expirationTime);
  if (expirationTime !== null && (!Number.isFinite(expirationTime) || expirationTime <= 0)) throw new Error("The push subscription expiry is invalid.");
  return { endpoint: parsed.href, expirationTime, keys: { p256dh, auth } };
}
