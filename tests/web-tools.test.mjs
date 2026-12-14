import test from "node:test";
import assert from "node:assert/strict";
import {
  assertSafePublicHttpsUrl,
  needsWebResearchTools,
  webToolSchemas,
  webSearch,
  fetchWebPage
} from "../src/tools/web.js";

test("assertSafePublicHttpsUrl allows public HTTPS URLs and blocks private/local/credentialed URLs", () => {
  assert.equal(assertSafePublicHttpsUrl("https://example.com/docs?q=1"), "https://example.com/docs?q=1");
  assert.throws(() => assertSafePublicHttpsUrl("http://example.com"), /public HTTPS/);
  assert.throws(() => assertSafePublicHttpsUrl("https://localhost:8787"), /Private, loopback/);
  assert.throws(() => assertSafePublicHttpsUrl("https://127.0.0.1/admin"), /Private, loopback/);
  assert.throws(() => assertSafePublicHttpsUrl("https://169.254.169.254/latest/meta-data"), /Private, loopback/);
  assert.throws(() => assertSafePublicHttpsUrl("https://10.0.0.1/internal"), /Private, loopback/);
  assert.throws(() => assertSafePublicHttpsUrl("https://192.168.1.10"), /Private, loopback/);
  assert.throws(() => assertSafePublicHttpsUrl("https://172.16.5.4"), /Private, loopback/);
  assert.throws(() => assertSafePublicHttpsUrl("https://[::1]/"), /Private, loopback/);
  assert.throws(() => assertSafePublicHttpsUrl("https://user:pass@example.com"), /credentials/);
});

test("needsWebResearchTools triggers for research mode, URLs, and current-info queries without over-triggering", () => {
  assert.equal(needsWebResearchTools("Summarize AI trends", "research"), true);
  assert.equal(needsWebResearchTools("Read https://example.com/release-notes", "chat"), true);
  assert.equal(needsWebResearchTools("Search the web for latest Cloudflare Workers pricing", "chat"), true);
  assert.equal(needsWebResearchTools("Send a confirmation email to customer@example.com.", "chat"), false);
  assert.equal(needsWebResearchTools("Refactor this JavaScript function.", "coding"), false);
});

test("webToolSchemas exposes MEGAN_WEB_SEARCH and MEGAN_FETCH_WEBPAGE", () => {
  const names = webToolSchemas().map((tool) => tool.function.name);
  assert.deepEqual(names, ["MEGAN_WEB_SEARCH", "MEGAN_FETCH_WEBPAGE"]);
});

test("webSearch uses Brave Search API when configured and marks results as untrusted", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    assert.equal(parsed.hostname, "api.search.brave.com");
    return new Response(JSON.stringify({
      web: {
        results: [
          { title: "Cloudflare Workers Docs", url: "https://developers.cloudflare.com/workers/", description: "Build serverless apps." }
        ]
      }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };

  const out = await webSearch("Cloudflare Workers", {
    maxResults: 3,
    env: { BRAVE_SEARCH_API_KEY: "brave-test-key" }
  });
  assert.equal(out.provider, "brave");
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0].url, "https://developers.cloudflare.com/workers/");
  assert.match(out.trust, /untrusted/i);
});

test("webSearch falls back to DuckDuckGo and Wikipedia when no search API keys are configured", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname === "html.duckduckgo.com") {
      return new Response("", { status: 200 });
    }
    if (parsed.hostname === "api.duckduckgo.com") {
      return new Response(JSON.stringify({
        Heading: "Node.js",
        AbstractText: "Node.js is an open-source JavaScript runtime.",
        AbstractURL: "https://nodejs.org/",
        RelatedTopics: []
      }), { status: 200 });
    }
    if (parsed.hostname === "en.wikipedia.org") {
      return new Response(JSON.stringify({ query: { search: [] } }), { status: 200 });
    }
    throw new Error("Unexpected URL: " + url);
  };

  const out = await webSearch("Node.js runtime", { maxResults: 3 });
  assert.equal(out.provider, "web");
  assert.equal(out.results[0].url, "https://nodejs.org/");
});

test("fetchWebPage extracts readable text, strips scripts, and blocks redirects to private hosts", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  globalThis.fetch = async (url) => {
    if (url === "https://example.com/article") {
      return new Response(
        "<html><head><title>Release Notes</title><script>alert(1)</script><style>body{}</style></head><body><h1>Version 2.0</h1><p>Faster routing and desktop verification.</p></body></html>",
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
      );
    }
    if (url === "https://example.com/ssrf-redirect") {
      return new Response("", { status: 302, headers: { location: "http://127.0.0.1:8080/secret" } });
    }
    throw new Error("Unexpected URL: " + url);
  };

  const page = await fetchWebPage("https://example.com/article", { maxChars: 1000 });
  assert.equal(page.status, "success");
  assert.equal(page.title, "Release Notes");
  assert.match(page.content, /Faster routing and desktop verification/);
  assert.doesNotMatch(page.content, /alert\(1\)/);

  await assert.rejects(() => fetchWebPage("https://example.com/ssrf-redirect"), /public HTTPS/);
});
