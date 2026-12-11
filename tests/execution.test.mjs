import test from "node:test";
import assert from "node:assert/strict";
import { validateExecutionInput, canTransitionExecution, SAFE_ACTIONS, runExecutionScheduler } from "../execution.js";

test("device task defaults to supervised approval", () => {
  const task = validateExecutionInput({ title: "Research", instructions: "Compare options.", target: "device", action: "get_system_info" });
  assert.equal(task.target, "device");
  assert.equal(task.mode, "supervised");
  assert.equal(task.status, "awaiting_approval");
  assert.equal(task.approval_required, true);
});

test("autonomous device task can be queued when explicitly approval-free and action is allow-listed", () => {
  const task = validateExecutionInput({
    title: "Check disk", instructions: "Report disk usage", target: "device",
    mode: "autonomous", approval_required: false, action: "get_disk_usage"
  });
  assert.equal(task.status, "queued");
  assert.equal(task.approval_required, false);
  assert.equal(SAFE_ACTIONS.has(task.action), true);
});

test("rejects unknown device shell actions", () => {
  assert.throws(() => validateExecutionInput({
    title: "Run command", instructions: "run arbitrary code", target: "device",
    mode: "x", action: "run_shell"
  }), /approved device catalogue/);
});

test("scheduled tasks must be valid and in the future", () => {
  assert.throws(() => validateExecutionInput({
    title: "Later", instructions: "Do it", schedule_at: "not-a-date"
  }), /valid future date/);
});

test("execution state machine rejects terminal-state resurrection except explicit retry path", () => {
  assert.equal(canTransitionExecution("queued", "running"), true);
  assert.equal(canTransitionExecution("completed", "queued"), false);
  assert.equal(canTransitionExecution("running", "completed"), true);
  assert.equal(canTransitionExecution("awaiting_approval", "queued"), true);
});

test("scheduled approval remains required when task reaches its scheduled time", () => {
  const task = validateExecutionInput({ title: "Later", instructions: "Run report", target: "device", action: "get_system_info", mode: "supervised", schedule_at: new Date(Date.now() + 60000).toISOString() });
  assert.equal(task.status, "scheduled");
  assert.equal(task.approval_required, true);
});

test("cloud jobs accept only MCP and Composio adapters", () => {
  assert.throws(() => validateExecutionInput({ title: "Bad", instructions: "Run", target: "cloud", action: "shell" }), /MCP or Composio/);
  const task = validateExecutionInput({ title: "Tool call", instructions: "Run tool", target: "cloud", mode: "autonomous", approval_required: false, action: "mcp_tool", arguments: { server_id: "00000000-0000-4000-8000-000000000001", tool_name: "search" } });
  assert.equal(task.status, "queued");
});

test("device tasks cannot be queued without an approved action", () => {
  assert.throws(() => validateExecutionInput({ title: "Missing action", instructions: "Run", target: "device" }), /Select an action/);
});

test("Composio cloud jobs use the user's session without requiring an unsupported account selector", () => {
  const task = validateExecutionInput({
    title: "Read my calendar",
    instructions: "Find my next meeting",
    target: "cloud",
    mode: "autonomous",
    approval_required: false,
    action: "composio_tool",
    arguments: {
      tool_slug: "GOOGLECALENDAR_LIST_EVENTS",
      tool_arguments: { time_min: "2026-12-11T00:00:00Z" }
    }
  });
  assert.equal(task.status, "queued");
  assert.equal(task.arguments.tool_slug, "GOOGLECALENDAR_LIST_EVENTS");
  assert.equal("connected_account_id" in task.arguments, false);
});

test("Composio cloud jobs reject malformed tool slugs", () => {
  assert.throws(() => validateExecutionInput({
    title: "Bad tool", instructions: "Run it", target: "cloud",
    mode: "autonomous", approval_required: false, action: "composio_tool",
    arguments: { tool_slug: "not a valid slug" }
  }), /valid Composio tool slug/);
});


const DURABLE_USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const DURABLE_SESSION_ID = "trs_durable_test_session";
const DURABLE_JOB_ID = "44444444-4444-4444-8444-444444444444";

function mockDurableComposioFetch(t, { sessionOwner = DURABLE_USER_ID } = {}) {
  const state = { calls: [], executePayload: null, persisted: null, executed: 0 };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers || {});
    state.calls.push({ url, init, headers });

    if (url.hostname === "project.supabase.co") {
      assert.equal(headers.get("authorization"), "Bearer service-role-test");
      assert.equal(headers.get("apikey"), "service-role-test");
      if (url.pathname.endsWith("/rpc/megan_recover_stale_executions")) {
        return new Response(JSON.stringify({ recovered_cloud: 0, failed_cloud: 0, recovered_device: 0, failed_device: 0 }), { status: 200 });
      }
      if (url.pathname.endsWith("/rpc/megan_promote_scheduled_executions")) {
        return new Response(JSON.stringify({ promoted: 0 }), { status: 200 });
      }
      if (url.pathname.endsWith("/rpc/megan_claim_cloud_executions")) {
        return new Response(JSON.stringify([{
          id: DURABLE_JOB_ID,
          user_id: DURABLE_USER_ID,
          action: "composio_tool",
          arguments: { tool_slug: "GMAIL_GET_PROFILE", tool_arguments: {} }
        }]), { status: 200 });
      }
      if (url.pathname === "/rest/v1/megan_composio_sessions") {
        assert.equal(url.searchParams.get("user_id"), "eq." + DURABLE_USER_ID);
        return new Response(JSON.stringify([{ session_id: DURABLE_SESSION_ID }]), { status: 200 });
      }
      if (url.pathname === "/rest/v1/megan_execution_jobs" && init.method === "PATCH") {
        state.persisted = JSON.parse(init.body);
        return new Response(null, { status: 204 });
      }
    }

    if (url.hostname === "backend.composio.dev") {
      assert.equal(headers.get("x-api-key"), "composio-project-test");
      if (url.pathname === "/api/v3.1/tool_router/session/" + DURABLE_SESSION_ID && (init.method || "GET") === "GET") {
        return new Response(JSON.stringify({
          session_id: DURABLE_SESSION_ID,
          config: { user_id: sessionOwner }
        }), { status: 200 });
      }
      if (url.pathname === "/api/v3.1/tool_router/session/" + DURABLE_SESSION_ID + "/execute" && init.method === "POST") {
        state.executed += 1;
        state.executePayload = JSON.parse(init.body);
        return new Response(JSON.stringify({
          data: { status: "success", profile: { email: "user@example.com" }, access_token: "never-persist-this" }
        }), { status: 200 });
      }
    }
    throw new Error("Unexpected durable execution request: " + url.toString());
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return state;
}

test("durable Composio jobs execute through the owner-verified Tool Router session and persist redacted results", async (t) => {
  const state = mockDurableComposioFetch(t);
  const result = await runExecutionScheduler({
    SUPABASE_URL: "https://project.supabase.co",
    MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
    COMPOSIO_API_KEY: "composio-project-test"
  });

  assert.equal(result.completed, 1);
  assert.equal(result.failed, 0);
  assert.equal(state.executed, 1);
  assert.deepEqual(state.executePayload, { tool_slug: "GMAIL_GET_PROFILE", arguments: {} });
  assert.equal(Object.hasOwn(state.executePayload, "account"), false);
  assert.equal(state.persisted.status, "completed");
  const saved = JSON.parse(state.persisted.result);
  assert.equal(saved.profile.email, "user@example.com");
  assert.equal(saved.access_token, "[redacted]");
  assert.equal(JSON.stringify(state.persisted).includes("never-persist-this"), false);
});

test("durable Composio jobs fail closed when the stored session belongs to another user", async (t) => {
  const state = mockDurableComposioFetch(t, { sessionOwner: OTHER_USER_ID });
  const result = await runExecutionScheduler({
    SUPABASE_URL: "https://project.supabase.co",
    MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
    COMPOSIO_API_KEY: "composio-project-test"
  });

  assert.equal(result.completed, 0);
  assert.equal(result.failed, 1);
  assert.equal(state.executed, 0);
  assert.equal(state.persisted.status, "failed");
  assert.match(state.persisted.error, /does not belong to this Megan account/);
});

test("device task catalogue includes reviewed file and desktop operations", () => {
  for (const action of ["read_text_file", "write_text_file", "create_folder", "copy_user_file", "move_user_file", "open_url", "open_app"]) {
    assert.equal(SAFE_ACTIONS.has(action), true, action + " should be allow-listed");
  }
});

test("device file mutations always require approval even in autonomous mode", () => {
  for (const action of ["write_text_file", "create_folder", "copy_user_file", "move_user_file"]) {
    const task = validateExecutionInput({
      title: "Modify files", instructions: "Make the requested change", target: "device",
      mode: "autonomous", approval_required: false, action,
      arguments: { relative_path: "Documents/example.txt", content: "hello" }
    });
    assert.equal(task.approval_required, true, action);
    assert.equal(task.status, "awaiting_approval", action);
  }
});


const DEVICE_API_USER_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_API_DEVICE_ID = "33333333-3333-4333-8333-333333333333";
const DEVICE_API_JOB_ID = "44444444-4444-4444-8444-444444444444";
const DEVICE_API_TOKEN = "test-device-token-that-is-long-enough-to-be-valid";

class DeviceApiTestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function callDeviceApi(t, { route, method = "GET", jobStatus = "running", body = undefined }) {
  const originalFetch = globalThis.fetch;
  const patches = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/megan_execution_devices")) {
      return new Response(JSON.stringify([{
        id: DEVICE_API_DEVICE_ID, user_id: DEVICE_API_USER_ID, status: "active"
      }]), { status: 200 });
    }
    if (url.pathname.endsWith("/megan_execution_jobs") && init.method === "PATCH") {
      patches.push(JSON.parse(init.body));
      if (jobStatus === "running") {
        return new Response(JSON.stringify([{ id: DEVICE_API_JOB_ID, status: "completed" }]), { status: 200 });
      }
      return new Response("[]", { status: 200 });
    }
    if (url.pathname.endsWith("/megan_execution_jobs") && (init.method || "GET") === "GET") {
      return new Response(JSON.stringify(jobStatus ? [{ status: jobStatus }] : []), { status: 200 });
    }
    throw new Error("Unexpected device API request: " + url.pathname + url.search);
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const url = new URL("https://megan.test" + route);
  const request = new Request(url, {
    method,
    headers: { authorization: "Bearer " + DEVICE_API_TOKEN, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const { handleExecutionApi } = await import("../execution.js");
  const response = await handleExecutionApi(request, url, {
    SUPABASE_URL: "https://project.supabase.co",
    MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-test"
  }, null, {
    ApiError: DeviceApiTestError,
    dbRequest: async () => [],
    encryptSecret: async value => value
  });
  return { response, patches };
}

test("a paired Windows device can read only the status of its own claimed task", async t => {
  const { response } = await callDeviceApi(t, {
    route: "/api/agent/jobs/" + DEVICE_API_JOB_ID + "/status",
    jobStatus: "cancelled"
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: DEVICE_API_JOB_ID, status: "cancelled" });
});

test("a Windows device cannot read task status for a missing or other-device task", async t => {
  await assert.rejects(
    () => callDeviceApi(t, {
      route: "/api/agent/jobs/" + DEVICE_API_JOB_ID + "/status",
      jobStatus: null
    }),
    error => error instanceof DeviceApiTestError && error.status === 404
  );
});

test("a late device result cannot overwrite a task already cancelled by the user", async t => {
  const { response, patches } = await callDeviceApi(t, {
    route: "/api/agent/jobs/" + DEVICE_API_JOB_ID + "/result",
    method: "POST",
    jobStatus: "cancelled",
    body: { status: "completed", result: "This must not overwrite cancellation." }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, id: DEVICE_API_JOB_ID, status: "cancelled", ignored: true });
  assert.equal(patches.length, 1);
  assert.equal(patches[0].status, "completed");
});
