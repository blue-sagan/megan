import test from "node:test";
import assert from "node:assert/strict";
import worker, { encryptSecret } from "../worker.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "supabase-user-token";
const PROJECT_KEY = "composio-project-secret-test";
const ENCRYPTION_KEY = "a".repeat(64);
const PENDING_ID = "33333333-3333-4333-8333-333333333333";
const SESSION_ID = "trs_existing_session";

function baseRequest(path, options = {}) {
  return new Request("https://megan.test" + path, {
    ...options,
    headers: {
      authorization: "Bearer " + TOKEN,
      ...(options.headers || {})
    }
  });
}

function buildEnv() {
  return {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: ENCRYPTION_KEY,
    COMPOSIO_API_KEY: PROJECT_KEY
  };
}

async function withMocks(t, handler, { protocol = "openai" } = {}) {
  const env = buildEnv();
  const encryptedProviderKey = await encryptSecret("provider-secret", env);
  const state = {
    calls: [],
    pendingStatus: "pending",
    pendingInserted: null,
    executed: 0,
    providerPayload: null,
    providerCalls: 0
  };
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers || {});
    state.calls.push({ url, init, headers });

    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      assert.equal(headers.get("authorization"), "Bearer " + TOKEN);
      return new Response(JSON.stringify({ id: USER_ID, email: "user@example.com" }), { status: 200 });
    }

    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_model_credentials") {
      return new Response(JSON.stringify([{
        provider: "openai",
        display_name: "OpenAI",
        base_url: protocol === "anthropic" ? "https://api.anthropic.com/v1" : "https://api.openai.com/v1",
        protocol,
        model_profiles: { fast: protocol === "anthropic" ? "claude-3-5-haiku-latest" : "gpt-4o-mini" },
        encrypted_secret: encryptedProviderKey,
        key_hint: "cret",
        enabled: true
      }]), { status: 200 });
    }

    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_memories") {
      return new Response("[]", { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_messages" && (init.method || "GET") === "GET") {
      return new Response("[]", { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_skills") {
      return new Response("[]", { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_platform_skills") {
      return new Response("[]", { status: 200 });
    }

    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_composio_sessions") {
      assert.equal(headers.get("authorization"), "Bearer " + TOKEN);
      if ((init.method || "GET") === "GET") {
        return new Response(JSON.stringify([{ session_id: SESSION_ID }]), { status: 200 });
      }
    }

    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_composio_pending_actions") {
      assert.equal(headers.get("authorization"), "Bearer " + TOKEN);
      if (init.method === "POST") {
        state.pendingInserted = JSON.parse(init.body);
        return new Response(JSON.stringify([{
          id: PENDING_ID,
          tool_slug: state.pendingInserted.tool_slug,
          description: state.pendingInserted.description,
          expires_at: state.pendingInserted.expires_at
        }]), { status: 201 });
      }
      if (init.method === "PATCH") {
        if (url.searchParams.get("status") === "eq.pending" && state.pendingStatus === "pending") {
          const update = JSON.parse(init.body);
          state.pendingStatus = update.status;
          return new Response(JSON.stringify([{
            id: PENDING_ID,
            tool_slug: "GMAIL_SEND_EMAIL",
            tool_arguments: { to: "customer@example.com", subject: "Your booking", body: "Confirmed" },
            description: "Send a message using the connected Gmail account."
          }]), { status: 200 });
        }
        if (!url.searchParams.has("status")) {
          state.pendingStatus = JSON.parse(init.body).status;
          return new Response(null, { status: 204 });
        }
        return new Response("[]", { status: 200 });
      }
    }

    if (url.hostname === "backend.composio.dev") {
      assert.equal(headers.get("x-api-key"), PROJECT_KEY);
      if (url.pathname === "/api/v3.1/tool_router/session/" + SESSION_ID && (init.method || "GET") === "GET") {
        return new Response(JSON.stringify({
          session_id: SESSION_ID,
          config: { user_id: USER_ID }
        }), { status: 200 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/" + SESSION_ID + "/search" && init.method === "POST") {
        const query = JSON.parse(init.body);
        assert.ok(query.queries[0].use_case.includes("Send a confirmation email"));
        return new Response(JSON.stringify({
          results: [{
            primary_tool_slugs: ["GMAIL_SEND_EMAIL", "GOOGLEDRIVE_DELETE_FILE"],
            related_tool_slugs: []
          }],
          toolkit_connection_statuses: [
            { toolkit: "gmail", has_active_connection: true, accounts: [{ id: "ca_gmail_1", status: "ACTIVE" }] },
            { toolkit: "googledrive", has_active_connection: false, accounts: [] }
          ],
          tool_schemas: {
            GMAIL_SEND_EMAIL: {
              toolkit: "gmail",
              tool_slug: "GMAIL_SEND_EMAIL",
              description: "Send an email using the connected Gmail account.",
              input_schema: {
                type: "object",
                properties: {
                  to: { type: "string" },
                  subject: { type: "string" },
                  body: { type: "string" }
                },
                required: ["to", "subject", "body"]
              }
            },
            GOOGLEDRIVE_DELETE_FILE: {
              toolkit: "googledrive",
              tool_slug: "GOOGLEDRIVE_DELETE_FILE",
              description: "Delete a Drive file.",
              input_schema: { type: "object", properties: { file_id: { type: "string" } } }
            }
          }
        }), { status: 200 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/" + SESSION_ID + "/execute" && init.method === "POST") {
        state.executed += 1;
        const payload = JSON.parse(init.body);
        assert.equal(payload.tool_slug, "GMAIL_SEND_EMAIL");
        assert.equal(payload.arguments.to, "customer@example.com");
        assert.equal(Object.hasOwn(payload, "account"), false,
          "Composio projects without multi-account routing must not receive the unsupported account parameter");
        return new Response(JSON.stringify({
          data: {
            status: "success",
            message_id: "mail-123",
            access_token: "must-not-be-returned"
          }
        }), { status: 200 });
      }
    }

    if (url.hostname === "api.openai.com" && url.pathname === "/v1/chat/completions") {
      assert.equal(headers.get("authorization"), "Bearer provider-secret");
      const payload = JSON.parse(init.body);
      if (state.providerCalls === 0) state.providerPayload = payload;
      state.providerCalls += 1;
      if (state.providerCalls > 1) {
        return new Response(JSON.stringify({
          id: "chatcmpl_tool_followup",
          choices: [{ message: { role: "assistant", content: "The email is prepared and awaiting your approval." }, finish_reason: "stop" }]
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        id: "chatcmpl_123",
        choices: [{
          index: 0,
          message: {
            role: "assistant",
            content: "I have prepared the email. Please review it below.",
            tool_calls: [{
              id: "call_1",
              type: "function",
              function: {
                name: "GMAIL_SEND_EMAIL",
                arguments: JSON.stringify({
                  to: "customer@example.com",
                  subject: "Your booking",
                  body: "Confirmed"
                })
              }
            }]
          }
        }]
      }), { status: 200 });
    }

    if (url.hostname === "api.anthropic.com" && url.pathname === "/v1/messages") {
      assert.equal(headers.get("x-api-key"), "provider-secret");
      assert.equal(headers.get("anthropic-version"), "2023-06-01");
      const payload = JSON.parse(init.body);
      if (state.providerCalls === 0) state.providerPayload = payload;
      state.providerCalls += 1;
      if (state.providerCalls > 1) {
        return new Response(JSON.stringify({
          id: "msg_tool_followup",
          model: "claude-3-5-haiku-latest",
          stop_reason: "end_turn",
          content: [{ type: "text", text: "The email is prepared and awaiting your approval." }]
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        id: "msg_123",
        model: "claude-3-5-haiku-latest",
        stop_reason: "tool_use",
        content: [
          { type: "text", text: "I have prepared the email. Please review it below." },
          { type: "tool_use", id: "toolu_123", name: "GMAIL_SEND_EMAIL", input: {
            to: "customer@example.com", subject: "Your booking", body: "Confirmed"
          } }
        ]
      }), { status: 200 });
    }

    // The desktop agent probes device capabilities on every chat turn. No devices
    // are enrolled in these fixtures, so Megan advertises capability discovery only.
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_execution_devices") {
      return new Response(JSON.stringify([]), { status: 200 });
    }

    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_conversations" && init.method === "POST") {
      return new Response(JSON.stringify([{ id: "conversation-123" }]), { status: 201 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_messages" && init.method === "POST") {
      return new Response(null, { status: 204 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_conversations" && init.method === "PATCH") {
      return new Response(null, { status: 204 });
    }

    throw new Error("Unexpected fetch: " + url.toString());
  };

  t.after(() => { globalThis.fetch = originalFetch; });
  return handler({ env, state });
}

test("chat offers only tools for apps with active user connections and requests approval before execution", async (t) => {
  await withMocks(t, async ({ env, state }) => {
    const response = await worker.fetch(baseRequest("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Send a confirmation email to customer@example.com." }],
        model: "auto"
      })
    }), env);

    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.pending_actions.length, 1);
    assert.equal(data.pending_actions[0].tool_slug, "GMAIL_SEND_EMAIL");
    assert.equal(data.pending_actions[0].id, PENDING_ID);
    assert.equal(state.pendingInserted.user_id, USER_ID);
    assert.equal(state.pendingInserted.tool_slug, "GMAIL_SEND_EMAIL");
    assert.deepEqual(state.pendingInserted.tool_arguments, {
      to: "customer@example.com", subject: "Your booking", body: "Confirmed"
    });
    // The model receives the connected-app tool, Megan's execution registry (desktop,
    // web research, document and status tools) and the discovery tool. Assert the
    // capability set instead of a brittle exact count that would hide a missing tool.
    assert.equal(state.providerPayload.tools.some((tool) => tool.function.name === "GMAIL_SEND_EMAIL"), true);
    assert.equal(state.providerPayload.tools.some((tool) => tool.function.name === "web_research"), true);
    assert.equal(state.providerPayload.tools.some((tool) => tool.function.name === "get_desktop_capabilities"), true);
    assert.equal(state.providerPayload.tools.some((tool) => tool.function.name === "MEGAN_DISCOVER_CONNECTED_APP_TOOLS"), true);
    assert.equal(state.providerPayload.tools.some((tool) => tool.function.name === "GOOGLEDRIVE_DELETE_FILE"), false);
    assert.equal(state.executed, 0, "Megan must not run app actions before the user approves");
    assert.equal(JSON.stringify(data).includes(PROJECT_KEY), false);
  });
});

test("Anthropic models receive their native Composio tool schema and still require user approval", async (t) => {
  await withMocks(t, async ({ env, state }) => {
    const response = await worker.fetch(baseRequest("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Send a confirmation email to customer@example.com." }],
        model: "auto"
      })
    }), env);

    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.pending_actions.length, 1);
    assert.equal(data.pending_actions[0].tool_slug, "GMAIL_SEND_EMAIL");
    assert.equal(state.providerPayload.tools.some((tool) => tool.name === "web_research"), true);
    const gmailTool = state.providerPayload.tools.find((tool) => tool.name === "GMAIL_SEND_EMAIL");
    assert.equal(gmailTool.input_schema.type, "object");
    assert.equal(state.providerPayload.tools.some((tool) => tool.name === "MEGAN_DISCOVER_CONNECTED_APP_TOOLS"), true);
    assert.deepEqual(state.providerPayload.tool_choice, { type: "auto" });
    assert.equal(state.executed, 0, "Anthropic tool-use requests also require explicit user approval");
  }, { protocol: "anthropic" });
});

test("approval executes only the pending action owned by the signed-in user and redacts returned credentials", async (t) => {
  await withMocks(t, async ({ env, state }) => {
    const response = await worker.fetch(baseRequest("/api/composio/actions/" + PENDING_ID + "/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    }), env);
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.status, "completed");
    assert.equal(data.tool_slug, "GMAIL_SEND_EMAIL");
    assert.equal(state.executed, 1);
    assert.equal(state.pendingStatus, "completed");
    assert.equal(data.result.message_id, "mail-123");
    assert.equal(data.result.access_token, "[redacted]");
    assert.equal(JSON.stringify(data).includes("must-not-be-returned"), false);

    const replay = await worker.fetch(baseRequest("/api/composio/actions/" + PENDING_ID + "/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    }), env);
    assert.equal(replay.status, 409);
    assert.equal(state.executed, 1, "a completed action must never execute twice");
  });
});

test("unrecognized Composio tool calls are ignored rather than executed", async (t) => {
  await withMocks(t, async ({ env, state }) => {
    // Change the model result to an unadvertised function name.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(input);
      if (url.hostname === "api.openai.com") {
        state.providerPayload = JSON.parse(init.body);
        return new Response(JSON.stringify({
          choices: [{
            message: {
              role: "assistant",
              content: "I cannot perform that action safely.",
              tool_calls: [{
                id: "call_unknown",
                type: "function",
                function: { name: "UNLISTED_SEND_SECRET", arguments: "{}" }
              }]
            }
          }]
        }), { status: 200 });
      }
      return originalFetch(input, init);
    };

    const response = await worker.fetch(baseRequest("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Send a confirmation email." }],
        model: "auto"
      })
    }), env);

    const data = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(data.pending_actions, []);
    assert.equal(state.executed, 0);
    globalThis.fetch = originalFetch;
  });
});
