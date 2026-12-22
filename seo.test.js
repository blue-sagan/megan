import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("./public/index.html");

test("Megan public landing page declares canonical, social and publisher metadata", () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/megan\.melyqratech\.site\/">/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:url"/);
  assert.match(html, /name="twitter:card"/);
  assert.match(html, /Megan AI — Private AI Workspace/);
  assert.match(html, /application\/ld\+json/);
  assert.match(html, /https:\/\/megan\.melyqratech\.site\/#software/);
  assert.match(html, /https:\/\/melyqratech\.site\/#organization/);
});

test("Megan public discovery files exclude private workspace and API routes", () => {
  for (const path of ["./public/robots.txt", "./public/sitemap.xml", "./public/llms.txt", "./public/b050eaf5099644ee98df14fa194bca04.txt"]) {
    assert.ok(existsSync(new URL(path, import.meta.url)), path + " exists");
  }
  const robots = read("./public/robots.txt");
  const sitemap = read("./public/sitemap.xml");
  const llms = read("./public/llms.txt");
  assert.match(robots, /Disallow: \/app/);
  assert.match(robots, /Disallow: \/api\//);
  assert.match(robots, /Sitemap: https:\/\/megan\.melyqratech\.site\/sitemap\.xml/);
  assert.match(sitemap, /https:\/\/megan\.melyqratech\.site\//);
  assert.doesNotMatch(sitemap, /\/app|\/login/);
  assert.match(llms, /Melyqra Tech/);
  assert.match(llms, /Megan AI/);
  assert.equal(read("./public/b050eaf5099644ee98df14fa194bca04.txt").trim(), "b050eaf5099644ee98df14fa194bca04");
});

test("Worker static manifest serves the same discovery assets as the public directory", () => {
  const worker = read("./worker.js");
  const marker = "const STATIC_FILES = ";
  const start = worker.indexOf(marker) + marker.length;
  const end = worker.indexOf(";\n", start);
  assert.ok(start >= marker.length && end > start, "static manifest exists");
  const manifest = JSON.parse(worker.slice(start, end));
  for (const path of ["/index.html", "/robots.txt", "/sitemap.xml", "/llms.txt", "/b050eaf5099644ee98df14fa194bca04.txt"]) {
    assert.ok(manifest[path], path + " is in the Worker manifest");
  }
  assert.match(manifest["/robots.txt"].body, /Disallow: \/app/);
  assert.match(manifest["/llms.txt"].body, /Melyqra Tech/);
  assert.match(manifest["/index.html"].body, /#software/);
});
