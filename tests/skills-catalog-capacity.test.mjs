import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: "a".repeat(64)
};

test("the shared skill API returns the full catalogue when it exceeds 500 entries", async () => {
  const originalFetch = globalThis.fetch;
  const catalogue = Array.from({ length: 576 }, (_, index) => ({
    id: "google:skills:capacity-test-" + String(index).padStart(3, "0"),
    name: "Skill " + String(index).padStart(3, "0"),
    category: "Google · Test",
    description: "Catalogue pagination regression fixture",
    source_uri: "https://github.com/google/skills",
    enabled: true,
    updated_at: "2026-12-10T00:00:00.000Z"
  }));
  let requestedLimit = null;

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_skills") {
      return new Response("[]", { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_platform_skills") {
      requestedLimit = url.searchParams.get("limit");
      return new Response(JSON.stringify(catalogue), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };

  try {
    const response = await worker.fetch(new Request("https://megan.test/api/skills", {
      headers: { authorization: "Bearer supabase-user-token" }
    }), env);
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(requestedLimit, "1000");
    assert.equal(data.counts.platform, 576);
    assert.equal(data.data.length, 576);
    assert.equal(data.data.at(-1).id, "google:skills:capacity-test-575");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
