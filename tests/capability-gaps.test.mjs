import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import worker, { encryptSecret } from "../worker.js";
import { DEVICE_ACTIONS, validateDeviceActionArguments } from "../src/desktop/catalog.js";
import { derivePlan, VERIFIERS } from "../src/desktop/tasks.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const SKILL_ID = "44444444-4444-4444-8444-444444444444";
const TOKEN = "supabase-user-token";
const ENCRYPTION_KEY = "b".repeat(64);

test("desktop catalog and tasks support verify_download, file read-back check, Notepad/VSCode typing, and Spotify Ctrl+K", () => {
  assert.ok(DEVICE_ACTIONS.verify_download);
  assert.equal(DEVICE_ACTIONS.verify_download.risk, "routine");
  assert.deepEqual(
    validateDeviceActionArguments("verify_download", { filename_pattern: "*.pdf", max_age_minutes: 30 }),
    { ok: true, errors: [] }
  );
  assert.equal(validateDeviceActionArguments("verify_download", { filename_pattern: "../*.exe" }).ok, false);

  assert.equal(
    VERIFIERS.file_created({
      steps: [{ action: "write_text_file", arguments: { relative_path: "Desktop/note.txt" } }],
      evidence: { path: "Desktop/note.txt", exists: false, verified: false }
    }).satisfied,
    false
  );
  assert.equal(
    VERIFIERS.file_created({
      steps: [{ action: "write_text_file", arguments: { relative_path: "Desktop/note.txt" } }],
      evidence: { path: "Desktop/note.txt", exists: true, bytes: 12, verified: true }
    }).satisfied,
    true
  );
  assert.equal(
    VERIFIERS.download_verified({
      steps: [{ action: "verify_download", arguments: { filename_pattern: "report.pdf" } }],
      evidence: { download: { exists: false } }
    }).satisfied,
    false
  );
  assert.equal(
    VERIFIERS.download_verified({
      steps: [{ action: "verify_download", arguments: { filename_pattern: "report.pdf" } }],
      evidence: { download: { exists: true, path: "Downloads/report.pdf", bytes: 2048 } }
    }).satisfied,
    true
  );

  const notepadPlan = derivePlan("Open Notepad and type \"Hello Megan\"");
  assert.deepEqual(notepadPlan.steps.map((s) => s.action), ["launch_app", "type_text_in_window"]);
  assert.equal(notepadPlan.steps[0].arguments.application, "notepad.exe");
  assert.equal(notepadPlan.steps[1].arguments.text, "Hello Megan");

  const spotifyPlan = derivePlan("Play Daft Punk on Spotify");
  const typeStep = spotifyPlan.steps.find((s) => s.action === "type_text_in_window");
  assert.equal(typeStep.arguments.shortcut_before, "^k");
  assert.equal(typeStep.arguments.submit, true);
});

test("MeganDeviceAgent.ps1 implements disk read-back, verify_download, Start-menu fallback, CDP DOM automation, and shortcut_before", async () => {
  const ps1 = await readFile(new URL("../device-agent/MeganDeviceAgent.ps1", import.meta.url), "utf8");
  assert.match(ps1, /"verify_download"/);
  assert.match(ps1, /Get-StartApps/);
  assert.match(ps1, /shell:AppsFolder\\/);
  assert.match(ps1, /verifiedItem = Get-Item/);
  assert.match(ps1, /shortcut_before/);
  assert.match(ps1, /"browser.automate"/);
  assert.match(ps1, /127\.0\.0\.1:.*cdpPort/);
});

test("chatApi attaches web tools for research prompts, honors project overrides & active skills, and retries without tools on 400", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: ENCRYPTION_KEY,
    BRAVE_SEARCH_API_KEY: "brave-test-key"
  };
  const encryptedOpenAI = await encryptSecret("openai-secret", env);
  const encryptedAnthropic = await encryptSecret("anthropic-secret", env);

  const seen = {
    providerBodies: [],
    usedProvider: null,
    braveCalls: 0
  };

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);

    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID, email: "user@example.com" }), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/projects") {
      return new Response(JSON.stringify([{
        id: PROJECT_ID,
        autonomy_mode: "advisor",
        default_model_overrides: { reasoning: "anthropic:claude-sonnet-4-20250514" },
        active_skill_ids: [SKILL_ID]
      }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_model_credentials") {
      if ((init.method || "GET") === "PATCH") return new Response("", { status: 204 });
      return new Response(JSON.stringify([
        {
          provider: "openai",
          display_name: "OpenAI",
          base_url: "https://api.openai.com/v1",
          protocol: "openai",
          model_profiles: { fast: "gpt-4o-mini", reasoning: "gpt-4o" },
          encrypted_secret: encryptedOpenAI,
          enabled: true
        },
        {
          provider: "anthropic",
          display_name: "Anthropic",
          base_url: "https://api.anthropic.com/v1",
          protocol: "anthropic",
          model_profiles: { reasoning: "claude-3-5-sonnet" },
          encrypted_secret: encryptedAnthropic,
          enabled: true
        }
      ]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_skills") {
      return new Response(JSON.stringify([{
        id: SKILL_ID,
        name: "Market Research Playbook",
        description: "Verify primary sources.",
        skill_markdown: "Always cite the exact source URL.",
        enabled: true
      }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname.startsWith("/rest/v1/megan_")) {
      if ((init.method || "GET") === "POST") {
        if (url.pathname === "/rest/v1/megan_conversations") {
          return new Response(JSON.stringify([{ id: "55555555-5555-4555-8555-555555555555" }]), { status: 201 });
        }
        return new Response("[]", { status: 201 });
      }
      return new Response("[]", { status: 200 });
    }
    if (url.hostname === "api.search.brave.com") {
      seen.braveCalls += 1;
      return new Response(JSON.stringify({
        web: { results: [{ title: "Test Result", url: "https://example.com/source", description: "Verified snippet." }] }
      }), { status: 200 });
    }
    if (url.hostname === "api.anthropic.com" && url.pathname === "/v1/messages") {
      seen.usedProvider = "anthropic";
      const body = JSON.parse(init.body);
      seen.providerBodies.push(body);
      // Simulate initial rejection when tools are attached, then succeed on automatic tool-free retry.
      if (Array.isArray(body.tools) && body.tools.length > 0 && seen.providerBodies.length === 1) {
        return new Response(JSON.stringify({ error: { message: "tools are not supported by this endpoint" } }), { status: 400 });
      }
      return new Response(JSON.stringify({
        id: "msg_1",
        model: body.model,
        content: [{ type: "text", text: "Researched with project override and playbook." }],
        stop_reason: "end_turn",
        usage: { input_tokens: 10, output_tokens: 8 }
      }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + input);
  };

  const res = await worker.fetch(new Request("https://megan.test/api/chat", {
    method: "POST",
    headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
    body: JSON.stringify({
      project_id: PROJECT_ID,
      task_mode: "research",
      messages: [{ role: "user", content: "Compare the latest AI frameworks and analyze tradeoffs." }]
    })
  }), env, { waitUntil() {} });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(seen.usedProvider, "anthropic");
  assert.equal(data.routed.provider, "anthropic");
  assert.equal(data.routed.model, "claude-sonnet-4-20250514");
  assert.equal(data.applied_skills.some((s) => s.name === "Market Research Playbook"), true);
  // First attempt included MEGAN_WEB_SEARCH & MEGAN_FETCH_WEBPAGE; retry stripped tools cleanly after HTTP 400.
  assert.equal(seen.providerBodies.length, 2);
  assert.ok(seen.providerBodies[0].tools.some((tool) => tool.name === "MEGAN_WEB_SEARCH"));
  assert.equal(seen.providerBodies[1].tools, undefined);
});

test("POST /api/voice/transcribe uses connected Groq/OpenAI credentials and rejects missing audio", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: ENCRYPTION_KEY
  };
  const encryptedGroq = await encryptSecret("groq-secret", env);

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID, email: "user@example.com" }), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_model_credentials") {
      return new Response(JSON.stringify([{
        provider: "groq",
        display_name: "Groq",
        base_url: "https://api.groq.com/openai/v1",
        protocol: "openai",
        encrypted_secret: encryptedGroq,
        enabled: true
      }]), { status: 200 });
    }
    if (url.hostname === "api.groq.com" && url.pathname === "/openai/v1/audio/transcriptions") {
      return new Response(JSON.stringify({ text: "Open Spotify and play jazz." }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + input);
  };

  const form = new FormData();
  form.append("audio", new Blob(["fake-webm-bytes"], { type: "audio/webm" }), "voice.webm");
  const okRes = await worker.fetch(new Request("https://megan.test/api/voice/transcribe", {
    method: "POST",
    headers: { authorization: "Bearer " + TOKEN },
    body: form
  }), env);
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.text, "Open Spotify and play jazz.");
  assert.equal(okJson.provider, "groq");

  const emptyForm = new FormData();
  const badRes = await worker.fetch(new Request("https://megan.test/api/voice/transcribe", {
    method: "POST",
    headers: { authorization: "Bearer " + TOKEN },
    body: emptyForm
  }), env);
  assert.equal(badRes.status, 400);
});

test("Command Center UI wires task_mode, run_desktop_task consumption in pc mode, /api/voice/speech, and MediaRecorder fallback", async () => {
  const appSource = await readFile(new URL("../megan-command-center/src/App.tsx", import.meta.url), "utf8");
  const audioSource = await readFile(new URL("../megan-command-center/src/utils/jarvisAudio.ts", import.meta.url), "utf8");
  assert.match(appSource, /task_mode:\s*taskMode/);
  assert.match(appSource, /tool_slug\s*===\s*'run_desktop_task'/);
  assert.match(appSource, /\/api\/voice\/transcribe/);
  assert.match(audioSource, /\/api\/voice\/speech/);
});

test("chatApi executes MEGAN_WEB_SEARCH tool calls end-to-end and returns grounded response", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: ENCRYPTION_KEY,
    BRAVE_SEARCH_API_KEY: "brave-test-key"
  };
  const encryptedOpenAI = await encryptSecret("openai-secret", env);
  let openaiRound = 0;
  let toolResultSeen = null;

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID, email: "user@example.com" }), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_model_credentials") {
      if ((init.method || "GET") === "PATCH") return new Response("", { status: 204 });
      return new Response(JSON.stringify([{
        provider: "openai",
        display_name: "OpenAI",
        base_url: "https://api.openai.com/v1",
        protocol: "openai",
        model_profiles: { fast: "gpt-4o-mini", reasoning: "gpt-4o" },
        encrypted_secret: encryptedOpenAI,
        enabled: true
      }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname.startsWith("/rest/v1/megan_")) {
      if ((init.method || "GET") === "POST") {
        if (url.pathname === "/rest/v1/megan_conversations") {
          return new Response(JSON.stringify([{ id: "66666666-6666-4666-8666-666666666666" }]), { status: 201 });
        }
        return new Response("[]", { status: 201 });
      }
      return new Response("[]", { status: 200 });
    }
    if (url.hostname === "api.search.brave.com") {
      return new Response(JSON.stringify({
        web: { results: [{ title: "Node 22 LTS", url: "https://nodejs.org/en/blog", description: "Current Node 22 LTS release." }] }
      }), { status: 200 });
    }
    if (url.hostname === "api.openai.com" && url.pathname === "/v1/chat/completions") {
      openaiRound += 1;
      const body = JSON.parse(init.body);
      if (openaiRound === 1) {
        return new Response(JSON.stringify({
          id: "chat_1",
          model: body.model,
          choices: [{
            index: 0,
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{
                id: "call_web_1",
                type: "function",
                function: { name: "MEGAN_WEB_SEARCH", arguments: JSON.stringify({ query: "Node 22 LTS", max_results: 2 }) }
              }]
            }
          }]
        }), { status: 200 });
      }
      const toolMsg = body.messages.find((m) => m.role === "tool");
      toolResultSeen = JSON.parse(toolMsg.content);
      return new Response(JSON.stringify({
        id: "chat_2",
        model: body.model,
        choices: [{ index: 0, message: { role: "assistant", content: "Node 22 LTS is documented at https://nodejs.org/en/blog." } }]
      }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + input);
  };

  const res = await worker.fetch(new Request("https://megan.test/api/chat", {
    method: "POST",
    headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
    body: JSON.stringify({
      task_mode: "research",
      messages: [{ role: "user", content: "Search the web for Node 22 LTS." }]
    })
  }), env, { waitUntil() {} });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(openaiRound, 2);
  assert.equal(toolResultSeen.status, "success");
  assert.equal(toolResultSeen.data.results[0].url, "https://nodejs.org/en/blog");
  assert.match(data.choices[0].message.content, /nodejs\.org\/en\/blog/);
});

test("device agent progress API signals cancellation (409) and PowerShell agent honors mid-plan cancellation, window polling, DOM text output, and move/copy verification", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const DEVICE_ID = "77777777-7777-4777-8777-777777777777";
  const JOB_ID = "88888888-8888-4888-8888-888888888888";
  const DEVICE_TOKEN = "device-secret-token-with-sufficient-entropy-0123456789";
  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-secret"
  };

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_execution_devices") {
      return new Response(JSON.stringify([{ id: DEVICE_ID, user_id: USER_ID, status: "active", permission_scopes: ["desktop.launch"] }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_execution_jobs") {
      return new Response(JSON.stringify([{ id: JOB_ID, device_id: DEVICE_ID, status: "cancelled" }]), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + input);
  };

  const progressRes = await worker.fetch(new Request("https://megan.test/api/agent/jobs/" + JOB_ID + "/progress", {
    method: "POST",
    headers: { authorization: "Bearer " + DEVICE_TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ step_index: 1, action: "type_text_in_window", status: "running" })
  }), env, { waitUntil() {} });
  assert.equal(progressRes.status, 409);
  const progJson = await progressRes.json();
  assert.equal(progJson.cancelled, true);

  const ps1 = await readFile(new URL("../device-agent/MeganDeviceAgent.ps1", import.meta.url), "utf8");
  assert.match(ps1, /\$cancelled = \$true/);
  assert.match(ps1, /\$winAttempt -lt 8/);
  assert.match(ps1, /\$domText/);
  assert.match(ps1, /source_removed/);
});

test("voice interruption & cancellation wires AbortController, barge-in stop, and cancelled MediaRecorder guard", async () => {
  const appSource = await readFile(new URL("../megan-command-center/src/App.tsx", import.meta.url), "utf8");
  const audioSource = await readFile(new URL("../megan-command-center/src/utils/jarvisAudio.ts", import.meta.url), "utf8");
  assert.match(audioSource, /speechAbortController/);
  assert.match(audioSource, /signal:\s*controller\.signal/);
  assert.match(appSource, /mediaRecorderCancelledRef/);
  assert.match(appSource, /if\s*\(nextMuted\)\s*jarvisAudio\.stop\(\)/);
});

test("failure recovery returns safe, explicit errors for invalid device auth, expired user auth, and invalid job ID", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const DEVICE_ID = "77777777-7777-4777-8777-777777777777";
  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-secret"
  };

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ error: "invalid JWT" }), { status: 401 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_execution_devices") {
      if (url.searchParams.get("token_hash")?.includes("valid-")) {
        return new Response("[]", { status: 200 });
      }
      return new Response(JSON.stringify([{ id: DEVICE_ID, user_id: USER_ID, status: "active", permission_scopes: ["desktop.launch"] }]), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + input);
  };

  const expiredRes = await worker.fetch(new Request("https://megan.test/api/devices", {
    headers: { authorization: "Bearer expired-token" }
  }), env, { waitUntil() {} });
  assert.equal(expiredRes.status, 401);

  const shortDeviceRes = await worker.fetch(new Request("https://megan.test/api/agent/jobs", {
    headers: { authorization: "Bearer wrong-token" }
  }), env, { waitUntil() {} });
  assert.equal(shortDeviceRes.status, 401);

  const badJobRes = await worker.fetch(new Request("https://megan.test/api/agent/jobs/aaaa-bbbb/result", {
    method: "POST",
    headers: { authorization: "Bearer valid-length-device-token-0123456789abcdef", "content-type": "application/json" },
    body: "{}"
  }), env, { waitUntil() {} });
  assert.equal(badJobRes.status, 400);
});

