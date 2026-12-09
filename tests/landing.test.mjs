import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const routeLoader = readFileSync(new URL("../public/route.js", import.meta.url), "utf8");

test("the root document contains a public landing page and keeps auth outside it", () => {
  const landingStart = html.indexOf('<div id="landingPage"');
  const authStart = html.indexOf('<section id="authScreen"');
  assert.ok(landingStart >= 0 && authStart > landingStart, "a public landing page should be present before authentication");
  const landing = html.slice(landingStart, authStart);
  assert.match(landing, /<main id="landingContent"/, "the landing page should expose one semantic main landmark");
  assert.match(landing, /href="\/login"/, "landing CTAs should navigate to the login route");
  assert.doesNotMatch(landing, /googleSignIn|emailForm|emailInput/, "login controls must not appear on the landing page");
  assert.match(html, /<section id="authScreen"[^>]*hidden/, "the authentication screen should be hidden by default");
  assert.match(html, /<div id="appShell"[^>]*hidden/, "the private workspace should be hidden by default");
  assert.match(html, /<script src="\/route\.js" defer>/, "the small route loader should be the only application bootstrap");
  assert.doesNotMatch(html, /<script src="\/app\.js"/, "the public page should not download the workspace bundle");
  assert.doesNotMatch(html, /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase/, "the public landing page should not load the auth client");
  assert.match(routeLoader, /path !== "\/login" && path !== "\/app"/, "the workspace bundle should only load on authentication and app routes");
  assert.match(routeLoader, /script\.src = "\/app\.js"/, "the route loader should load the existing workspace application");
});

test("Google authentication explicitly offers account selection and returns to Megan", () => {
  assert.match(app, /prompt:\s*["']select_account["']/, "Google should show the account chooser");
  assert.match(app, /redirectTo:\s*window\.location\.origin\s*\+\s*["']\/app["']/, "Google should return to Megan's own workspace origin");
});
