/**
 * End-to-end desktop task simulation.
 *
 * This is the closest thing to a real enrolled-PC test that can run without Windows:
 * the real Worker, the real plan, the real Supabase-shaped persistence and a simulated
 * device agent that speaks the exact HTTP contract MeganDeviceAgent.ps1 uses. It proves
 * dispatch, per-step progress, approval gating, result persistence, verification and
 * reconnection — but it cannot prove Windows itself performed the action.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { encryptSecret } from "../worker.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_ID = "33333333-3333-4333-8333-333333333333";
const DEVICE_TOKEN = "device-token-" + "y".repeat(32);
const KEY = "b".repeat(64);
const ENV = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: KEY,
  MEGAN_SUPABASE_SERVICE_ROLE_KEY: "service-role-test"
};

const call = (path, { method = "GET", body, token = "session-token" } = {}) => new Request("https://megan.test" + path, {
  method,
  headers: { authorization: "Bearer " + token, "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body)
});

/** A Supabase stand-in that behaves like the RPCs in the desktop migration. */
async function harness(t, { deviceOnline = true } = {}) {
  const encrypted = await encryptSecret("provider-key", ENV);
  const db = {
    jobs: new Map(),
    steps: [],
    approvals: [],
    conversations: [],
    messages: [],
    artifacts: [],
    storageObjects: new Map(),
    heartbeats: [],
    claims: 0
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = (init.method || "GET").toUpperCase();
    const body = typeof init.body === "string" ? JSON.parse(init.body) : (init.body ?? null);
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({ id: USER_ID, email: "u@example.com" }), { status: 200 });
    if (url.hostname === "api.openai.com") {
      const payload = JSON.parse(init.body);
      // The planner-model call is never needed: derivation handles these intents.
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }), { status: 200 });
    }
    if (url.hostname !== "project.supabase.co") throw new Error("Unexpected host " + url.hostname);

    if (url.pathname.startsWith("/storage/v1/object/megan-execution-artifacts/")) {
      const objectPath = decodeURIComponent(url.pathname.slice("/storage/v1/object/megan-execution-artifacts/".length));
      if (method === "POST") {
        db.storageObjects.set(objectPath, new Uint8Array(init.body));
        return new Response(JSON.stringify({ Key: "megan-execution-artifacts/" + objectPath }), { status: 200 });
      }
      if (method === "DELETE") {
        db.storageObjects.delete(objectPath);
        return new Response(JSON.stringify({ message: "Object removed" }), { status: 200 });
      }
      if (method === "GET") {
        const bytes = db.storageObjects.get(objectPath);
        return bytes
          ? new Response(bytes, { status: 200, headers: { "content-type": "image/jpeg" } })
          : new Response("not found", { status: 404 });
      }
    }

    const path = url.pathname.replace("/rest/v1/", "");

    if (path === "megan_model_credentials") {
      return new Response(JSON.stringify([{
        provider: "openai", display_name: "OpenAI", base_url: "https://api.openai.com/v1",
        protocol: "openai", encrypted_secret: encrypted, enabled: true,
        model_profiles: { fast: "gpt-4o-mini", reasoning: "o3", coding: "gpt-5-codex", vision: "gpt-4o" }
      }]), { status: 200 });
    }
    for (const table of ["megan_memories", "megan_skills", "megan_platform_skills", "megan_messages", "megan_model_preferences", "megan_mcp_servers"]) {
      if (path.startsWith(table)) {
        if (method === "POST") return new Response(JSON.stringify([{ id: crypto.randomUUID(), ...body }]), { status: 201 });
        if (method === "PATCH") return new Response(null, { status: 204 });
        return new Response("[]", { status: 200 });
      }
    }

    if (path === "megan_execution_devices") {
      if (url.searchParams.get("token_hash")) {
        return new Response(JSON.stringify([{
          id: DEVICE_ID, user_id: USER_ID, status: "active", name: "Studio PC",
          permission_scopes: ["system.info", "desktop.launch", "desktop.media", "desktop.input", "desktop.capture", "files.read"]
        }]), { status: 200 });
      }
      const lastSeen = deviceOnline ? new Date().toISOString() : new Date(Date.now() - 20 * 60 * 1000).toISOString();
      return new Response(JSON.stringify([{
        id: DEVICE_ID, name: "Studio PC", platform: "windows", status: "active",
        last_seen_at: lastSeen,
        permission_scopes: ["system.info", "desktop.launch", "desktop.media", "desktop.input", "desktop.capture", "files.read"],
        agent_version: "2.1.0"
      }]), { status: 200 });
    }

    if (path === "rpc/megan_device_heartbeat") { db.heartbeats.push(body); return new Response(JSON.stringify({ ok: true }), { status: 200 }); }
    if (path === "rpc/megan_claim_device_executions") {
      // Atomic claim: queued device jobs become running and are leased to this device.
      const claimed = [...db.jobs.values()].filter((job) => job.target === "device" && job.status === "queued" && (!job.device_id || job.device_id === DEVICE_ID));
      for (const job of claimed) { job.status = "running"; job.device_id = DEVICE_ID; job.current_step = 0; db.claims += 1; }
      return new Response(JSON.stringify(claimed), { status: 200 });
    }
    if (path === "rpc/megan_report_execution_step") {
      const job = db.jobs.get(body.p_job_id);
      if (!job || job.device_id !== body.p_device_id || !["running", "paused"].includes(job.status)) {
        return new Response(JSON.stringify({ message: "Running task not found for this device" }), { status: 400 });
      }
      const existing = db.steps.find((step) => step.job_id === body.p_job_id && step.step_index === body.p_step_index);
      if (existing) Object.assign(existing, { status: body.p_status, result: body.p_result, error: body.p_error, evidence: body.p_evidence });
      else db.steps.push({
        job_id: body.p_job_id, step_index: body.p_step_index, action: body.p_action,
        status: body.p_status, result: body.p_result, error: body.p_error, evidence: body.p_evidence
      });
      job.current_step = body.p_step_index;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (path === "rpc/megan_recover_stale_executions" || path === "rpc/megan_promote_scheduled_executions") {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (path === "rpc/megan_claim_cloud_executions") return new Response("[]", { status: 200 });

    if (path === "megan_execution_jobs") {
      if (method === "POST") {
        const job = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body };
        db.jobs.set(job.id, job);
        return new Response(JSON.stringify([job]), { status: 201 });
      }
      if (method === "PATCH") {
        const id = (url.searchParams.get("id") || "").replace("eq.", "");
        const statusFilter = url.searchParams.get("status");
        const job = db.jobs.get(id);
        if (job && (!statusFilter || statusFilter.slice(4, -1).split(",").includes(job.status))) Object.assign(job, body);
        return new Response(JSON.stringify(job ? [job] : []), { status: 200 });
      }
      const idFilter = (url.searchParams.get("id") || "").replace("eq.", "");
      const deviceFilter = (url.searchParams.get("device_id") || "").replace("eq.", "");
      let rows = [...db.jobs.values()];
      if (idFilter) rows = rows.filter((job) => job.id === idFilter);
      if (deviceFilter) rows = rows.filter((job) => job.device_id === deviceFilter);
      const statusFilter = url.searchParams.get("status");
      if (statusFilter && statusFilter.startsWith("in.")) {
        const allowed = statusFilter.slice(4, -1).split(",");
        rows = rows.filter((job) => allowed.includes(job.status));
      }
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (path === "megan_execution_artifacts") {
      if (method === "POST") {
        const existing = db.artifacts.find((item) => item.job_id === body.job_id && item.artifact_type === body.artifact_type);
        const row = existing ? Object.assign(existing, body) : { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body };
        if (!existing) db.artifacts.push(row);
        return new Response(JSON.stringify([row]), { status: 201 });
      }
      const jobFilter = (url.searchParams.get("job_id") || "").replace("eq.", "");
      const idFilter = (url.searchParams.get("id") || "").replace("eq.", "");
      const ownerFilter = (url.searchParams.get("user_id") || "").replace("eq.", "");
      return new Response(JSON.stringify(db.artifacts.filter((item) =>
        (!jobFilter || item.job_id === jobFilter) &&
        (!idFilter || item.id === idFilter) &&
        (!ownerFilter || item.user_id === ownerFilter)
      )), { status: 200 });
    }
    if (path === "megan_execution_steps") {
      const idFilter = (url.searchParams.get("job_id") || "").replace("eq.", "");
      return new Response(JSON.stringify(db.steps.filter((step) => step.job_id === idFilter)), { status: 200 });
    }
    if (path === "megan_execution_approvals") {
      if (method === "PATCH") { db.approvals.push(body); return new Response(null, { status: 204 }); }
      const idFilter = (url.searchParams.get("job_id") || "").replace("eq.", "");
      return new Response(JSON.stringify(db.approvals.filter((item) => item.job_id === idFilter)), { status: 200 });
    }
    if (path === "megan_task_conversations") {
      if (method === "POST") {
        const row = { id: crypto.randomUUID(), ...body };
        db.conversations.push(row);
        return new Response(JSON.stringify([row]), { status: 201 });
      }
      if (method === "PATCH") return new Response(null, { status: 204 });
      return new Response(JSON.stringify(db.conversations), { status: 200 });
    }
    if (path === "megan_conversations" && method === "POST") {
      return new Response(JSON.stringify([{ id: crypto.randomUUID() }]), { status: 201 });
    }
    throw new Error("Unexpected Supabase call: " + path);
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return db;
}

/** Speak the exact contract MeganDeviceAgent.ps1 uses against the Worker. */
async function deviceAgent(db, behaviour = {}) {
  const dispatch = await worker.fetch(call("/api/agent/jobs", { token: DEVICE_TOKEN }), ENV);
  const jobs = (await dispatch.json()).data;
  const results = [];
  for (const job of jobs) {
    const plan = job.plan && job.plan.length ? job.plan : [{ action: job.action, arguments: job.arguments }];
    for (const [index, step] of plan.entries()) {
      await worker.fetch(call("/api/agent/jobs/" + job.id + "/progress", {
        method: "POST", token: DEVICE_TOKEN,
        body: { step_index: index, action: step.action, status: "running" }
      }), ENV);
      const outcome = behaviour[step.action] || { status: "completed", output: step.action + " ok", evidence: {} };
      await worker.fetch(call("/api/agent/jobs/" + job.id + "/progress", {
        method: "POST", token: DEVICE_TOKEN,
        body: {
          step_index: index, action: step.action, status: outcome.status,
          result: outcome.output, error: outcome.error, evidence: outcome.evidence || {}
        }
      }), ENV);
      if (outcome.status === "failed") break;
    }
    const final = await worker.fetch(call("/api/agent/jobs/" + job.id + "/result", {
      method: "POST", token: DEVICE_TOKEN,
      body: {
        status: "completed",
        result: "OK " + plan.map((step) => step.action).join(", "),
        step_index: plan.length,
        evidence: mergeEvidence(behaviour, plan),
        artifacts: behaviour.__artifacts || []
      }
    }), ENV);
    results.push({ job, final: await final.json() });
  }
  return results;
}

function mergeEvidence(behaviour, plan) {
  const merged = {};
  for (const step of plan) {
    const evidence = behaviour[step.action]?.evidence;
    if (evidence && typeof evidence === "object") Object.assign(merged, evidence);
  }
  return merged;
}

// === Scenario 1: Spotify playback, verified =================================

test("E2E: 'Play music on Spotify' reaches the device, runs and reports verified playback", async (t) => {
  const db = await harness(t);
  const created = await worker.fetch(call("/api/executions", {
    method: "POST",
    body: { title: "Play music", instructions: "Play music on Spotify.", target: "device", mode: "autonomous" }
  }), ENV);
  const { task } = await created.json();
  assert.equal(created.status, 201);
  assert.equal(task.status, "queued");
  assert.deepEqual(task.plan.map((step) => step.action), ["launch_app", "media_control"]);

  // The device agent polls, claims the job, reports each step and the outcome.
  const [run] = await deviceAgent(db, {
    launch_app: { status: "completed", output: "Launched Spotify.exe and confirmed the process is running (Spotify Premium)",
      evidence: { launch: { process_running: true, process_name: "Spotify.exe", window_title: "Spotify Premium" } } },
    media_control: { status: "completed", output: "Playing now: Blue in Green - Miles Davis",
      evidence: { media_session: { available: true, playing: true, title: "Blue in Green", artist: "Miles Davis" } } }
  });
  assert.equal(run.final.ok, true);

  const job = db.jobs.get(task.id);
  assert.equal(job.status, "completed");
  assert.match(job.result, /Blue in Green/);
  assert.equal(job.progress.receipt.verified, true);
  // Both steps are recorded in order for the conversation timeline.
  assert.deepEqual(db.steps.map((step) => step.step_index), [0, 1]);
  assert.equal(db.steps.every((step) => step.status === "completed"), true);

  // The same task is still readable after a "refresh".
  const reread = await worker.fetch(call("/api/executions/" + task.id), ENV);
  const detail = await reread.json();
  assert.equal(detail.task.status, "completed");
  assert.equal(detail.steps.length, 2);
});

// === Scenario 2: Spotify playback, unverified ==============================

test("E2E: a launch without playback state is never reported as playing", async (t) => {
  const db = await harness(t);
  const created = await worker.fetch(call("/api/executions", {
    method: "POST",
    body: { title: "Play music", instructions: "Play music on Spotify.", target: "device", mode: "autonomous" }
  }), ENV);
  const { task } = await created.json();
  await deviceAgent(db, {
    launch_app: { status: "completed", output: "Launched Spotify.exe", evidence: { launch: { process_running: true, process_name: "Spotify.exe" } } },
    media_control: { status: "completed", output: "Media command applied: play", evidence: { media_session: { available: false, playing: false } } }
  });
  const job = db.jobs.get(task.id);
  assert.equal(job.progress.receipt.verified, false);
  assert.match(job.result, /cannot confirm audio is playing/);
  assert.doesNotMatch(job.result, /Playing now/);
});

// === Scenario 3: other task categories, not just Spotify ===================

test("E2E: an approved screenshot task returns a primary-display image artifact and verifies it", async (t) => {
  const db = await harness(t);
  const created = await worker.fetch(call("/api/executions", {
    method: "POST",
    body: { title: "Screenshot", instructions: "Take a screenshot", target: "device", mode: "autonomous" }
  }), ENV);
  const { task } = await created.json();
  assert.equal(task.status, "awaiting_approval");
  assert.equal(task.approval_required, true);

  const approved = await worker.fetch(call("/api/executions/" + task.id + "/approve", {
    method: "POST", body: {}
  }), ENV);
  const approvedData = await approved.json();
  assert.equal(approvedData.task.status, "queued");
  assert.equal(approvedData.task.approval_required, false);

  const [run] = await deviceAgent(db, {
    screenshot: { status: "completed", output: "Captured the primary display at 1280x720.",
      evidence: { width: 1280, height: 720, bytes: 7 } },
    __artifacts: [{ type: "image", mime: "image/jpeg", data_url: "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0x10, 0x20, 0x30, 0xff, 0xd9]).toString("base64") }]
  });
  assert.equal(run.final.status, "completed");
  assert.equal(db.jobs.get(task.id).progress.receipt.verified, true);
  assert.equal(db.artifacts.length, 1);
  assert.equal(db.artifacts[0].user_id, USER_ID);
  assert.equal([...db.storageObjects.keys()].some((path) => path.startsWith(USER_ID + "/" + task.id + "/")), true);

  const detail = await worker.fetch(call("/api/executions/" + task.id), ENV);
  const detailData = await detail.json();
  assert.equal(detailData.artifacts.length, 1);
  const image = await worker.fetch(call("/api/executions/" + task.id + "/artifacts/" + db.artifacts[0].id), ENV);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.equal(image.headers.get("cache-control"), "private, no-store");
});
test("E2E: a document task is verified by the saved bytes", async (t) => {
  const db = await harness(t);
  const created = await worker.fetch(call("/api/executions", {
    method: "POST",
    body: { title: "Notes", instructions: "Create a document called Weekly Notes on my desktop with the text: Ship the desktop agent.",
      target: "device", mode: "autonomous" }
  }), ENV);
  const { task } = await created.json();
  assert.equal(task.plan[0].action, "write_text_file");
  await deviceAgent(db, {
    write_text_file: { status: "completed", output: "Saved Desktop/Weekly Notes.md (24 characters)",
      evidence: { path: "Desktop/Weekly Notes.md", characters: 24 } }
  });
  assert.equal(db.jobs.get(task.id).progress.receipt.verified, true);
});

test("E2E: a system information task completes without an approval gate", async (t) => {
  const db = await harness(t);
  const created = await worker.fetch(call("/api/executions", {
    method: "POST",
    body: { title: "Specs", instructions: "What are my PC specs?", target: "device", mode: "autonomous" }
  }), ENV);
  const { task } = await created.json();
  assert.equal(task.approval_required, false);
  await deviceAgent(db, {
    get_device_health: { status: "completed", output: "Agent 2.1.0", evidence: {} },
    get_system_info: { status: "completed", output: "STUDIO · Windows 11 Pro", evidence: { os: "Windows 11 Pro" } }
  });
  assert.equal(db.jobs.get(task.id).status, "completed");
});

// === Scenario 4: approval gate blocks execution until decided ==============

test("E2E: a sensitive plan is not dispatched until it is approved", async (t) => {
  const db = await harness(t);
  const created = await worker.fetch(call("/api/executions", {
    method: "POST",
    body: { title: "Organize", instructions: "Organize my downloads folder", target: "device", mode: "autonomous" }
  }), ENV);
  const { task } = await created.json();
  assert.equal(task.status, "awaiting_approval");

  // A polling device gets nothing while approval is outstanding.
  const before = await deviceAgent(db, {});
  assert.equal(before.length, 0);
  assert.equal(db.claims, 0);

  const approved = await worker.fetch(call("/api/executions/" + task.id + "/approve", { method: "POST", body: {} }), ENV);
  assert.equal((await approved.json()).task.status, "queued");

  const after = await deviceAgent(db, {
    organize_folder: { status: "completed", output: "Moved 12 files into 5 folders", evidence: { moved: 12 } }
  });
  assert.equal(after.length, 1);
  assert.equal(db.jobs.get(task.id).status, "completed");
  assert.equal(db.jobs.get(task.id).approval_required, false);
});

// === Scenario 5: device offline, then reconnects ===========================

test("E2E: a task queued while the PC is offline runs when it reconnects", async (t) => {
  const db = await harness(t, { deviceOnline: false });
  const created = await worker.fetch(call("/api/executions", {
    method: "POST",
    body: { title: "Play music", instructions: "Play music on Spotify.", target: "device", mode: "autonomous" }
  }), ENV);
  const { task } = await created.json();
  // The job is queued, not lost, even though the device is stale.
  assert.equal(task.status, "queued");
  assert.equal(db.jobs.get(task.id).status, "queued");

  // Reconnect: the agent heartbeats and polls.
  await worker.fetch(call("/api/agent/heartbeat", { method: "POST", token: DEVICE_TOKEN, body: { agent_version: "2.1.0" } }), ENV);
  const runs = await deviceAgent(db, {
    launch_app: { status: "completed", output: "Launched", evidence: { launch: { process_running: true, process_name: "Spotify.exe" } } },
    media_control: { status: "completed", output: "Playing now", evidence: { media_session: { available: true, playing: true, title: "So What" } } }
  });
  assert.equal(runs.length, 1);
  assert.equal(db.jobs.get(task.id).status, "completed");
});

// === Scenario 6: step failure and recovery =================================

test("E2E: a failing step is reported, then retry resumes the task", async (t) => {
  const db = await harness(t);
  const created = await worker.fetch(call("/api/executions", {
    method: "POST",
    body: { title: "Play music", instructions: "Play music on Spotify.", target: "device", mode: "autonomous" }
  }), ENV);
  const { task } = await created.json();

  // The agent fails the launch (app missing) and reports the failure.
  const dispatch = await worker.fetch(call("/api/agent/jobs", { token: DEVICE_TOKEN }), ENV);
  const [job] = (await dispatch.json()).data;
  const failed = await worker.fetch(call("/api/agent/jobs/" + job.id + "/result", {
    method: "POST", token: DEVICE_TOKEN,
    body: { status: "failed", error: "Application was not found in the Windows Start-app catalogue." }
  }), ENV);
  assert.equal(failed.status, 200);
  assert.equal(db.jobs.get(task.id).status, "failed");
  assert.match(db.jobs.get(task.id).error, /not found in the Windows Start-app catalogue/);

  // The user retries; the job returns to the queue for the same device.
  const retried = await worker.fetch(call("/api/executions/" + task.id + "/retry", { method: "POST", body: {} }), ENV);
  assert.equal((await retried.json()).task.status, "queued");
  const runs = await deviceAgent(db, {
    launch_app: { status: "completed", output: "Launched", evidence: { launch: { process_running: true, process_name: "Spotify.exe" } } },
    media_control: { status: "completed", output: "Playing now", evidence: { media_session: { available: true, playing: true, title: "So What" } } }
  });
  assert.equal(runs.length, 1);
  assert.equal(db.jobs.get(task.id).status, "completed");
});

// === Scenario 7: the Windows agent contract ================================

test("E2E: the shipped Windows agent speaks the contract this simulation used", () => {
  const script = readFileSync(new URL("../device-agent/MeganDeviceAgent.ps1", import.meta.url), "utf8");
  // Same endpoints, same payload keys as the simulation above.
  assert.match(script, /Invoke-MeganApi "\/api\/agent\/heartbeat" "POST"/);
  assert.match(script, /Invoke-MeganApi "\/api\/agent\/jobs"/);
  assert.match(script, /\/progress"\) "POST"/);
  assert.match(script, /\/result"\) "POST" \$payload/);
  assert.match(script, /step_index = \$index; action = \$action; status = "completed"/);
  assert.match(script, /permission_scopes = \$caps\.permission_scopes/);
});
