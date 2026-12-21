import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const html = readFileSync(new URL("./public/index.html", import.meta.url), "utf8");

test("Megan public landing page declares canonical and social metadata", () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/megan\.melyqratech\.site\/">/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:url"/);
  assert.match(html, /name="twitter:card"/);
});

test("Megan software entity identifies Melyqra Tech as its canonical publisher", () => {
  assert.match(html, /application\/ld\+json/);
  assert.match(html, /https:\/\/megan\.melyqratech\.site\/#software/);
  assert.match(html, /https:\/\/melyqratech\.site\/#organization/);
  assert.match(html, /"name":"Megan AI"/);
});

test("public discovery files advertise only the public landing page", () => {
  assert.ok(existsSync(new URL("./public/robots.txt", import.meta.url)));
  assert.ok(existsSync(new URL("./public/sitemap.xml", import.meta.url)));
  assert.ok(existsSync(new URL("./public/llms.txt", import.meta.url)));
  const robots = readFileSync(new URL("./public/robots.txt", import.meta.url), "utf8");
  const sitemap = readFileSync(new URL("./public/sitemap.xml", import.meta.url), "utf8");
  const llms = readFileSync(new URL("./public/llms.txt", import.meta.url), "utf8");
  assert.match(robots, /Disallow: \/app/);
  assert.match(robots, /Disallow: \/api\//);
  assert.match(robots, /Sitemap: https:\/\/megan\.melyqratech\.site\/sitemap\.xml/);
  assert.match(sitemap, /https:\/\/megan\.melyqratech\.site\//);
  assert.doesNotMatch(sitemap, /\/app|\/login/);
  assert.match(llms, /Melyqra Tech/);
  assert.match(llms, /Megan AI/);
});
