import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

test("the root document contains a public landing page and keeps auth outside it", () => {
  const landing = html.match(/<main id="landingPage"[\s\S]*?<\/main>/);
  assert.ok(landing, "a public landing page should be present");
  assert.match(landing[0], /href="\/login"/, "landing CTAs should navigate to the login route");
  assert.doesNotMatch(landing[0], /googleSignIn|emailForm|emailInput/, "login controls must not appear on the landing page");
  assert.match(html, /<section id="authScreen"[^>]*hidden/, "the authentication screen should be hidden by default");
  assert.match(html, /<div id="appShell"[^>]*hidden/, "the private workspace should be hidden by default");
});

test("Google authentication explicitly offers account selection and returns to Megan", () => {
  assert.match(app, /prompt:\s*["']select_account["']/, "Google should show the account chooser");
  assert.match(app, /redirectTo:\s*window\.location\.origin\s*\+\s*["']\/app["']/, "Google should return to Megan's own workspace origin");
});
