import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

test("public, login, and workspace routes serve the SPA shell without an index.html redirect loop", async () => {
  const requestedPaths = [];
  const env = {
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        requestedPaths.push(pathname);
        // Cloudflare Static Assets canonicalizes /index.html to / with a 307.
        if (pathname === "/index.html") {
          return new Response(null, { status: 307, headers: { location: "/" } });
        }
        return new Response("<!doctype html><title>Megan</title>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" }
        });
      }
    }
  };

  const routes = ["/", "/login", "/login/", "/app", "/app/"];
  for (const path of routes) {
    const response = await worker.fetch(new Request("https://megan.test" + path), env);
    assert.equal(response.status, 200, path + " should resolve to the application shell without a redirect");
    assert.match(response.headers.get("content-type") || "", /text\/html/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("location"), null, path + " must not redirect back to itself");
    assert.match(await response.text(), /Available specialist skills/);
  }

  assert.deepEqual(requestedPaths, [], "the updated SPA shell is served by the Worker override before stale ASSETS");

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
  assert.equal(requestedPath, "", "the current stylesheet should be served from the Worker override");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /skill-shared-chip/);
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
  assert.equal(requestedPath, "", "the root service-worker retirement file is embedded in the Worker");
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
  assert.equal(requestedPath, "", "the root recovery page is embedded in the Worker");
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /Repairing Megan in this browser/);
});
