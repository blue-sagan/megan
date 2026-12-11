import test from "node:test";
import assert from "node:assert/strict";
import worker, { encryptSecret, isComposioSchemaReadOnly } from "../worker.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "supabase-user-token";
const PROJECT_KEY = "composio-project-secret-test";
const ENCRYPTION_KEY = "a".repeat(64);

function authRequest(path, body) {
  return new Request("https://megan.test" + path, {
    method: "POST",
    headers: {
      authorization: "Bearer " + TOKEN,
      "content-type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

test("Megan automatically reads relevant connected-app data and uses it in the same chat answer", async () => {
  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: ENCRYPTION_KEY,
    COMPOSIO_API_KEY: PROJECT_KEY
  };
  const encrypted = await encryptSecret("provider-secret-value", env);
  const originalFetch = globalThis.fetch;
  const calls = { model: [], composioExecute: [], pendingWrites: 0 };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";

    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID, email: "private@example.com" }), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_model_credentials") {
      return new Response(JSON.stringify([{
        provider: "openai",
        display_name: "OpenAI",
        base_url: "https://api.openai.com/v1",
        protocol: "openai",
        model_profiles: { fast: "gpt-4.1-mini" },
        encrypted_secret: encrypted,
        key_hint: "alue",
        enabled: true
      }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_composio_sessions") {
      if (method === "GET") return new Response(JSON.stringify([{ session_id: "trs_existing_session" }]), { status: 200 });
      throw new Error("The existing session should be reused, not replaced.");
    }
    if (url.hostname === "project.supabase.co" && method === "GET" &&
        ["/rest/v1/megan_model_preferences", "/rest/v1/megan_memories", "/rest/v1/megan_messages",
          "/rest/v1/megan_skills", "/rest/v1/megan_platform_skills", "/rest/v1/megan_composio_policies"].includes(url.pathname)) {
      return new Response("[]", { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_conversations" && method === "POST") {
      return new Response(JSON.stringify([{ id: "conversation-123" }]), { status: 201 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_conversations" && method === "PATCH") {
      return new Response(null, { status: 204 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_messages" && method === "POST") {
      return new Response(null, { status: 204 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_composio_pending_actions" && method === "POST") {
      calls.pendingWrites += 1;
      return new Response(JSON.stringify([{ id: "pending-should-not-exist", expires_at: new Date(Date.now() + 600000).toISOString() }]), { status: 201 });
    }

    if (url.hostname === "backend.composio.dev") {
      assert.equal(new Headers(init.headers).get("x-api-key"), PROJECT_KEY);
      if (url.pathname === "/api/v3.1/tool_router/session/trs_existing_session" && method === "GET") {
        return new Response(JSON.stringify({
          session_id: "trs_existing_session",
          config: { user_id: USER_ID }
        }), { status: 200 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/trs_existing_session/toolkits" && method === "GET") {
        assert.equal(url.searchParams.get("is_connected"), "true");
        return new Response(JSON.stringify({ items: [{
          slug: "gmail",
          name: "Gmail",
          connected_account: [
            { id: "ca_work_gmail", alias: "Work Inbox" },
            { id: "ca_personal_gmail", alias: "Personal Inbox" }
          ]
        }] }), { status: 200 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/trs_existing_session/search" && method === "POST") {
        return new Response(JSON.stringify({
          toolkit_connection_statuses: [{
            toolkit: "gmail",
            has_active_connection: true,
            accounts: [
              { id: "ca_work_gmail", alias: "Work Inbox", is_default: false },
              { id: "ca_personal_gmail", alias: "Personal Inbox", is_default: false }
            ]
          }],
          results: [{ primary_tool_slugs: ["GMAIL_LIST_EMAILS"], related_tool_slugs: [] }],
          tool_schemas: {
            GMAIL_LIST_EMAILS: {
              tool_slug: "GMAIL_LIST_EMAILS",
              toolkit: "gmail",
              description: "List emails in the connected Gmail inbox",
              read_only: true,
              input_schema: { type: "object", properties: {}, additionalProperties: false }
            }
          }
        }), { status: 200 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/trs_existing_session/execute" && method === "POST") {
        const payload = JSON.parse(init.body);
        calls.composioExecute.push(payload);
        return new Response(JSON.stringify({
          data: { emails: [{ subject: "Quarterly invoice is ready" }] }
        }), { status: 200 });
      }
    }

    if (url.hostname === "api.openai.com" && url.pathname === "/v1/chat/completions" && method === "POST") {
      const payload = JSON.parse(init.body);
      calls.model.push(payload);
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer provider-secret-value");
      if (calls.model.length === 1) {
        assert.ok(Array.isArray(payload.tools) && payload.tools.some(tool => tool.function?.name === "GMAIL_LIST_EMAILS"));
        return new Response(JSON.stringify({
          id: "completion-1",
          choices: [{
            message: {
              role: "assistant",
              content: "",
              tool_calls: [{
                id: "call-gmail-list",
                type: "function",
                function: { name: "GMAIL_LIST_EMAILS", arguments: JSON.stringify({ composio_account: "Work Inbox" }) }
              }]
            },
            finish_reason: "tool_calls"
          }]
        }), { status: 200 });
      }
      assert.ok(payload.tools?.some(tool => tool.function?.name === "GMAIL_LIST_EMAILS"),
        "the model should keep access to connected tools while it decides whether more steps are needed");
      assert.ok(JSON.stringify(payload.messages).includes("Quarterly invoice is ready"),
        "the read result must be passed back to the model before it writes its answer");
      return new Response(JSON.stringify({
        id: "completion-2",
        choices: [{
          message: { role: "assistant", content: "Your inbox includes a message titled Quarterly invoice is ready." },
          finish_reason: "stop"
        }]
      }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };

  try {
    const response = await worker.fetch(authRequest("/api/chat", {
      messages: [{ role: "user", content: "Check my Gmail and tell me what needs attention." }],
      model: "auto"
    }), env);
    const data = await response.json();

    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(calls.model.length, 2, "Megan should call the model again with the automatically read data");
    assert.equal(calls.composioExecute.length, 1, "one relevant read-only tool should be executed");
    assert.equal(calls.composioExecute[0].tool_slug, "GMAIL_LIST_EMAILS");
    assert.equal(calls.composioExecute[0].account, undefined,
      "Composio Router projects without multi-account routing must not receive an account selector");
    assert.deepEqual(calls.composioExecute[0].arguments, {});
    assert.equal(data.choices[0].message.content, "Your inbox includes a message titled Quarterly invoice is ready.");
    assert.equal(data.pending_actions.length, 1);
    assert.equal(data.pending_actions[0].status, "completed");
    assert.equal(calls.pendingWrites, 0, "read-only auto must not create an approval card");
    assert.equal(JSON.stringify(data).includes(PROJECT_KEY), false);
    assert.equal(JSON.stringify(data).includes("provider-secret-value"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Composio accounts default to read-only automatic access and never default to write automation", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    calls.push({ url, method });

    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID }), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_composio_sessions") {
      return new Response(JSON.stringify([{ session_id: "trs_existing_session" }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_composio_policies") {
      return new Response("[]", { status: 200 });
    }
    if (url.hostname === "backend.composio.dev") {
      assert.equal(new Headers(init.headers).get("x-api-key"), PROJECT_KEY);
      if (url.pathname.endsWith("/trs_existing_session") && method === "GET") {
        return new Response(JSON.stringify({ session_id: "trs_existing_session", config: { user_id: USER_ID } }), { status: 200 });
      }
      if (url.pathname.endsWith("/trs_existing_session/toolkits") && method === "GET") {
        assert.equal(url.searchParams.get("is_connected"), "true");
        return new Response(JSON.stringify({ items: [{
          slug: "gmail",
          name: "Gmail",
          connected_account: { id: "ca_user_gmail", status: "ACTIVE", alias: "Work Inbox" }
        }] }), { status: 200 });
      }
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };

  try {
    const response = await worker.fetch(new Request("https://megan.test/api/composio/accounts", {
      headers: { authorization: "Bearer " + TOKEN }
    }), {
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_ANON_KEY: "sb_publishable_example",
      COMPOSIO_API_KEY: PROJECT_KEY
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.data[0].policy, "read_only_auto");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Composio schema read-only flags fail closed when the provider explicitly marks a tool writable", () => {
  assert.equal(isComposioSchemaReadOnly({
    tool_slug: "GMAIL_READ_EMAILS",
    description: "Read messages from Gmail",
    read_only: true
  }), true);
  assert.equal(isComposioSchemaReadOnly({
    tool_slug: "GMAIL_READ_EMAILS",
    description: "Read messages from Gmail",
    read_only: false
  }), false);
  assert.equal(isComposioSchemaReadOnly({
    tool_slug: "GMAIL_UPDATE_EMAIL",
    description: "Read message metadata, then update it"
  }), false);
});


test("Megan discovers additional connected-app tools mid-task and completes a multi-step workflow", async () => {
  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: ENCRYPTION_KEY,
    COMPOSIO_API_KEY: PROJECT_KEY
  };
  const encrypted = await encryptSecret("provider-secret-value", env);
  const originalFetch = globalThis.fetch;
  const calls = { model: [], searches: [], executions: [], pendingWrites: 0, pendingPayloads: [] };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";

    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID, email: "private@example.com" }), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_model_credentials") {
      return new Response(JSON.stringify([{
        provider: "openai", display_name: "OpenAI", base_url: "https://api.openai.com/v1",
        protocol: "openai", model_profiles: { fast: "gpt-4.1-mini" }, encrypted_secret: encrypted,
        key_hint: "alue", enabled: true
      }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_composio_sessions") {
      return new Response(JSON.stringify([{ session_id: "trs_existing_session" }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && method === "GET" &&
      ["/rest/v1/megan_model_preferences", "/rest/v1/megan_memories", "/rest/v1/megan_messages",
        "/rest/v1/megan_skills", "/rest/v1/megan_platform_skills", "/rest/v1/megan_composio_policies"].includes(url.pathname)) {
      return new Response("[]", { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_conversations" && method === "POST") {
      return new Response(JSON.stringify([{ id: "conversation-multi-step" }]), { status: 201 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_conversations" && method === "PATCH") {
      return new Response(null, { status: 204 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_messages" && method === "POST") {
      return new Response(null, { status: 204 });
    }
    if (url.hostname === "project.supabase.co" &&
        url.pathname === "/rest/v1/megan_composio_pending_actions" && method === "POST") {
      calls.pendingWrites += 1;
      calls.pendingPayloads.push(JSON.parse(init.body));
      return new Response(JSON.stringify([{
        id: "pending-calendar-create",
        expires_at: new Date(Date.now() + 600000).toISOString()
      }]), { status: 201 });
    }

    if (url.hostname === "backend.composio.dev") {
      if (url.pathname === "/api/v3.1/tool_router/session/trs_existing_session" && method === "GET") {
        return new Response(JSON.stringify({ session_id: "trs_existing_session", config: { user_id: USER_ID } }), { status: 200 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/trs_existing_session/toolkits" && method === "GET") {
        assert.equal(url.searchParams.get("is_connected"), "true");
        return new Response(JSON.stringify({ items: [{
          slug: "googlecalendar",
          name: "Google Calendar",
          connected_account: { id: "ca_team_calendar", alias: "Team Calendar", is_default: true }
        }] }), { status: 200 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/trs_existing_session/search" && method === "POST") {
        const payload = JSON.parse(init.body);
        const query = String(payload.queries?.[0]?.use_case || "");
        calls.searches.push(query);
        const isDiscovery = /create|new event|event/i.test(query) && calls.searches.length > 1;
        return new Response(JSON.stringify({
          toolkit_connection_statuses: [{
            toolkit: "googlecalendar", has_active_connection: true
          }],
          results: [{
            primary_tool_slugs: [isDiscovery ? "GCAL_CREATE_EVENT" : "GCAL_LIST_EVENTS"],
            related_tool_slugs: []
          }],
          tool_schemas: isDiscovery ? {
            GCAL_CREATE_EVENT: {
              tool_slug: "GCAL_CREATE_EVENT", toolkit: "googlecalendar",
              description: "Create a calendar event in the connected Google Calendar",
              read_only: false,
              input_schema: {
                type: "object",
                properties: { summary: { type: "string" }, start: { type: "string" } },
                required: ["summary", "start"],
                additionalProperties: false
              }
            }
          } : {
            GCAL_LIST_EVENTS: {
              tool_slug: "GCAL_LIST_EVENTS", toolkit: "googlecalendar",
              description: "List events in the connected Google Calendar",
              read_only: true,
              input_schema: { type: "object", properties: {}, additionalProperties: false }
            }
          }
        }), { status: 200 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/trs_existing_session/execute" && method === "POST") {
        const payload = JSON.parse(init.body);
        calls.executions.push(payload);
        return new Response(JSON.stringify({ data: { events: [{ summary: "Team planning", date: "2026-12-12" }] } }), { status: 200 });
      }
    }

    if (url.hostname === "api.openai.com" && url.pathname === "/v1/chat/completions") {
      const payload = JSON.parse(init.body);
      calls.model.push(payload);
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer provider-secret-value");
      if (calls.model.length === 1) {
        assert.ok(payload.tools?.some(tool => tool.function?.name === "MEGAN_DISCOVER_CONNECTED_APP_TOOLS"),
          "the model must be able to search for additional connected-app actions");
        return new Response(JSON.stringify({
          choices: [{ message: {
            role: "assistant", content: "",
            tool_calls: [{
              id: "call-calendar-list", type: "function",
              function: { name: "GCAL_LIST_EVENTS", arguments: "{}" }
            }]
          }, finish_reason: "tool_calls" }]
        }), { status: 200 });
      }
      if (calls.model.length === 2) {
        assert.ok(JSON.stringify(payload.messages).includes("Team planning"),
          "the first tool result must be returned to the model");
        return new Response(JSON.stringify({
          choices: [{ message: {
            role: "assistant", content: "",
            tool_calls: [{
              id: "call-discover-create", type: "function",
              function: {
                name: "MEGAN_DISCOVER_CONNECTED_APP_TOOLS",
                arguments: JSON.stringify({ query: "Create a new Google Calendar event" })
              }
            }]
          }, finish_reason: "tool_calls" }]
        }), { status: 200 });
      }
      if (calls.model.length === 3) {
        assert.ok(payload.tools?.some(tool => tool.function?.name === "GCAL_CREATE_EVENT"),
          "the tool found by the second search must become available in the next model turn");
        assert.ok(JSON.stringify(payload.messages).includes("GCAL_CREATE_EVENT"),
          "the model must receive the tool-discovery result");
        return new Response(JSON.stringify({
          choices: [{ message: {
            role: "assistant", content: "",
            tool_calls: [{
              id: "call-calendar-create", type: "function",
              function: {
                name: "GCAL_CREATE_EVENT",
                arguments: JSON.stringify({ summary: "Follow-up", start: "2026-12-13T10:00:00Z" })
              }
            }]
          }, finish_reason: "tool_calls" }]
        }), { status: 200 });
      }
      if (calls.model.length === 4) {
        assert.ok(JSON.stringify(payload.messages).includes("awaiting user approval"),
          "Megan must tell the model that a write is pending rather than pretending it completed");
        return new Response(JSON.stringify({
          choices: [{ message: {
            role: "assistant",
            content: "I found your Team planning event. I have prepared the new Follow-up event and it is waiting for your approval."
          }, finish_reason: "stop" }]
        }), { status: 200 });
      }
      throw new Error("Unexpected extra model call");
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };

  try {
    const response = await worker.fetch(authRequest("/api/chat", {
      messages: [{ role: "user", content: "Review my calendar and prepare a follow-up event." }],
      model: "auto"
    }), env);
    const data = await response.json();

    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(calls.model.length, 4);
    assert.equal(calls.searches.length, 2);
    assert.equal(calls.executions.length, 1);
    assert.equal(calls.executions[0].tool_slug, "GCAL_LIST_EVENTS");
    assert.equal(calls.executions[0].account, undefined,
      "Composio Router execution must not send the unsupported account selector");
    assert.equal(calls.pendingWrites, 1);
    assert.equal(Object.hasOwn(calls.pendingPayloads[0].tool_arguments, "composio_account"), false,
      "approval records must not persist an account selector unsupported by this Composio project");
    assert.match(data.choices[0].message.content, /waiting for your approval/i);
    assert.equal(data.pending_actions.length, 2);
    assert.equal(data.pending_actions[0].tool_slug, "GCAL_LIST_EVENTS");
    assert.equal(data.pending_actions[0].status, "completed");
    assert.equal(data.pending_actions[1].tool_slug, "GCAL_CREATE_EVENT");
    assert.equal(data.pending_actions[1].status, "pending");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("an approved-action continuation stores only the assistant result in the existing conversation", async () => {
  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    MEGAN_ENCRYPTION_KEY: ENCRYPTION_KEY
  };
  const encrypted = await encryptSecret("provider-secret-value", env);
  const originalFetch = globalThis.fetch;
  const savedMessages = [];
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    calls.push({ path: url.pathname, method, body: init.body ? JSON.parse(init.body) : null });

    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID, email: "private@example.com" }), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_model_credentials") {
      return new Response(JSON.stringify([{
        provider: "openai", display_name: "OpenAI", base_url: "https://api.openai.com/v1",
        protocol: "openai", model_profiles: { fast: "gpt-4.1-mini" }, encrypted_secret: encrypted,
        key_hint: "alue", enabled: true
      }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && method === "GET" &&
      ["/rest/v1/megan_model_preferences", "/rest/v1/megan_memories", "/rest/v1/megan_messages",
        "/rest/v1/megan_skills", "/rest/v1/megan_platform_skills"].includes(url.pathname)) {
      return new Response("[]", { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_conversations" && method === "GET") {
      return new Response(JSON.stringify([{ id: "conversation-existing" }]), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_conversations" && method === "PATCH") {
      return new Response(null, { status: 204 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_messages" && method === "POST") {
      savedMessages.push(...(Array.isArray(init.body) ? init.body : JSON.parse(init.body)));
      return new Response(null, { status: 204 });
    }
    if (url.hostname === "api.openai.com" && url.pathname === "/v1/chat/completions") {
      return new Response(JSON.stringify({
        id: "continuation-completion",
        choices: [{
          message: { role: "assistant", content: "The approved event has been saved. Your follow-up task is complete." },
          finish_reason: "stop"
        }]
      }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };

  try {
    const response = await worker.fetch(authRequest("/api/chat", {
      messages: [
        { role: "user", content: "Create a follow-up calendar event." },
        { role: "assistant", content: "The event action was approved and completed. Verified result: event_id=evt-123. Continue the original request." }
      ],
      model: "auto",
      conversation_id: "conversation-existing",
      is_tool_continuation: true
    }), env);
    const data = await response.json();

    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.thread_id, "conversation-existing");
    assert.equal(data.choices[0].message.content, "The approved event has been saved. Your follow-up task is complete.");
    assert.equal(savedMessages.length, 1);
    assert.equal(savedMessages[0].role, "assistant");
    assert.equal(savedMessages[0].conversation_id, "conversation-existing");
    assert.equal(calls.some(call =>
      call.path === "/rest/v1/megan_conversations" && call.method === "POST"), false,
      "a continuation must not create a second conversation");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
