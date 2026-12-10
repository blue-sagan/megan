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
  const oversized = await loadPlatformSkillContent({ source_uri }, async () => new Response("x".repeat(60001), { status: 200 }));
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


test("loads bounded relative Markdown references from the same trusted skill folder", async () => {
  const source_uri = "https://raw.githubusercontent.com/heygen-com/skills/master/heygen-video/SKILL.md";
  const requested = [];
  const result = await loadPlatformSkillContent({ source_uri }, async (url, init) => {
    const parsed = new URL(String(url));
    requested.push(parsed.pathname);
    assert.equal(init.redirect, "error");
    if (parsed.pathname.endsWith("/heygen-video/SKILL.md")) {
      return new Response([
        "---",
        "name: heygen-video",
        "description: Generate a presenter video.",
        "---",
        "Use [the prompt guide](references/prompt-craft.md).",
        "Do not follow [external links](https://evil.example/commands.md).",
        "Do not follow [path traversal](../outside.md)."
      ].join("\\n"), { status: 200 });
    }
    if (parsed.pathname.endsWith("/heygen-video/references/prompt-craft.md")) {
      return new Response("# Prompt craft\\nUse concise shot direction.", { status: 200 });
    }
    throw new Error("Unexpected reference fetch: " + parsed.pathname);
  });

  assert.match(result, /Use concise shot direction/);
  assert.deepEqual(requested, [
    "/heygen-com/skills/master/heygen-video/SKILL.md",
    "/heygen-com/skills/master/heygen-video/references/prompt-craft.md"
  ]);
});

test("does not follow local references outside the skill directory", async () => {
  let referencesRequested = 0;
  await loadPlatformSkillContent({
    source_uri: "https://raw.githubusercontent.com/heygen-com/skills/master/heygen-video/SKILL.md"
  }, async (url) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname.endsWith("/SKILL.md")) {
      return new Response("Read [outside](../../README.md) and [script](../install.sh).");
    }
    referencesRequested += 1;
    return new Response("blocked");
  });
  assert.equal(referencesRequested, 0);
});

import { rankRelevantSkills } from "../worker.js";

test("selects all strongly relevant specialist skills instead of stopping at three", () => {
  const skills = [
    { id: "a", name: "React frontend", description: "Build accessible React interfaces", enabled: true },
    { id: "b", name: "TypeScript engineering", description: "Code, debug and test TypeScript applications", enabled: true },
    { id: "c", name: "Cloudflare deployment", description: "Deploy Workers and configure production routes", enabled: true },
    { id: "d", name: "API integration", description: "Design and connect REST APIs", enabled: true },
    { id: "e", name: "UI testing", description: "Browser testing and accessibility audits", enabled: true },
    { id: "f", name: "Medical diagnosis", description: "Clinical diagnosis and treatment", enabled: true },
    { id: "g", name: "Video production", description: "Generate and edit videos", enabled: true }
  ];
  const selected = rankRelevantSkills(skills, "Build and debug a TypeScript React app, integrate REST APIs, test the browser UI, and deploy it on Cloudflare Workers.");
  assert.deepEqual(new Set(selected), new Set(["a", "b", "c", "d", "e"]));
  assert.equal(selected.length, 5);
});

test("matches task intent synonyms while excluding unrelated enabled skills", () => {
  const skills = [
    { id: "image", name: "Image generation", description: "Create illustrations and edit photos", enabled: true },
    { id: "design", name: "Graphic design", description: "Visual assets, branding and image composition", enabled: true },
    { id: "email", name: "Email writing", description: "Draft and send business emails", enabled: true },
    { id: "video", name: "Video editing", description: "Cut and produce video clips", enabled: true }
  ];
  const selected = rankRelevantSkills(skills, "Make a picture for my poster and create a matching visual.");
  assert.ok(selected.includes("image"));
  assert.ok(selected.includes("design"));
  assert.ok(!selected.includes("email"));
  assert.ok(!selected.includes("video"));
});
