import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

test("public, login, and workspace routes all serve the same SPA entry document", async () => {
  const requestedPaths = [];
  const env = {
    ASSETS: {
      async fetch(request) {
        requestedPaths.push(new URL(request.url).pathname);
        return new Response("<!doctype html><title>Megan</title>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" }
        });
      }
    }
  };

  for (const path of ["/", "/login", "/login/", "/app", "/app/"]) {
    const response = await worker.fetch(new Request("https://megan.test" + path), env);
    assert.equal(response.status, 200, path + " should resolve to the application shell");
    assert.match(response.headers.get("content-type") || "", /text\/html/);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }

  assert.deepEqual(requestedPaths, ["/index.html", "/index.html", "/index.html", "/index.html", "/index.html"]);
});

test("static assets keep their own paths instead of being rewritten to the SPA shell", async () => {
  let requestedPath = "";
  const response = await worker.fetch(new Request("https://megan.test/styles.css"), {
    ASSETS: {
      async fetch(request) {
        requestedPath = new URL(request.url).pathname;
        return new Response("body { color: white; }", {
          headers: { "content-type": "text/css", "cache-control": "public, max-age=300" }
        });
      }
    }
  });

  assert.equal(response.status, 200);
  assert.equal(requestedPath, "/styles.css");
  assert.equal(response.headers.get("cache-control"), "public, max-age=300");
});

test("legacy service worker bootstrap is served without cache so old dashboard shells can be retired", async () => {
  let requestedPath = "";
  const response = await worker.fetch(new Request("https://megan.test/sw.js"), {
    ASSETS: {
      async fetch(request) {
        requestedPath = new URL(request.url).pathname;
        return new Response("/* MEGAN_LEGACY_SW_RETIREMENT */", {
          headers: {
            "content-type": "application/javascript; charset=utf-8",
            "cache-control": "public, max-age=31536000"
          }
        });
      }
    }
  });

  assert.equal(response.status, 200);
  assert.equal(requestedPath, "/sw.js");
  assert.match(response.headers.get("content-type") || "", /javascript/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /MEGAN_LEGACY_SW_RETIREMENT/);
});


test("the dedicated browser recovery page is served directly and never cached", async () => {
  let requestedPath = "";
  const response = await worker.fetch(new Request("https://megan.test/recover.html"), {
    ASSETS: {
      async fetch(request) {
        requestedPath = new URL(request.url).pathname;
        return new Response("<!doctype html><title>Repair Megan</title>", {
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=31536000" }
        });
      }
    }
  });

  assert.equal(response.status, 200);
  assert.equal(requestedPath, "/recover.html");
  assert.match(response.headers.get("content-type") || "", /text\\/html/);
  assert.equal(response.headers.get("cache-control"), "no-store");
});
