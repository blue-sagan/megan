import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

test("the latest shared-skills workspace HTML, JS, and CSS bypass stale deployed static assets", async () => {
  const forwarded = [];
  const env = {
    ASSETS: {
      fetch: async (request) => {
        forwarded.push(new URL(request.url).pathname);
        return new Response("STALE_ASSET_CONTENT");
      }
    }
  };

  const htmlResponse = await worker.fetch(new Request("https://megan.test/login"), env);
  const html = await htmlResponse.text();
  assert.equal(htmlResponse.status, 200);
  assert.match(html, /Available specialist skills/);
  assert.match(html, /skillsSearch/);

  const scriptResponse = await worker.fetch(new Request("https://megan.test/app.js?v=20261210-command-center-dashboard"), env);
  const script = await scriptResponse.text();
  assert.equal(scriptResponse.status, 200);
  assert.match(script, /SHARED · ALWAYS ON/);
  assert.match(script, /function renderSkills/);

  const styleResponse = await worker.fetch(new Request("https://megan.test/styles.css?v=20261210-command-center-dashboard"), env);
  const style = await styleResponse.text();
  assert.equal(styleResponse.status, 200);
  assert.match(style, /skill-shared-chip/);

  assert.deepEqual(forwarded, [], "the three updated UI assets should be served by the Worker overrides");
});

test("unchanged static files continue to use the existing ASSETS binding", async () => {
  const forwarded = [];
  const env = {
    ASSETS: {
      fetch: async (request) => {
        forwarded.push(new URL(request.url).pathname);
        return new Response("EXISTING_STATIC_ASSET", { headers: { "content-type": "image/webp" } });
      }
    }
  };

  const response = await worker.fetch(new Request("https://megan.test/megan-logo.webp"), env);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "EXISTING_STATIC_ASSET");
  assert.deepEqual(forwarded, ["/megan-logo.webp"]);
});
