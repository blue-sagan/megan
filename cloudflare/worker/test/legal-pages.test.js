import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const root = new URL("../../../apps/web/", import.meta.url);
const documents = [
  ["privacy.html", "Privacy Policy"],
  ["terms.html", "Terms of Service"],
  ["legal-notice.html", "Legal Notice"],
  ["refund-policy.html", "Refund Policy"]
];

test("all four public legal documents are present and clearly titled", async () => {
  for (const [file, title] of documents) {
    const html = await readFile(new URL(file, root), "utf8");
    assert.match(html, new RegExp(`<title>[^<]*${title}[^<]*</title>`, "i"), file);
    assert.match(html, new RegExp(`<h1[^>]*>${title}</h1>`, "i"), file);
    assert.match(html, /Melyqra Tech/i, file);
    assert.match(html, /megan\.melyqratech\.site/i, file);
  }
});

test("public landing page and authenticated dashboard link to every legal document", async () => {
  const landing = await readFile(new URL("landing.html", root), "utf8");
  const dashboard = await readFile(new URL("index.html", root), "utf8");
  for (const [file] of documents) {
    assert.ok(landing.includes(`/ ${file}`) || landing.includes(`/${file}`), `landing missing ${file}`);
    assert.ok(dashboard.includes(`/${file}`), `dashboard missing ${file}`);
  }
});

test("refund terms accurately disclose that direct subscription billing is not currently enabled", async () => {
  const policy = await readFile(new URL("refund-policy.html", root), "utf8");
  assert.match(policy, /does not currently offer in-product paid subscriptions or process subscription payments/i);
  assert.match(policy, /statutory rights/i);
});
