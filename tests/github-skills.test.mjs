import test from "node:test";
import assert from "node:assert/strict";
import worker, { parseGithubSkillSource, rankRelevantSkills } from "../worker.js";

const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: "a".repeat(64)
};

test("GitHub skill sources accept only a public repository and a SKILL.md path", () => {
  assert.deepEqual(parseGithubSkillSource({
    repo_url: "https://github.com/anthropics/skills",
    branch: "main",
    path: "skills/frontend-design/SKILL.md"
  }), {
    owner: "anthropics", repo: "skills", branch: "main",
    path: "skills/frontend-design/SKILL.md",
    source_url: "https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md",
    raw_url: "https://raw.githubusercontent.com/anthropics/skills/main/skills/frontend-design/SKILL.md"
  });
  assert.throws(() => parseGithubSkillSource({
    repo_url: "https://example.com/attacker/repo",
    branch: "main", path: "SKILL.md"
  }), /GitHub repository URL/);
  assert.throws(() => parseGithubSkillSource({
    repo_url: "https://github.com/anthropics/skills",
    branch: "main", path: "../../secrets/SKILL.md"
  }), /valid repository-relative path/);
  assert.throws(() => parseGithubSkillSource({
    repo_url: "https://github.com/anthropics/skills",
    branch: "main", path: "README.md"
  }), /SKILL.md/);
});

test("relevant enabled skills rank ahead of unrelated skills", () => {
  const skills = [
    { id: "a", name: "Frontend design", description: "Design responsive website interfaces", skill_markdown: "Use accessible layouts and visual hierarchy.", enabled: true },
    { id: "b", name: "PDF toolkit", description: "Create and edit PDF documents", skill_markdown: "Use document extraction.", enabled: true },
    { id: "c", name: "Disabled coding skill", description: "Debug JavaScript", skill_markdown: "Never selected while disabled.", enabled: false }
  ];
  assert.deepEqual(rankRelevantSkills(skills, "Design a responsive website interface"), ["a"]);
  assert.deepEqual(rankRelevantSkills(skills, "Create a PDF report"), ["b"]);
});

test("authenticated users can import a GitHub skill and store its source and instructions", async () => {
  const originalFetch = globalThis.fetch;
  let saved;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.hostname === "raw.githubusercontent.com") {
      assert.equal(url.pathname, "/anthropics/skills/main/skills/frontend-design/SKILL.md");
      return new Response("---\nname: frontend-design\ndescription: Design strong web interfaces\n---\nUse semantic HTML and accessible layouts.", { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_skills" && init.method === "POST") {
      saved = JSON.parse(init.body);
      return new Response(JSON.stringify([saved]), { status: 201 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/skills/import", {
      method: "POST",
      headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: JSON.stringify({
        repo_url: "https://github.com/anthropics/skills",
        branch: "main", path: "skills/frontend-design/SKILL.md"
      })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 201);
    assert.equal(saved.user_id, "user-123");
    assert.equal(saved.name, "frontend-design");
    assert.equal(saved.description, "Design strong web interfaces");
    assert.match(saved.skill_markdown, /semantic HTML/);
    assert.equal(data.skill.source_url, "https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GitHub skill import rejects oversized or unavailable files without storing them", async () => {
  const originalFetch = globalThis.fetch;
  let writes = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
    if (url.hostname === "raw.githubusercontent.com") return new Response("x".repeat(65537), { status: 200 });
    if (url.pathname === "/rest/v1/megan_skills") writes++;
    throw new Error("Unexpected fetch: " + url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/skills/import", {
      method: "POST",
      headers: { authorization: "Bearer supabase-user-token", "content-type": "application/json" },
      body: JSON.stringify({
        repo_url: "https://github.com/anthropics/skills",
        branch: "main", path: "skills/frontend-design/SKILL.md"
      })
    }), env);
    const data = await response.json();
    assert.equal(response.status, 413);
    assert.match(data.error, /64 KiB/);
    assert.equal(writes, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
