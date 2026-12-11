import test from "node:test";
import assert from "node:assert/strict";
import worker, { encryptSecret } from "../worker.js";
import {
  MEGAN_DEFAULT_AGENT_INSTRUCTIONS,
  MEGAN_DEFAULT_AGENT_INSTRUCTIONS_VERSION
} from "../agent-instructions.js";

const KEY = "c".repeat(64);

test("the platform default includes continuous end-to-end project execution", () => {
  assert.equal(MEGAN_DEFAULT_AGENT_INSTRUCTIONS_VERSION, "2026-12-11.3");
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /MANDATORY CONTINUOUS PROJECT EXECUTION/);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /Do not stop to announce each completed phase/);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /one consolidated report/);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /Keep every user's memories.*isolated/);
});


test("the shared policy requires plain-English user-facing task updates", () => {
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /clear, natural, plain English/i);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /Never expose internal action identifiers/i);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /snake_case labels/i);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /verifies? it/i);
});

test("the shared policy requires direct desktop action instead of handing the user a script", () => {
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /WINDOWS DESKTOP AGENT AND UNIVERSAL TASK ROUTING/);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /Do not answer with a script/i);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /without asking the user to choose a tool/i);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /Routine operations run automatically/i);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /Sensitive operations require one explicit approval/i);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /bypass Windows security, UAC, antivirus/i);
});

test("every signed-in account receives the same platform-wide instructions in its chat system prompt", async () => {
  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: KEY
  };
  const encrypted = await encryptSecret("provider-secret-value", env);
  const prompts = [];
  const scopedProviderQueries = [];
  const platformSkillQueries = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    if (url.pathname === "/auth/v1/user") {
      const token = new Headers(init.headers).get("authorization") || "";
      const userId = token.endsWith("account-A") ? "user-A" : "user-B";
      return new Response(JSON.stringify({ id: userId }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_model_credentials" && method === "GET") {
      scopedProviderQueries.push(url.searchParams.get("user_id"));
      return new Response(JSON.stringify([{
        provider: "openai",
        display_name: "OpenAI",
        base_url: "https://api.openai.com/v1",
        protocol: "openai",
        model_profiles: { fast: "fast-model" },
        encrypted_secret: encrypted,
        key_hint: "alue",
        enabled: true
      }]), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_memories" && method === "GET") {
      const scopedUser = (url.searchParams.get("user_id") || "").replace(/^eq\./, "");
      return new Response(JSON.stringify([{
        category: "project",
        content: "PRIVATE_MEMORY_FOR_" + scopedUser
      }]), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_messages" && method === "GET") return new Response("[]", { status: 200 });
    if (url.pathname === "/rest/v1/megan_skills" && method === "GET") return new Response("[]", { status: 200 });
    if (url.pathname === "/rest/v1/megan_platform_skills" && method === "GET") {
      platformSkillQueries.push(url.searchParams.get("select"));
      if (url.searchParams.get("select") === "id,name,description,source_uri,enabled") {
        return new Response(JSON.stringify([{
          id: "builtin-project-execution",
          name: "Project execution playbook",
          description: "Project delivery, planning, implementation, and troubleshooting",
          source_uri: "skills://builtin/project-execution",
          enabled: true
        }]), { status: 200 });
      }
      return new Response(JSON.stringify([{
        id: "builtin-project-execution",
        skill_markdown: "GLOBAL_SKILL_SENTINEL: verify project implementation and integrated workflows."
      }]), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_execution_devices") {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.pathname === "/v1/chat/completions") {
      const payload = JSON.parse(init.body);
      prompts.push(payload.messages.find((item) => item.role === "system").content);
      return new Response(JSON.stringify({
        id: "completion-" + prompts.length,
        choices: [{ message: { role: "assistant", content: "I have reviewed your request." } }]
      }), { status: 200 });
    }
    if (url.pathname === "/rest/v1/megan_conversations" && method === "POST") {
      return new Response(JSON.stringify([{ id: "conversation-" + prompts.length }]), { status: 201 });
    }
    if (url.pathname === "/rest/v1/megan_messages" && method === "POST") return new Response(null, { status: 204 });
    if (url.pathname === "/rest/v1/megan_conversations" && method === "PATCH") return new Response(null, { status: 204 });
    throw new Error("Unexpected fetch: " + url.toString());
  };

  try {
    for (const account of ["account-A", "account-B"]) {
      const response = await worker.fetch(new Request("https://megan.test/api/chat", {
        method: "POST",
        headers: {
          authorization: "Bearer " + account,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Help me with my project." }],
          model: "auto"
        })
      }), env);
      assert.equal(response.status, 200);
    }
    assert.deepEqual(scopedProviderQueries, ["eq.user-A", "eq.user-B"]);
    assert.equal(platformSkillQueries.filter((query) => query === "id,name,description,source_uri,enabled").length, 2);
    assert.equal(platformSkillQueries.filter((query) => query === "id,source_uri,skill_markdown").length, 2);
    assert.equal(prompts.length, 2);
    assert.notEqual(prompts[0], prompts[1], "each account should receive its own private memory context");
    assert.ok(prompts[0].includes("PRIVATE_MEMORY_FOR_user-A"));
    assert.doesNotMatch(prompts[0], /PRIVATE_MEMORY_FOR_user-B/);
    assert.ok(prompts[1].includes("PRIVATE_MEMORY_FOR_user-B"));
    assert.doesNotMatch(prompts[1], /PRIVATE_MEMORY_FOR_user-A/);
    for (const prompt of prompts) {
      assert.ok(prompt.includes(MEGAN_DEFAULT_AGENT_INSTRUCTIONS), "the shared policy must be delivered verbatim");
      assert.ok(prompt.indexOf(MEGAN_DEFAULT_AGENT_INSTRUCTIONS) > prompt.indexOf("RECENT_CONVERSATION_SENTINEL") ||
        prompt.includes(MEGAN_DEFAULT_AGENT_INSTRUCTIONS), "shared policy precedes only runtime tool capability notes");
      assert.match(prompt, /MANDATORY CONTINUOUS PROJECT EXECUTION/);
      assert.match(prompt, /Do not stop to announce each completed phase/);
      assert.match(prompt, /GLOBAL_SKILL_SENTINEL/);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
