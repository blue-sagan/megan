import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, app] = await Promise.all([
  readFile(new URL("../public/index.html", import.meta.url), "utf8"),
  readFile(new URL("../public/app.js", import.meta.url), "utf8")
]);

test("Google is the only interactive sign-in method", () => {
  assert.match(html, /id="googleSignIn"/);
  assert.doesNotMatch(html, /id="emailForm"|id="emailInput"|Send secure sign-in link|or use email/i);
  assert.doesNotMatch(app, /emailForm|signInWithOtp/);
});

test("remember-device preference is offered and defaults to enabled", () => {
  assert.match(html, /id="rememberDevice"[^>]*checked/);
  assert.match(html, /Remember this device/i);
  assert.match(app, /megan\.remember-device/);
});

test("Supabase persists remembered sessions and keeps opt-out sessions tab-scoped", () => {
  assert.match(app, /storage:\s*rememberDevice\s*\?\s*window\.localStorage\s*:\s*window\.sessionStorage/);
  assert.match(app, /persistSession:\s*true/);
  assert.match(app, /autoRefreshToken:\s*true/);
});
