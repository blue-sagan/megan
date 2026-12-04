import assert from "node:assert/strict";
import { test } from "node:test";
import { smokeSite } from "../scripts/smoke-production.mjs";

test("reports an inconclusive result instead of failing when Cloudflare challenges the smoke runner", async () => {
  let requests = 0;
  const result = await smokeSite("https://megan.melyqratech.site", async () => {
    requests += 1;
    return new Response("challenge", { status: 403, headers: { "cf-mitigated": "challenge" } });
  });
  assert.equal(result.status, "inconclusive");
  assert.equal(requests, 1);
});
