import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: "a".repeat(64)
};

test("the shared skill API paginates through catalogues larger than the database page limit", async () => {
  const originalFetch = globalThis.fetch;
  const catalogue = Array.from({ length: 1201 }, (_, index) => ({
    id: "google:skills:capacity-test-" + String(index).padStart(3, "0"),
    name: "Skill " + String(index).padStart(3, "0"),
    category: "Google · Test",
    description: "Catalogue pagination regression fixture",
    source_uri: "https://github.com/google/skills",
    enabled: true,
    updated_at: "2026-12-10T00:00:00.000Z"
  }));
  const requestedLimits = [];
  const requestedOffsets = [];

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_skills") {
      return new Response("[]", { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_platform_skills") {
      requestedLimits.push(url.searchParams.get("limit"));
      const offset = Number(url.searchParams.get("offset") || 0);
      requestedOffsets.push(offset);
      return new Response(JSON.stringify(catalogue.slice(offset, offset + 1000)), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };

  try {
    const response = await worker.fetch(new Request("https://megan.test/api/skills", {
      headers: { authorization: "Bearer supabase-user-token" }
    }), env);
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(requestedLimits, ["1000", "1000"]);
    assert.deepEqual(requestedOffsets, [0, 1000]);
    assert.equal(data.counts.platform, 1201);
    assert.equal(data.data.length, 1201);
    assert.equal(data.data.at(-1).id, "google:skills:capacity-test-1200");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
