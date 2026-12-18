import test from "node:test";
import assert from "node:assert/strict";
import { validateExecutionInput, canTransitionExecution, SAFE_ACTIONS, runExecutionScheduler } from "../execution.js";

test("device task defaults to automatic routing with routine actions running without friction", () => {
  const task = validateExecutionInput({ title: "Research", instructions: "Compare options.", target: "device", action: "get_system_info" });
  assert.equal(task.target, "device");
  assert.equal(task.mode, "autonomous");
  assert.equal(task.status, "queued");
  assert.equal(task.approval_required, false);
});

test("supervised mode remains available for users who want to approve every action", () => {
  const task = validateExecutionInput({
    title: "Research", instructions: "Compare options.", target: "device",
    action: "get_system_info", mode: "supervised"
  });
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
  }), /capability catalogue/);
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
  assert.throws(() => validateExecutionInput({ title: "Bad", instructions: "Run", target: "cloud", action: "shell" }), /capability catalogue/);
  const task = validateExecutionInput({ title: "Tool call", instructions: "Run tool", target: "cloud", mode: "autonomous", approval_required: false, action: "mcp_tool", arguments: { server_id: "00000000-0000-4000-8000-000000000001", tool_name: "search" } });
  assert.equal(task.status, "queued");
});

test("a desktop task without an explicit action is accepted for automatic planning", () => {
  const task = validateExecutionInput({ title: "Open Chrome", instructions: "Open Chrome and search for flights", target: "device" });
  assert.equal(task.target, "device");
  assert.equal(task.action, null);
  assert.equal(task.mode, "autonomous");
});

test("an unknown cloud action is rejected rather than silently executed", () => {
  assert.throws(() => validateExecutionInput({
    title: "Bad", instructions: "Run", target: "cloud", action: "shell"
  }), /capability catalogue/);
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

function mockDurableComposioFetch(t, { sessionOwner = DURABLE_USER_ID, updateAccepted = true, claimOwnerOverride = null, failClaim = false } = {}) {
  const state = { calls: [], executePayload: null, persisted: null, executed: 0, claimPayload: null };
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
      if (url.pathname.endsWith("/rpc/megan_claim_cloud_executions_with_lease")) {
        if (failClaim) return new Response(JSON.stringify({ message: "lease RPC unavailable" }), { status: 503 });
        state.claimPayload = JSON.parse(init.body);
        return new Response(JSON.stringify([{
          id: DURABLE_JOB_ID,
          user_id: DURABLE_USER_ID,
          lease_owner: claimOwnerOverride || state.claimPayload.p_lease_owner,
          action: "composio_tool",
          arguments: { tool_slug: "GMAIL_GET_PROFILE", tool_arguments: {} }
        }]), { status: 200 });
      }
      if (url.pathname === "/rest/v1/megan_composio_sessions") {
        assert.equal(url.searchParams.get("user_id"), "eq." + DURABLE_USER_ID);
        return new Response(JSON.stringify([{ session_id: DURABLE_SESSION_ID }]), { status: 200 });
      }
      if (url.pathname === "/rest/v1/megan_execution_jobs" && init.method === "PATCH") {
        if (updateAccepted) {
          state.persisted = JSON.parse(init.body);
          return new Response(JSON.stringify([{ id: DURABLE_JOB_ID }]), { status: 200 });
        }
        return new Response("[]", { status: 200 });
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
  assert.equal(state.persisted.lease_owner, null);
  assert.equal(state.persisted.lease_expires_at, null);
  const saved = JSON.parse(state.persisted.result);
  assert.equal(saved.profile.email, "user@example.com");
  assert.equal(saved.access_token, "[redacted]");
  assert.equal(JSON.stringify(state.persisted).includes("never-persist-this"), false);
});

test("cloud execution claims a unique lease and fences completion writes by that lease owner", async (t) => {
  const state = mockDurableComposioFetch(t);
  const result = await runExecutionScheduler({
    SUPABASE_URL: "https://project.supabase.co",
    MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
    COMPOSIO_API_KEY: "composio-project-test"
  });

  assert.equal(result.completed, 1);
  assert.equal(typeof state.claimPayload?.p_lease_owner, "string");
  assert.match(state.claimPayload.p_lease_owner, /^[0-9a-f-]{36}$/i);
  assert.equal(state.claimPayload.p_limit, 5);
  const completion = state.calls.find((call) =>
    call.url.pathname === "/rest/v1/megan_execution_jobs" &&
    call.init.method === "PATCH" &&
    JSON.parse(call.init.body).status === "completed"
  );
  assert.ok(completion, "the claimed cloud job should be completed");
  assert.equal(completion.url.searchParams.get("lease_owner"), "eq." + state.claimPayload.p_lease_owner);
  assert.equal(completion.url.searchParams.get("status"), "eq.running");
  assert.equal(completion.url.searchParams.get("select"), "id");
});

test("a cloud worker cannot persist a result after its lease has been reassigned", async (t) => {
  const state = mockDurableComposioFetch(t, { updateAccepted: false });
  const result = await runExecutionScheduler({
    SUPABASE_URL: "https://project.supabase.co",
    MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
    COMPOSIO_API_KEY: "composio-project-test"
  });

  assert.equal(state.executed, 1);
  assert.equal(result.completed, 0);
  assert.equal(result.failed, 0);
  assert.equal(result.lease_lost, 1);
  assert.equal(state.persisted, null);
});

test("cloud scheduler surfaces lease-claim failures instead of silently skipping queued work", async (t) => {
  const state = mockDurableComposioFetch(t, { failClaim: true });
  await assert.rejects(
    runExecutionScheduler({
      SUPABASE_URL: "https://project.supabase.co",
      MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
      COMPOSIO_API_KEY: "composio-project-test"
    }),
    /Execution storage rejected the operation \(503\)/
  );
  assert.equal(state.executed, 0);
  assert.equal(state.persisted, null);
});

test("cloud scheduler refuses a claimed job returned with a different lease owner", async (t) => {
  const state = mockDurableComposioFetch(t, { claimOwnerOverride: "00000000-0000-4000-8000-000000000000" });
  const result = await runExecutionScheduler({
    SUPABASE_URL: "https://project.supabase.co",
    MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
    COMPOSIO_API_KEY: "composio-project-test"
  });

  assert.equal(state.executed, 0);
  assert.equal(result.completed, 0);
  assert.equal(result.failed, 0);
  assert.equal(result.lease_lost, 1);
  assert.equal(state.persisted, null);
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
  assert.equal(state.persisted.lease_owner, null);
  assert.equal(state.persisted.lease_expires_at, null);
  assert.match(state.persisted.error, /does not belong to this Megan account/);
});

test("device task catalogue covers the full autonomous desktop surface", () => {
  for (const action of [
    "read_text_file", "write_text_file", "create_folder", "copy_user_file", "move_user_file",
    "open_url", "launch_app", "media_control", "screenshot", "clipboard_write", "browser_search",
    "keyboard_input", "list_windows", "organize_folder", "search_files", "get_device_health"
  ]) {
    assert.equal(SAFE_ACTIONS.has(action), true, action + " should be in the catalogue");
  }
});

test("routine creation runs automatically while destructive or overwriting file work needs approval", () => {
  const routine = validateExecutionInput({
    title: "Create note", instructions: "Create a note", target: "device",
    mode: "autonomous", approval_required: false, action: "write_text_file",
    arguments: { relative_path: "Documents/example.txt", content: "hello" }
  });
  assert.equal(routine.approval_required, false);
  assert.equal(routine.status, "queued");

  for (const action of ["delete_file", "move_user_file", "copy_user_file"]) {
    const task = validateExecutionInput({
      title: "Modify files", instructions: "Make the requested change", target: "device",
      mode: "autonomous", approval_required: false, action,
      arguments: { relative_path: "Documents/example.txt", content: "hello",
        source_relative_path: "Documents/example.txt", destination_relative_path: "Downloads/example.txt" }
    });
    assert.equal(task.approval_required, true, action);
    assert.equal(task.status, "awaiting_approval", action);
  }

  const overwrite = validateExecutionInput({
    title: "Overwrite", instructions: "Replace the file", target: "device",
    mode: "autonomous", approval_required: false, action: "write_text_file",
    arguments: { relative_path: "Documents/example.txt", content: "hello", overwrite: true }
  });
  assert.equal(overwrite.approval_required, true);
});
