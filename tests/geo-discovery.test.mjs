import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Megan public discovery assets are present and safely scoped", async () => {
  const [robots, llms, sitemap, landing] = await Promise.all([
    read("../public/robots.txt"),
    read("../public/llms.txt"),
    read("../public/sitemap.xml"),
    read("../public/index.html"),
  ]);
  for (const bot of ["OAI-SearchBot", "PerplexityBot", "Claude-SearchBot"]) assert.ok(robots.includes(bot));
  for (const bot of ["GPTBot", "Google-Extended", "ClaudeBot", "CCBot"]) assert.ok(robots.includes(bot));
  assert.match(robots, /Disallow: \/app/);
  assert.match(robots, /Sitemap: https:\/\/megan\.melyqratech\.site\/sitemap\.xml/);
  assert.match(llms, /https:\/\/melyqratech\.site\/#organization/);
  assert.match(llms, /Megan AI/);
  assert.match(sitemap, /https:\/\/megan\.melyqratech\.site\//);
  const ogTitle = landing.match(/property="og:title" content="([^"]+)"/)?.[1] ?? "";
  const ogDescription = landing.match(/property="og:description" content="([^"]+)"/)?.[1] ?? "";
  assert.ok(ogTitle.length > 0 && !/Megan AI|Melyqra Tech/i.test(ogTitle));
  assert.ok(ogDescription.length > 0 && ogDescription.length <= 80);
  assert.match(landing, /property="og:image:width" content="512"/);
  assert.match(landing, /property="og:image:height" content="512"/);
  assert.match(landing, /property="og:image"/);
  assert.match(landing, /application\/ld\+json/);
});
