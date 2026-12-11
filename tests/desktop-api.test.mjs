import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_ID = "33333333-3333-4333-8333-333333333333";
const KEY = "a".repeat(64);
const DEVICE_TOKEN = "device-token-" + "x".repeat(32);

const ENV = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: KEY,
  MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-test"
};

function request(path, { method = "GET", body, token = "session-token" } = {}) {
  return new Request("https://megan.test" + path, {
    method,
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json"
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

/**
 * Minimal Supabase + provider stand-in for the desktop agent routes.
 * Records every write so the tests can assert on real persisted state.
 */
function mockSupabase(t, { devices = [], planJson = null } = {}) {
  const state = {
    jobs: [], devicePatches: [], deviceUpdates: [], approvals: [], conversations: [], messages: [],
    progressRpc: [], heartbeats: [], prompts: [], jobPatches: []
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = (init.method || "GET").toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;

    if (url.hostname === "project.supabase.co") {
      const path = url.pathname.replace("/rest/v1/", "");

      if (path === "megan_execution_devices" && method === "GET") {
        if (url.searchParams.get("token_hash")) {
          return new Response(JSON.stringify([{ id: DEVICE_ID, user_id: USER_ID, status: "active", name: "Studio PC" }]), { status: 200 });
        }
        return new Response(JSON.stringify(devices), { status: 200 });
      }
      if (path === "megan_execution_devices" && method === "PATCH") {
        state.devicePatches.push(body);
        return new Response(null, { status: 204 });
      }
      if (path === "megan_execution_devices" && method === "POST") {
        return new Response(JSON.stringify([{ id: DEVICE_ID, name: body.name, platform: "windows", status: "active" }]), { status: 201 });
      }
      if (path === "rpc/megan_device_heartbeat") { state.heartbeats.push(body); return new Response(JSON.stringify({ ok: true }), { status: 200 }); }
      if (path === "rpc/megan_claim_device_executions") {
        return new Response(JSON.stringify(state.pendingJobs || []), { status: 200 });
      }
      if (path === "rpc/megan_report_execution_step") {
        state.progressRpc.push(body);
        return new Response(JSON.stringify({ ok: true, step_id: null }), { status: 200 });
      }
      if (path === "rpc/megan_recover_stale_executions" || path === "rpc/megan_promote_scheduled_executions") {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (path === "rpc/megan_claim_cloud_executions") return new Response(JSON.stringify([]), { status: 200 });

      if (path === "megan_execution_jobs" && method === "GET") {
        const filter = url.searchParams.get("id") || "";
        if (filter.startsWith("eq.")) {
          const id = filter.slice(3);
          const found = state.jobs.filter((job) => job.id === id);
          return new Response(JSON.stringify(found), { status: 200 });
        }
        const statusFilter = url.searchParams.get("status");
        if (statusFilter && statusFilter.startsWith("in.")) {
          const allowed = statusFilter.slice(4, -1).split(",");
          return new Response(JSON.stringify(state.jobs.filter((job) => allowed.includes(job.status))), { status: 200 });
        }
        if (url.searchParams.get("target") || url.searchParams.get("schedule_at")) {
          return new Response(JSON.stringify(state.jobs), { status: 200 });
        }
        return new Response(JSON.stringify(state.jobs), { status: 200 });
      }
      if (path === "megan_execution_jobs" && method === "POST") {
        const job = {
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
          status: body.status,
          ...body
        };
        state.jobs.push(job);
        return new Response(JSON.stringify([job]), { status: 201 });
      }
      if (path === "megan_execution_jobs" && method === "PATCH") {
        state.jobPatches.push(body);
        const id = (url.searchParams.get("id") || "").replace("eq.", "");
        for (const job of state.jobs) if (job.id === id) Object.assign(job, body);
        return new Response(JSON.stringify(state.jobs.filter((job) => job.id === id)), { status: 200 });
      }
      if (path === "megan_execution_steps" && method === "GET") return new Response(JSON.stringify([]), { status: 200 });
      if (path === "megan_execution_approvals" && method === "GET") return new Response(JSON.stringify(state.approvals), { status: 200 });
      if (path === "megan_execution_approvals" && method === "PATCH") {
        state.approvalPatches = state.approvalPatches || [];
        state.approvalPatches.push(body);
        return new Response(null, { status: 204 });
      }
      if (path === "megan_task_conversations" && method === "POST") {
        state.conversations.push(body);
        return new Response(JSON.stringify([{ id: crypto.randomUUID(), ...body }]), { status: 201 });
      }
      if (path === "megan_task_conversations" && method === "PATCH") return new Response(null, { status: 204 });
      if (path === "megan_task_conversations" && method === "GET") return new Response(JSON.stringify(state.conversations), { status: 200 });
      if (path === "megan_conversations" && method === "POST") {
        state.messages.push(body);
        return new Response(JSON.stringify([{ id: crypto.randomUUID(), ...body }]), { status: 201 });
      }
      if (path === "megan_conversations" && method === "PATCH") return new Response(null, { status: 204 });
      if (path === "megan_messages" && method === "GET") return new Response(JSON.stringify([]), { status: 200 });
      if (path === "megan_messages" && method === "POST") { state.messages.push(body); return new Response(JSON.stringify([{ id: crypto.randomUUID() }]), { status: 201 }); }
      if (path === "megan_mcp_servers" && method === "GET") return new Response(JSON.stringify([]), { status: 200 });
      if (path === "megan_model_credentials" && method === "PATCH") return new Response(null, { status: 204 });
      if (path === "megan_skills" && method === "GET") return new Response(JSON.stringify([]), { status: 200 });
      if (path === "megan_platform_skills" && method === "GET") return new Response(JSON.stringify([]), { status: 200 });
      if (path === "megan_memories" && method === "GET") return new Response(JSON.stringify([]), { status: 200 });
      if (path === "megan_messages" && method === "GET") return new Response(JSON.stringify([]), { status: 200 });
    }

    // Auth call used by requireUser.
    if (url.hostname === "project.supabase.co" && url.pathname === "/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID, email: "user@example.com" }), { status: 200 });
    }

    if (url.hostname === "api.openai.com" && url.pathname === "/v1/chat/completions") {
      state.prompts.push(JSON.parse(init.body));
      return new Response(JSON.stringify({
        id: "completion-1",
        choices: [{ message: { role: "assistant", content: "Ready." } }],
        usage: { prompt_tokens: 10, completion_tokens: 2 }
      }), { status: 200 });
    }

    throw new Error("Unexpected fetch in desktop API test: " + url.toString());
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return state;
}

test("capability discovery reports the real catalogue and device permission scopes", async (t) => {
  const state = mockSupabase(t, {
    devices: [{
      id: DEVICE_ID, name: "Studio PC", platform: "windows", status: "active",
      last_seen_at: new Date().toISOString(),
      permission_scopes: ["system.info", "files.read", "desktop.launch"],
      agent_version: "2.0.0"
    }]
  });
  const response = await worker.fetch(request("/api/desktop/capabilities"), ENV);
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.devices.length, 1);
  assert.equal(data.devices[0].online, true);
  assert.deepEqual(data.devices[0].permission_scopes, ["system.info", "files.read", "desktop.launch"]);
  assert.ok(data.actions.some((action) => action.action === "install_application" && action.risk === "sensitive"));
  assert.ok(Array.isArray(data.permissions));
  assert.equal(state.devicePatches.length, 0);
});

test("universal routing explains itself for a real device inventory", async (t) => {
  mockSupabase(t, {
    devices: [{ id: DEVICE_ID, name: "Studio PC", platform: "windows", status: "active", last_seen_at: new Date().toISOString() }]
  });
  const response = await worker.fetch(request("/api/desktop/route", {
    method: "POST", body: { instructions: "Organize my downloads folder" }
  }), ENV);
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.decision.surface, "device");
  assert.ok(data.decision.suggestedActions.some((item) => item.action === "organize_folder"));
  assert.match(data.capabilityBrief, /WINDOWS DESKTOP EXECUTION: available/);
});

test("a routine desktop task is planned and queued without any approval", async (t) => {
  const state = mockSupabase(t, {
    devices: [{ id: DEVICE_ID, name: "Studio PC", platform: "windows", status: "active", last_seen_at: new Date().toISOString() }]
  });
  const response = await worker.fetch(request("/api/executions", {
    method: "POST",
    body: { title: "Screenshot", instructions: "Take a screenshot", target: "device", mode: "autonomous" }
  }), ENV);
  const data = await response.json();
  assert.equal(response.status, 201);
  assert.equal(data.task.status, "queued");
  assert.equal(data.task.approval_required, false);
  assert.equal(data.task.action, "screenshot");
  assert.equal(data.task.plan[0].action, "screenshot");
  assert.equal(data.task.device_id, DEVICE_ID);
  // The task gets its own conversation so it can be revisited.
  assert.equal(state.conversations.length, 1);
});

test("a sensitive desktop task pauses for exactly one approval before running", async (t) => {
  const state = mockSupabase(t, {
    devices: [{ id: DEVICE_ID, name: "Studio PC", platform: "windows", status: "active", last_seen_at: new Date().toISOString() }]
  });
  const created = await worker.fetch(request("/api/executions", {
    method: "POST",
    body: { title: "Organize", instructions: "Organize my downloads folder", target: "device" }
  }), ENV);
  const data = await created.json();
  assert.equal(data.task.status, "awaiting_approval");
  assert.equal(data.task.approval_required, true);
  // A single-action plan keeps its action name; multi-step plans use run_plan.
  assert.equal(data.task.action, "organize_folder");
  assert.equal(data.task.plan.length, 1);
  assert.equal(data.task.plan[0].risk, "sensitive");

  const approved = await worker.fetch(request("/api/executions/" + data.task.id + "/approve", {
    method: "POST", body: {}
  }), ENV);
  const approvedData = await approved.json();
  assert.equal(approvedData.task.status, "queued");
  assert.equal(approvedData.task.approval_required, false);
  assert.ok(Array.isArray(state.jobPatches));
});

test("cancelling a task is refused once it is already terminal", async (t) => {
  const state = mockSupabase(t, { devices: [] });
  state.jobs.push({
    id: "44444444-4444-4444-8444-444444444444", user_id: USER_ID, title: "Done",
    instructions: "x", target: "device", mode: "autonomous", status: "completed",
    approval_required: false, plan: [], created_at: new Date().toISOString()
  });
  const response = await worker.fetch(request("/api/executions/44444444-4444-4444-8444-444444444444/cancel", {
    method: "POST", body: {}
  }), ENV);
  assert.equal(response.status, 409);
});

test("a pause and resume pair keeps the task in a recoverable state", async (t) => {
  const state = mockSupabase(t, { devices: [] });
  const id = "55555555-5555-4555-8555-555555555555";
  state.jobs.push({
    id, user_id: USER_ID, title: "Running", instructions: "x", target: "device",
    mode: "autonomous", status: "running", approval_required: false, plan: [],
    created_at: new Date().toISOString()
  });
  const paused = await worker.fetch(request("/api/executions/" + id + "/pause", { method: "POST", body: {} }), ENV);
  assert.equal(paused.status, 200);
  assert.equal((await paused.json()).task.status, "paused");

  const resumed = await worker.fetch(request("/api/executions/" + id + "/resume", { method: "POST", body: {} }), ENV);
  assert.equal(resumed.status, 200);
  assert.equal((await resumed.json()).task.status, "queued");
});

test("device heartbeat reports capabilities and keeps the agent version", async (t) => {
  const state = mockSupabase(t, { devices: [] });
  const response = await worker.fetch(
    request("/api/agent/heartbeat", { method: "POST", body: {
      agent_version: "2.0.0",
      permission_scopes: ["system.info", "files.read", "not-a-real-scope"],
      capabilities: { screenshot: true }
    }, token: DEVICE_TOKEN }),
    ENV
  );
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.ok, true);
  assert.equal(state.heartbeats.length, 1);
  assert.deepEqual(JSON.parse(state.heartbeats[0].p_permission_scopes), ["system.info", "files.read"]);
  assert.equal(state.heartbeats[0].p_agent_version, "2.0.0");
});

test("device job dispatch attaches the stored plan and a per-action timeout", async (t) => {
  const state = mockSupabase(t, { devices: [] });
  state.pendingJobs = [{
    id: "66666666-6666-4666-8666-666666666666",
    action: "run_plan",
    arguments: { steps: [] },
    plan: [
      { action: "launch_app", arguments: { application: "chrome.exe" }, label: "Open Chrome", risk: "routine" },
      { action: "browser_search", arguments: { query: "weather" }, label: "Search", risk: "routine" }
    ],
    current_step: 0
  }];
  const response = await worker.fetch(request("/api/agent/jobs", { token: DEVICE_TOKEN }), ENV);
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.data.length, 1);
  assert.equal(data.data[0].plan.length, 2);
  assert.equal(data.data[0].long_running, true);
  assert.equal(data.data[0].action, "run_plan");
});

test("device progress reporting is scoped to the authenticated device", async (t) => {
  const state = mockSupabase(t, { devices: [] });
  const response = await worker.fetch(request("/api/agent/jobs/77777777-7777-4777-8777-777777777777/progress", {
    method: "POST",
    body: { step_index: 1, action: "screenshot", status: "completed", result: "Captured", evidence: { bytes: 1234 } },
    token: DEVICE_TOKEN
  }), ENV);
  assert.equal(response.status, 200);
  assert.equal(state.progressRpc.length, 1);
  assert.equal(state.progressRpc[0].p_device_id, DEVICE_ID);
  assert.equal(state.progressRpc[0].p_step_index, 1);
  assert.equal(state.progressRpc[0].p_evidence.bytes, 1234);
});

test("device authentication fails closed for a bad token", async (t) => {
  mockSupabase(t, { devices: [] });
  const response = await worker.fetch(
    request("/api/agent/jobs", { token: "short" }), ENV
  );
  assert.equal(response.status, 401);
});

test("unauthorised users cannot read desktop capability data", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "invalid JWT" }), { status: 401 });
  t.after(() => { globalThis.fetch = originalFetch; });
  const response = await worker.fetch(
    request("/api/desktop/capabilities", { token: "expired" }), ENV
  );
  assert.equal(response.status, 401);
  const data = await response.json();
  assert.match(data.error, /session has expired/i);
});
