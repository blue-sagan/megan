const crypto = require("node:crypto");
const APP_ORIGIN = "https://megan.melyqratech.site";

function base64url(buffer) {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function createPkce() {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}
function buildDesktopLoginUrl(challenge) {
  if (typeof challenge !== "string" || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) throw new TypeError("Invalid desktop PKCE challenge.");
  const url = new URL("/auth/google", APP_ORIGIN);
  url.searchParams.set("desktop_challenge", challenge);
  return url.toString();
}
function parseDesktopCallback(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return null; }
  if (url.protocol !== "megan:" || url.hostname !== "auth" || url.pathname !== "/callback") return null;
  const code = url.searchParams.get("code") || "";
  if (!/^[A-Za-z0-9_-]{40,128}$/.test(code)) return null;
  return { code };
}
module.exports = { APP_ORIGIN, createPkce, buildDesktopLoginUrl, parseDesktopCallback };
