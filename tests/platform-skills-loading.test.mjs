import test from "node:test";
import assert from "node:assert/strict";
import { loadPlatformSkillContent } from "../worker.js";

test("uses embedded platform skill markdown without network access", async () => {
  let requests = 0;
  const markdown = "---\nname: embedded\ndescription: Embedded skill\n---\n\nFollow the embedded guide.";
  const result = await loadPlatformSkillContent({
    source_uri: "https://docs.x.ai/agent-skills",
    skill_markdown: markdown
  }, async () => { requests += 1; throw new Error("must not fetch"); });

  assert.equal(result, markdown);
  assert.equal(requests, 0);
});

test("loads an official provider skill from an allowlisted GitHub repository", async () => {
  let requestedUrl = "";
  let options = null;
  const markdown = "---\nname: cloudflare-workers\ndescription: Build on Workers.\n---\n\nUse the current Cloudflare docs.";
  const result = await loadPlatformSkillContent({
    source_uri: "https://raw.githubusercontent.com/cloudflare/skills/main/skills/workers-development/SKILL.md",
    skill_markdown: ""
  }, async (url, init) => {
    requestedUrl = String(url);
    options = init;
    return new Response(markdown, { status: 200 });
  });

  assert.equal(result, markdown);
  assert.equal(requestedUrl, "https://raw.githubusercontent.com/cloudflare/skills/main/skills/workers-development/SKILL.md");
  assert.equal(options.redirect, "error");
});

test("rejects an external or unapproved source without fetching it", async () => {
  for (const source_uri of [
    "https://evil.example/SKILL.md",
    "https://raw.githubusercontent.com/attacker/skills/main/SKILL.md",
    "http://raw.githubusercontent.com/cloudflare/skills/main/SKILL.md",
    "https://raw.githubusercontent.com/cloudflare/skills/main/README.md"
  ]) {
    let requests = 0;
    const result = await loadPlatformSkillContent({ source_uri, skill_markdown: "" }, async () => {
      requests += 1;
      return new Response("untrusted content", { status: 200 });
    });
    assert.equal(result, "");
    assert.equal(requests, 0);
  }
});

test("rejects failed, empty, and oversized remote skill content", async () => {
  const source_uri = "https://raw.githubusercontent.com/cloudflare/skills/main/skills/cloudflare/SKILL.md";
  const failure = await loadPlatformSkillContent({ source_uri }, async () => new Response("missing", { status: 404 }));
  const empty = await loadPlatformSkillContent({ source_uri }, async () => new Response("   ", { status: 200 }));
  const oversized = await loadPlatformSkillContent({ source_uri }, async () => new Response("x".repeat(30001), { status: 200 }));
  assert.equal(failure, "");
  assert.equal(empty, "");
  assert.equal(oversized, "");
});


test("loads a licensed provider skill from a master-branch repository", async () => {
  const markdown = "---\\nname: heygen-video\\ndescription: Create presenter videos.\\n---\\n" + "x".repeat(44000);
  const source_uri = "https://raw.githubusercontent.com/heygen-com/skills/master/heygen-video/SKILL.md";
  const result = await loadPlatformSkillContent({ source_uri }, async (url, init) => {
    assert.equal(String(url), source_uri);
    assert.equal(init.redirect, "error");
    return new Response(markdown, { status: 200 });
  });

  assert.equal(result, markdown);
});

test("rejects unapproved branches and oversized provider skill files", async () => {
  const wrongBranch = await loadPlatformSkillContent({
    source_uri: "https://raw.githubusercontent.com/heygen-com/skills/dev/heygen-video/SKILL.md"
  }, async () => new Response("untrusted branch", { status: 200 }));
  const oversized = await loadPlatformSkillContent({
    source_uri: "https://raw.githubusercontent.com/heygen-com/skills/master/heygen-video/SKILL.md"
  }, async () => new Response("x".repeat(60001), { status: 200 }));

  assert.equal(wrongBranch, "");
  assert.equal(oversized, "");
});
