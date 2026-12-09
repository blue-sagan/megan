import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const TOKEN = "supabase-user-token";
const PROJECT_KEY = "composio-project-secret-test";

function mockBackend({ sessionRows = [], sessionOwner = USER_ID } = {}) {
  const state = { sessionRows: structuredClone(sessionRows), calls: [], created: 0 };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers || {});
    state.calls.push({ url, init, headers });

    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      assert.equal(headers.get("authorization"), "Bearer " + TOKEN);
      return new Response(JSON.stringify({ id: USER_ID, email: "private@example.com" }), { status: 200 });
    }
    if (url.hostname === "project.supabase.co" && url.pathname === "/rest/v1/megan_composio_sessions") {
      assert.equal(headers.get("authorization"), "Bearer " + TOKEN);
      if ((init.method || "GET") === "GET") {
        return new Response(JSON.stringify(state.sessionRows), { status: 200 });
      }
      if (init.method === "POST") {
        const row = JSON.parse(init.body);
        assert.equal(row.user_id, USER_ID);
        state.sessionRows = [row];
        return new Response(null, { status: 204 });
      }
    }

    if (url.hostname === "backend.composio.dev") {
      assert.equal(headers.get("x-api-key"), PROJECT_KEY, "only the server-side project key authenticates to Composio");
      if (url.pathname === "/api/v3.1/tool_router/session" && init.method === "POST") {
        state.created += 1;
        const payload = JSON.parse(init.body);
        assert.equal(payload.user_id, USER_ID, "session identity must be the verified Supabase user ID");
        return new Response(JSON.stringify({
          session_id: "trs_new_user_session",
          config: { user_id: USER_ID }
        }), { status: 201 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/trs_existing_session" && (init.method || "GET") === "GET") {
        return new Response(JSON.stringify({
          session_id: "trs_existing_session",
          config: { user_id: sessionOwner }
        }), { status: 200 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/trs_new_user_session" && (init.method || "GET") === "GET") {
        return new Response(JSON.stringify({
          session_id: "trs_new_user_session",
          config: { user_id: USER_ID }
        }), { status: 200 });
      }
      if (url.pathname.endsWith("/toolkits") && (init.method || "GET") === "GET") {
        const connectedOnly = url.searchParams.get("is_connected") === "true";
        return new Response(JSON.stringify({ items: connectedOnly ? [
          { slug: "gmail", name: "Gmail", connected_account: {
            id: "ca_user_gmail", user_id: USER_ID, status: "ACTIVE",
            created_at: "2026-12-10T00:00:00Z", alias: "Work Inbox"
          } }
        ] : [
          { slug: "gmail", name: "Gmail", meta: { description: "Email" } },
          { slug: "googlecalendar", name: "Google Calendar", meta: { description: "Calendar" } }
        ] }), { status: 200 });
      }
      if (url.pathname.endsWith("/link") && init.method === "POST") {
        const payload = JSON.parse(init.body);
        assert.equal(payload.toolkit, "gmail");
        assert.equal(payload.alias, "My work inbox");
        assert.equal(payload.callback_url, "https://megan.melyqratech.site/app?composio=connected");
        return new Response(JSON.stringify({ redirect_url: "https://app.composio.dev/link/example" }), { status: 201 });
      }
    }
    throw new Error("Unexpected fetch: " + url.toString());
  };

  return {
    state,
    restore() { globalThis.fetch = originalFetch; }
  };
}

function env(extra = {}) {
  return {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_example",
    COMPOSIO_API_KEY: PROJECT_KEY,
    ...extra
  };
}

function authRequest(path, options = {}) {
  return new Request("https://megan.test" + path, {
    ...options,
    headers: {
      authorization: "Bearer " + TOKEN,
      ...(options.headers || {})
    }
  });
}

test("first Composio request creates and persists a session for the authenticated Megan user", async () => {
  const backend = mockBackend();
  try {
    const response = await worker.fetch(authRequest("/api/composio/status"), env());
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.configured, true);
    assert.equal(data.session_ready, true);
    assert.equal(backend.state.created, 1);
    assert.deepEqual(backend.state.sessionRows, [{
      user_id: USER_ID,
      session_id: "trs_new_user_session",
      updated_at: backend.state.sessionRows[0].updated_at
    }]);
    assert.equal(JSON.stringify(data).includes(PROJECT_KEY), false);
  } finally {
    backend.restore();
  }
});

test("existing Composio sessions are reused only when their owner matches the signed-in user", async () => {
  const backend = mockBackend({ sessionRows: [{ session_id: "trs_existing_session" }] });
  try {
    const response = await worker.fetch(authRequest("/api/composio/status"), env());
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.configured, true);
    assert.equal(backend.state.created, 0);
    assert.equal(backend.state.calls.some((call) => call.url.pathname === "/api/v3.1/tool_router/session"), false);
  } finally {
    backend.restore();
  }
});

test("a session owned by another user is never reused and is replaced with a user-owned session", async () => {
  const backend = mockBackend({
    sessionRows: [{ session_id: "trs_existing_session" }],
    sessionOwner: OTHER_USER_ID
  });
  try {
    const response = await worker.fetch(authRequest("/api/composio/status"), env());
    assert.equal(response.status, 200);
    assert.equal(backend.state.created, 1);
    assert.equal(backend.state.sessionRows[0].session_id, "trs_new_user_session");
  } finally {
    backend.restore();
  }
});

test("toolkit discovery and app authorization are performed through the user's Composio session", async () => {
  const backend = mockBackend({ sessionRows: [{ session_id: "trs_existing_session" }] });
  try {
    const toolkitResponse = await worker.fetch(authRequest("/api/composio/toolkits?search=gmail"), env());
    const toolkits = await toolkitResponse.json();
    assert.equal(toolkitResponse.status, 200);
    assert.equal(toolkits.data[0].slug, "gmail");

    const linkResponse = await worker.fetch(authRequest("/api/composio/connect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ toolkit_slug: "gmail", alias: "My work inbox" })
    }), env());
    const link = await linkResponse.json();
    assert.equal(linkResponse.status, 200);
    assert.equal(link.redirect_url, "https://app.composio.dev/link/example");
    assert.equal(backend.state.calls.some((call) => call.url.pathname === "/api/v3.1/tool_router/session/trs_existing_session/link"), true);
  } finally {
    backend.restore();
  }
});

test("connected accounts are listed from the signed-in user's Composio session only", async () => {
  const backend = mockBackend({ sessionRows: [{ session_id: "trs_existing_session" }] });
  try {
    const response = await worker.fetch(authRequest("/api/composio/accounts"), env());
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.data.length, 1);
    assert.equal(data.data[0].id, "ca_user_gmail");
    assert.equal(data.data[0].alias, "Work Inbox");
    assert.equal(data.data[0].toolkit, "gmail");
    assert.equal(backend.state.calls.some((call) =>
      call.url.pathname === "/api/v3.1/tool_router/session/trs_existing_session/toolkits" &&
      call.url.searchParams.get("is_connected") === "true"), true);
  } finally {
    backend.restore();
  }
});

test("the legacy endpoint for uploading per-user Composio API keys is disabled", async () => {
  const backend = mockBackend();
  try {
    const response = await worker.fetch(authRequest("/api/composio/key", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ api_key: "should-not-be-accepted" })
    }), env());
    assert.equal(response.status, 404);
    assert.equal(backend.state.created, 0);
  } finally {
    backend.restore();
  }
});

test("Composio features fail closed when the Worker project secret is missing", async () => {
  const backend = mockBackend();
  try {
    const response = await worker.fetch(authRequest("/api/composio/status"), env({ COMPOSIO_API_KEY: "" }));
    assert.equal(response.status, 503);
    const data = await response.json();
    assert.match(data.error, /Composio.*not configured/i);
    assert.equal(backend.state.created, 0);
  } finally {
    backend.restore();
  }
});
