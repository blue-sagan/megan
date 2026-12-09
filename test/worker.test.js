import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
const request = (path) => new Request("https://megan.melyqratech.site" + path);
test("health endpoint identifies Megan", async () => { const response = await worker.fetch(request("/api/health"), {}); assert.equal(response.status, 200); assert.deepEqual(await response.json(), {ok:true,service:"megan",version:"0.3.0",runtime:"cloudflare-worker"}); });
test("identity endpoint identifies Megan and Melyqra Tech", async () => { const response = await worker.fetch(request("/api/identity"), {}); assert.equal(response.status, 200); const body = await response.json(); assert.equal(body.name,"Megan"); assert.equal(body.company,"Melyqra Tech"); });
test("data APIs fail closed while the compromised backend is rebuilt", async () => { const response = await worker.fetch(request("/api/private-data"), {}); assert.equal(response.status,503); assert.match((await response.json()).error,/being rebuilt after a security incident/i); });
test("dashboard assets are served through the assets binding", async () => { const expected = new Response("landing page"); const response = await worker.fetch(request("/"), {ASSETS:{fetch:async()=>expected}}); assert.equal(await response.text(),"landing page"); });
test("assistant route is served through static assets", async () => { const expected = new Response("assistant workspace"); const response = await worker.fetch(request("/app/"), {ASSETS:{fetch:async()=>expected}}); assert.equal(await response.text(),"assistant workspace"); });

test("serves the public landing page without an assets binding", async () => {
  const response = await worker.fetch(request("/"), {});
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(await response.text(), /Your AI\./);
});
test("serves the assistant workspace at /app/", async () => {
  const response = await worker.fetch(request("/app/"), {});
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Talk to Megan/);
});

test("redirects the short assistant path to its canonical route", async () => {
  const response = await worker.fetch(request("/app"), {});
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("location"), "https://megan.melyqratech.site/app/");
});

test("workspace uses a glowing Megan orb instead of a broken logo tile", async () => {
  const response = await worker.fetch(request("/app/"), {});
  const html = await response.text();
  assert.match(html, /class="orb"/);
  assert.match(html, /class="orb-core"/);
  assert.match(html, /src="\/assets\/megan-logo-512\.svg"/);
  assert.doesNotMatch(html, /class="hero-brand"/);
  assert.doesNotMatch(html, /orb-glyph/);
  const styles = await worker.fetch(request("/styles.css"), {});
  const css = await styles.text();
  assert.match(css, /\.orb-logo[^{]*\{[^}]*animation:orb-glow/s);
  assert.match(css, /@keyframes orb-glow/);
  assert.match(css, /\.orb-logo/);
});


test("worker fallback bundle includes API provider settings and memory module", async () => {
  const app = await worker.fetch(request("/app/"), {});
  assert.match(await app.text(), /Talk to Megan/);
  const script = await worker.fetch(request("/app.js"), {});
  assert.match(await script.text(), /MODEL SETTINGS/);
  const memory = await worker.fetch(request("/memory-utils.js"), {});
  assert.equal(memory.status, 200);
  assert.match(memory.headers.get("content-type"), /javascript/);
});
