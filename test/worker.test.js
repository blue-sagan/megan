import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
const request = (path) => new Request("https://megan.melyqratech.site" + path);
test("health endpoint identifies Megan", async () => { const response = await worker.fetch(request("/api/health"), {}); assert.equal(response.status, 200); assert.deepEqual(await response.json(), {ok:true,service:"megan",version:"0.2.0",runtime:"cloudflare-worker"}); });
test("identity endpoint identifies Megan and Melyqra Tech", async () => { const response = await worker.fetch(request("/api/identity"), {}); assert.equal(response.status, 200); const body = await response.json(); assert.equal(body.name,"Megan"); assert.equal(body.company,"Melyqra Tech"); });
test("data APIs fail closed while the compromised backend is rebuilt", async () => { const response = await worker.fetch(request("/api/private-data"), {}); assert.equal(response.status,503); assert.match((await response.json()).error,/being rebuilt after a security incident/i); });
test("dashboard assets are served through the assets binding", async () => { const expected = new Response("landing page"); const response = await worker.fetch(request("/"), {ASSETS:{fetch:async()=>expected}}); assert.equal(await response.text(),"landing page"); });
test("assistant route is served through static assets", async () => { const expected = new Response("assistant workspace"); const response = await worker.fetch(request("/app/"), {ASSETS:{fetch:async()=>expected}}); assert.equal(await response.text(),"assistant workspace"); });
