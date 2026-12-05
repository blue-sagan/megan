import test from "node:test";
import assert from "node:assert/strict";
import { inspectPublicPage, normalizePublicPageUrl } from "../src/browser-mode.js";

test("normalizes secure public browser URLs and removes fragments", () => {
  assert.equal(
    normalizePublicPageUrl("  https://example.com/docs#section  "),
    "https://example.com/docs"
  );
});

test("rejects non-HTTPS, credentials, private hosts and non-standard ports", () => {
  for (const value of [
    "http://example.com",
    "https://user:pass@example.com/",
    "https://localhost/",
    "https://app.local/",
    "https://service.internal/",
    "https://127.0.0.1/",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/",
    "https://example.com:8443/"
  ]) {
    assert.throws(() => normalizePublicPageUrl(value), { name: "TypeError" }, value);
  }
});

test("rejects malformed and oversized URLs", () => {
  assert.throws(() => normalizePublicPageUrl("not a URL"), { name: "TypeError" });
  assert.throws(() => normalizePublicPageUrl("https://example.com/" + "a".repeat(2100)), { name: "TypeError" });
});

test("returns bounded rendered markdown as untrusted page content", async () => {
  const calls = [];
  const browser = {
    async quickAction(action, options) {
      calls.push({ action, options });
      return new Response(JSON.stringify({ success: true, result: "# Page title\n\nPublic page body" }), {
        status: 200,
        headers: { "Content-Type": "application/json", "X-Browser-Ms-Used": "842" }
      });
    }
  };

  const result = await inspectPublicPage({ browser, url: "https://example.com/article#top" });

  assert.equal(result.url, "https://example.com/article");
  assert.equal(result.markdown, "# Page title\n\nPublic page body");
  assert.equal(result.untrusted_content, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, "markdown");
  assert.equal(calls[0].options.url, "https://example.com/article");
  assert.deepEqual(calls[0].options.allowResourceTypes, ["document"]);
  assert.equal(calls[0].options.setJavaScriptEnabled, false);
  assert.deepEqual(calls[0].options.gotoOptions, { waitUntil: "domcontentloaded", timeout: 15000 });
  assert.deepEqual(calls[0].options.allowRequestPattern, [" /^https:\\/\\/example.com(?::443)?(?:[/?#]|$)/".trim()]);
  assert.equal(result.browser_time_ms, 842);
});

test("returns a clear unavailable response when Browser Run is not configured", async () => {
  await assert.rejects(
    inspectPublicPage({ browser: null, url: "https://example.com" }),
    error => error.status === 503
  );
});

test("does not call Browser Run for a blocked destination", async () => {
  let called = false;
  await assert.rejects(
    inspectPublicPage({
      browser: { async quickAction() { called = true; } },
      url: "https://localhost/"
    }),
    { name: "TypeError" }
  );
  assert.equal(called, false);
});

test("rejects failed Browser Run responses without leaking provider payloads", async () => {
  const browser = {
    async quickAction() {
      return new Response(JSON.stringify({ success: false, errors: [{ message: "internal provider diagnostic" }] }), {
        status: 429,
        headers: { "Content-Type": "application/json" }
      });
    }
  };
  await assert.rejects(
    inspectPublicPage({ browser, url: "https://example.com" }),
    error => error.status === 429 && !error.message.includes("internal provider diagnostic")
  );
});
