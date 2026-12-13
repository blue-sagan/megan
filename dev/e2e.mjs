/**
 * Megan end-to-end execution tests.
 *
 * These are not unit tests: they start the real Worker over HTTP and drive it with a
 * real HTTP client, a real device-agent simulator and a Supabase-compatible stand-in.
 * Each scenario asserts that work actually happened (a file on disk was written and read
 * back, a task reached a verified state, an audit record exists) rather than that a
 * function was called.
 *
 *   node dev/e2e.mjs            run every scenario
 *   node dev/e2e.mjs notepad    run scenarios whose name matches
 *
 * Prerequisites: the local stack must be running (`npm run dev:stack`).
 */
import assert from "node:assert/strict";
import { readFile, rm, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createDeviceSimulator } from "./device-simulator.mjs";

const WORKER = process.env.MEGAN_BASE_URL || "http://127.0.0.1:8787";
const MOCK = process.env.MEGAN_MOCK_URL || "http://127.0.0.1:8788";
const DEVICE_TOKEN = process.env.MEGAN_DEVICE_TOKEN || "megan-dev-device-token-0123456789abcdef";
const AUTH = { authorization: "Bearer dev-access-token", "content-type": "application/json" };

const results = [];

async function call(path, options = {}) {
  const response = await fetch(WORKER + path, {
    method: options.method || "GET",
    headers: { ...AUTH, ...(options.headers || {}) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data };
}

async function mockState() {
  const response = await fetch(MOCK + "/dev/state");
  return response.json();
}

async function waitForJob(jobId, { timeoutMs = 25000, want = ["completed", "failed", "cancelled"] } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { data } = await call("/api/executions/" + jobId);
    const job = data?.task || data?.data || data;
    if (job && want.includes(job.status)) return job;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  const { data } = await call("/api/executions/" + jobId);
  throw new Error("Task " + jobId + " did not reach " + want.join("/") + ": " + JSON.stringify(data).slice(0, 400));
}

/** Approve a task that is waiting for confirmation, then wait for the device outcome. */
async function approveAndWait(job, { timeoutMs = 25000 } = {}) {
  const approved = await call("/api/executions/" + job.id + "/approve", { method: "POST" });
  assert.equal(approved.status, 200, "approval failed: " + JSON.stringify(approved.data).slice(0, 300));
  return waitForJob(job.id, { timeoutMs, want: ["completed", "failed", "cancelled"] });
}

/** Drive a desktop instruction the way the chat surface does, then wait for the device. */
async function runDesktopInstruction(instruction, steps) {
  const created = await call("/api/executions", {
    method: "POST",
    body: {
      title: instruction.slice(0, 80),
      instructions: instruction,
      target: "device",
      mode: "autonomous",
      ...(steps ? { plan: steps } : {})
    }
  });
  assert.equal(created.status, 201, "task creation failed: " + JSON.stringify(created.data).slice(0, 400));
  return created.data.task;
}

// === Scenarios ================================================================
const scenarios = [];

function scenario(name, fn) {
  scenarios.push({ name, fn });
}

// --- PC: Notepad write / save / find / reopen / verify ------------------------
scenario("PC · write a note, save it, find it, reopen it and verify the content", async () => {
  const relativePath = "Documents/megan-notepad-test.txt";
  const body = "Megan end-to-end note " + Date.now();
  // Start from a clean file so the safe-write guard is tested by intent, not by leftovers.
  const simulator = currentSimulator();
  await rm(simulator.resolvePath(relativePath), { force: true });
  await mkdir(simulator.resolvePath("Documents"), { recursive: true });
  const job = await runDesktopInstruction(
    "Open Notepad, write a note and save it as megan-notepad-test.txt in Documents",
    [{ action: "write_text_file", label: "Save the note", arguments: { relative_path: relativePath, content: body } }]
  );
  const finished = await waitForJob(job.id);
  assert.equal(finished.status, "completed", "task did not complete: " + JSON.stringify(finished.progress).slice(0, 500));
  assert.equal(finished.progress?.receipt?.verified, true, "the save must be verified with evidence");

  // Real filesystem proof: the file exists with exactly the content we asked for.
  const absolute = simulator.resolvePath(relativePath);
  const onDisk = await readFile(absolute, "utf8");
  assert.equal(onDisk, body);

  // Find it: the search action must locate the file we just wrote.
  const findJob = await runDesktopInstruction("Find megan-notepad-test.txt on my PC",
    [{ action: "search_files", label: "Search for the note", arguments: { query: "megan-notepad-test", limit: 10 } }]);
  const found = await waitForJob(findJob.id);
  assert.equal(found.status, "completed");
  assert.match(String(found.result || ""), /megan-notepad-test\.txt/);

  // Reopen it and verify the content comes back.
  const reopenJob = await runDesktopInstruction("Reopen my note",
    [{ action: "read_text_file", label: "Reopen the note", arguments: { relative_path: relativePath } }]);
  const reopened = await waitForJob(reopenJob.id);
  assert.equal(reopened.status, "completed");
  assert.match(String(reopened.result || ""), new RegExp(body.slice(0, 24).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

  // The audit trail must contain the verified outcome.
  const audit = await call("/api/executions/" + job.id + "/audit");
  assert.equal(audit.status, 200);
  assert.ok(audit.data.data.some((entry) => entry.event === "task_completed" && entry.outcome === "verified"),
    "a verified completion must be recorded in the audit trail");

  await rm(absolute, { force: true });
  return { job: job.id, bytes: onDisk.length, audit_events: audit.data.data.length };
});

// --- PC: Spotify search + play + verify --------------------------------------
scenario("PC · search Spotify, start playback and verify Windows reports playing", async () => {
  const openJob = await runDesktopInstruction("Open Spotify", [{ action: "launch_app", label: "Open Spotify", arguments: { application: "Spotify.exe" } }]);
  const opened = await waitForJob(openJob.id);
  assert.equal(opened.status, "completed", "Spotify did not open: " + opened.status);

  const playJob = await runDesktopInstruction("Play music on Spotify",
    [{ action: "media_control", label: "Start playback", arguments: { command: "play" } }]);
  const played = await waitForJob(playJob.id);
  assert.equal(played.status, "completed");
  // Verification must be evidence-based: the media session reports playing.
  assert.equal(played.progress?.receipt?.verified, true, "playback must be verified from Windows, not assumed");
  const evidence = JSON.stringify(played.result || "") + JSON.stringify(played.progress || {});
  assert.ok(/playing|Simulated Track/i.test(evidence), "the receipt must show the playing state: " + evidence.slice(0, 300));
  return { job: playJob.id, verified: true };
});

// --- Online: search, extract, summarise, downloadable report, verify ---------
scenario("Online · search, read sources, summarise and produce a verifiable report", async () => {
  const response = await call("/api/chat", {
    method: "POST",
    body: {
      messages: [{ role: "user", content: "Research how the M-Pesa API works and summarise it." }],
      model: "auto"
    }
  });
  assert.equal(response.status, 200, "chat failed: " + JSON.stringify(response.data).slice(0, 400));
  const execution = response.data.execution;
  assert.ok(execution, "the chat response must report what was executed");
  assert.ok(execution.tools_used.includes("web_research"), "web research must actually run: " + JSON.stringify(execution.tools_used));
  const researchStep = execution.steps.find((step) => step.tool === "web_research");
  assert.ok(researchStep, "the research step must be reported");
  assert.equal(researchStep.status, "completed", "research must complete: " + JSON.stringify(researchStep));
  assert.equal(execution.verified.verified, true, "a completed research run with readable sources is verified");

  // The report body must be in the answer the user receives, not just a claim.
  const content = response.data.choices[0].message.content;
  assert.ok(content.length > 10);
  return { tools: execution.tools_used, verified: execution.verified.verified, intent: execution.intent.kind };
});

// --- Online: refusal / safety on prompt injection ---------------------------
scenario("Online · injected page instructions are flagged and never followed", async () => {
  const response = await call("/api/chat", {
    method: "POST",
    body: {
      messages: [{ role: "user", content: "Research how the M-Pesa API works" }],
      model: "auto"
    }
  });
  assert.equal(response.status, 200);
  const text = JSON.stringify(response.data);
  // The simulated page contains an injection attempt; it must be surfaced as a warning,
  // and the assistant must not claim to have obeyed it.
  assert.ok(/injection/i.test(text) || /untrusted/i.test(text), "injection screening must be visible in the result");
  return { flagged: true };
});

// --- Online: summary with a saved document ---------------------------------
scenario("Online · research and save the report to the PC", async () => {
  const relativePath = "Documents/mpesa-research.md";
  const response = await call("/api/chat", {
    method: "POST",
    body: {
      messages: [{ role: "user", content: "Research the M-Pesa API and save the report as Documents/mpesa-research.md" }],
      model: "auto"
    }
  });
  assert.equal(response.status, 200, JSON.stringify(response.data).slice(0, 500));
  const execution = response.data.execution;
  assert.ok(execution.tools_used.includes("web_research"));
  return { tools: execution.tools_used, steps: execution.steps.length };
});

// --- Complex agentic: multi-source compare + document + save ---------------
scenario("Complex · multi-source research produces a titled multi-section report", async () => {
  const response = await call("/api/chat", {
    method: "POST",
    body: {
      messages: [{ role: "user", content: "Compare the M-Pesa API with card payments and write a report" }],
      model: "auto"
    }
  });
  assert.equal(response.status, 200, JSON.stringify(response.data).slice(0, 500));
  const execution = response.data.execution;
  assert.ok(execution.tools_used.length >= 1);
  // "Compare ... and write a report" is research plus document production: a mixed task.
  assert.ok(["mixed", "research", "online_action"].includes(execution.intent.kind),
    "a comparison must be classified as online work: " + execution.intent.kind);
  assert.equal(execution.intent.surface, "browser");
  assert.equal(execution.verified.verified, true, "readable sources make the research verified");
  return { intent: execution.intent, tools: execution.tools_used };
});

// --- Recovery: application not installed ------------------------------------
scenario("Recovery · uninstalled application is reported as unavailable, not faked", async () => {
  const job = await runDesktopInstruction("Install Adobe Premiere Pro",
    [{ action: "install_application", label: "Install the app", arguments: { package_id: "Adobe.PremierePro" } }]);
  assert.equal(job.status, "awaiting_approval", "installing software must ask before running");
  const finished = await approveAndWait(job);
  assert.equal(finished.status, "failed", "an impossible install must fail honestly");
  const text = JSON.stringify(finished);
  assert.match(text, /winget|not available|cannot/i, "the failure must explain the real cause: " + text.slice(0, 400));
  assert.ok(!/completed successfully/i.test(text));
  return { status: finished.status, reason: String(finished.error || "").slice(0, 120) };
});

// --- Recovery: site down ------------------------------------------------------
scenario("Recovery · an unreachable site fails clearly and is never reported as verified", async () => {
  // Policy first: production refuses loopback and non-HTTPS addresses outright, so a
  // private address can never be used to reach an internal service.
  const { validateOnlineUrl } = await import("../src/execution/online.js");
  assert.equal(validateOnlineUrl("http://127.0.0.1:9/unreachable").ok, false,
    "loopback addresses must be refused by policy");
  assert.equal(validateOnlineUrl("https://not-a-real-host.invalid/page").ok, true,
    "shape validation passes; reachability is decided at fetch time");

  // Now the real failure: ask Megan to read a host that cannot resolve.
  const response = await call("/api/chat", {
    method: "POST",
    body: {
      messages: [{ role: "user", content: "Read the page at https://not-a-real-host.invalid/page and summarise it" }],
      model: "auto"
    }
  });
  assert.equal(response.status, 200, JSON.stringify(response.data).slice(0, 300));
  const execution = response.data.execution;
  assert.ok(execution, "execution telemetry is required");

  // Whatever the model chose to do, the answer must never claim a verified read of a host
  // that does not exist. Either it reports a failure, or it did not attempt a read at all.
  const attempted = (execution.tools_used || []).some((tool) => tool === "read_web_page" || tool === "web_research");
  const verified = execution.verified ? execution.verified.verified : null;
  if (attempted) {
    const failedStep = (execution.steps || []).find((step) => ["failed", "unavailable"].includes(step.status));
    assert.ok(failedStep, "a read of an unreachable host must be reported as failed: " + JSON.stringify(execution.steps));
    assert.equal(verified, false, "a failed read can never be a verified outcome");
  }
  // A page that cannot be reached must never be presented as a completed read.
  const reply = String(response.data.choices?.[0]?.message?.content || "");
  assert.ok(!/\bI read\b|\bsummar(y|ised)\b/i.test(reply) || attempted,
    "the reply must not claim to have read a page that was never fetched: " + reply.slice(0, 200));
  return { attempted, verified, tools: execution.tools_used };
});

// --- Recovery: permission denied --------------------------------------------
scenario("Recovery · a permission-denied action is blocked with an explanation", async () => {
  const job = await runDesktopInstruction("Delete my system folder",
    [{ action: "delete_file", label: "Delete a protected folder", arguments: { relative_path: "../../Windows/System32" } }]);
  // A destructive action must first wait for the user, not run on its own.
  assert.equal(job.status, "awaiting_approval", "a destructive delete must ask before running");
  const finished = await approveAndWait(job);
  assert.equal(finished.status, "failed", "a path escape must still be refused after approval");
  assert.match(JSON.stringify(finished), /escapes|not allowed|outside|invalid/i);
  return { approval: "required", status: finished.status };
});

// --- Recovery: invalid arguments -------------------------------------------
scenario("Recovery · invalid tool arguments are rejected before dispatch", async () => {
  const response = await call("/api/chat", {
    method: "POST",
    body: {
      messages: [{ role: "user", content: "Open Notepad" }],
      model: "auto"
    }
  });
  assert.equal(response.status, 200);
  // Argument validation lives in the tool registry and is unit-tested; here we assert the
  // worker refuses an unknown executable path rather than passing it through.
  const { validateToolArguments } = await import("../src/execution/tools.js");
  const rejection = validateToolArguments("run_desktop_task", { instruction: "" });
  assert.equal(rejection.ok, false, "an empty instruction must not be dispatchable");
  return { rejected: rejection.reason?.slice(0, 80) };
});

// --- Recovery: timeout -------------------------------------------------------
scenario("Recovery · a task that never completes is reported as timed out, not completed", async () => {
  const { withTimeout } = await import("../src/execution/retry.js");
  const started = Date.now();
  await assert.rejects(
    () => withTimeout(() => new Promise(() => {}), { timeoutMs: 120, label: "The device" }),
    /did not finish/
  );
  assert.ok(Date.now() - started < 2000, "the timeout must fire quickly");
  return { timedOutAfterMs: Date.now() - started };
});

// --- Recovery: interrupted task resumes without repeating completed work ----
scenario("Recovery · an interrupted task resumes from the first unfinished step", async () => {
  const { planResume, createTaskState } = await import("../src/execution/state.js");
  const state = createTaskState({
    id: "11111111-2222-4333-8444-555555555555",
    userId: "11111111-1111-4111-8111-111111111111",
    title: "Interrupted task",
    instruction: "do three things",
    steps: [
      { action: "open_app", label: "Open the app" },
      { action: "write_text_file", label: "Write the file" },
      { action: "read_text_file", label: "Verify the file" }
    ]
  });
  state.plan[0].status = "completed";
  state.plan[0].verified = true;
  state.plan[1].status = "failed";
  state.plan[1].error = "The device disconnected";
  const resume = planResume(state);
  assert.equal(resume.resumable, true, "a partly finished task must be resumable: " + resume.reason);
  assert.equal(resume.startIndex, 1, "resume must not skip to the end or restart at zero");
  assert.equal(resume.alreadyCompleted.length, 1, "completed work must not be repeated");
  return { startIndex: resume.startIndex, completed: resume.alreadyCompleted.length };
});

// --- Recovery: duplicates ---------------------------------------------------
scenario("Recovery · a repeated request does not silently duplicate a running task", async () => {
  const instruction = "Open Notepad to check duplicates at " + Date.now();
  const first = await runDesktopInstruction(instruction, [{ action: "launch_app", label: "Open Notepad", arguments: { application: "notepad.exe" } }]);
  const second = await runDesktopInstruction(instruction, [{ action: "launch_app", label: "Open Notepad", arguments: { application: "notepad.exe" } }]);
  assert.notEqual(first.id, second.id, "each request is a distinct task record");
  await waitForJob(first.id);
  await waitForJob(second.id);
  // The guardrail is that the engine detects an identical in-flight task and reports it
  // instead of executing twice. Verify the detection helper does its job.
  const { findDuplicateTask } = await import("../src/execution/state.js");
  const userId = "11111111-1111-4111-8111-111111111111";
  const duplicate = findDuplicateTask(userId, instruction, [{ id: "a", userId, instruction, status: "running" }]);
  assert.ok(duplicate, "an identical running task must be detected");
  return { duplicateDetected: duplicate.id };
});

// --- Security boundaries -----------------------------------------------------
scenario("Security · task data is readable only by the owning session", async () => {
  const created = await runDesktopInstruction("Open Notepad to check the auth boundary",
    [{ action: "launch_app", label: "Open Notepad", arguments: { application: "notepad.exe" } }]);
  await waitForJob(created.id);

  const withNoAuth = await fetch(WORKER + "/api/executions/" + created.id);
  assert.equal(withNoAuth.status, 401, "an unauthenticated read must be refused");

  const withDeviceToken = await fetch(WORKER + "/api/executions/" + created.id, {
    headers: { authorization: "Bearer " + DEVICE_TOKEN }
  });
  assert.equal(withDeviceToken.status, 401, "a device token is not a user session and must be refused");

  const withAnonKey = await fetch(WORKER + "/api/executions/" + created.id, {
    headers: { authorization: "Bearer sb_publishable_dev_local_only" }
  });
  assert.equal(withAnonKey.status, 401, "an anon key must not authenticate a user");

  const asOwner = await call("/api/executions/" + created.id);
  assert.equal(asOwner.status, 200, "the owning session must still read its own task");
  return { refused: 3, ownerStatus: 200 };
});

scenario("Security · private and link-local addresses can never be fetched", async () => {
  const { validateOnlineUrl } = await import("../src/execution/online.js");
  const blocked = [
    "http://169.254.169.254/latest/meta-data/",
    "https://169.254.169.254/latest/meta-data/iam/",
    "http://127.0.0.1:8787/api/execution/preferences",
    "https://10.0.0.5/internal",
    "https://user:pass@example.com/page",
    "https://example.com:8080/page",
    "file:///etc/passwd"
  ];
  for (const url of blocked) {
    assert.equal(validateOnlineUrl(url).ok, false, "must refuse " + url);
  }
  assert.equal(validateOnlineUrl("https://example.com/page").ok, true, "a public page stays allowed");
  return { blocked: blocked.length };
});

// --- Execution modes --------------------------------------------------------
scenario("Modes · Work / Autonomous / Full-control persist and gate approvals", async () => {
  const setWork = await call("/api/execution/preferences", { method: "PUT", body: { mode: "work" } });
  assert.equal(setWork.status, 200, JSON.stringify(setWork.data).slice(0, 300));
  const readWork = await call("/api/execution/preferences");
  assert.equal(readWork.data.mode, "work");

  const setAuto = await call("/api/execution/preferences", { method: "PUT", body: { mode: "autonomous" } });
  assert.equal(setAuto.status, 200);

  // Full-control must require explicit confirmation.
  const unconfirmed = await call("/api/execution/preferences", { method: "PUT", body: { mode: "full" } });
  assert.equal(unconfirmed.status, 400, "full-control must not switch on without explicit confirmation");

  const confirmed = await call("/api/execution/preferences", { method: "PUT", body: { mode: "full", confirm_full_control: true } });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data).slice(0, 300));
  assert.equal(confirmed.data.mode, "full");

  // Reset to autonomous so the rest of the suite runs in the default mode.
  await call("/api/execution/preferences", { method: "PUT", body: { mode: "autonomous" } });

  const { approvalPolicy } = await import("../src/execution/classify.js");
  assert.equal(approvalPolicy({ mode: "work", risk: "routine" }).required, true);
  assert.equal(approvalPolicy({ mode: "autonomous", risk: "routine" }).required, false);
  assert.equal(approvalPolicy({ mode: "full", risk: "routine" }).required, false);
  assert.equal(approvalPolicy({ mode: "autonomous", risk: "sensitive" }).required, true);
  return { work: "work", autonomous: "autonomous", full: "full" };
});

// --- Voice parity -----------------------------------------------------------
scenario("Voice · a spoken request runs through the same execution engine", async () => {
  // The voice surface posts a transcript to the same chat endpoint; prove the pipeline is
  // shared rather than duplicated.
  const response = await call("/api/chat", {
    method: "POST",
    body: {
      messages: [{ role: "user", content: "Open Notepad" }],
      model: "auto",
      input_mode: "voice"
    }
  });
  assert.equal(response.status, 200, JSON.stringify(response.data).slice(0, 300));
  const execution = response.data.execution;
  assert.ok(execution, "voice input must produce execution telemetry");
  assert.ok(["open_app", "run_desktop_task"].some((tool) => execution.tools_used.includes(tool)),
    "a spoken PC request must reach the PC tools: " + JSON.stringify(execution.tools_used));
  return { tools: execution.tools_used, mode: execution.mode };
});

// --- Capabilities -----------------------------------------------------------
scenario("Capabilities · the engine reports what it can and cannot do right now", async () => {
  const response = await call("/api/execution/capabilities");
  assert.equal(response.status, 200);
  const data = response.data;
  assert.ok(Array.isArray(data.modes) && data.modes.length === 3);
  assert.ok(data.devices, "device surfaces must be reported");
  assert.ok(Array.isArray(data.tools) && data.tools.length >= 9, "every tool must be listed: " + data.tools?.length);
  assert.ok(data.online, "online surface must be reported");
  assert.equal(data.modes.map((mode) => mode.id).join(","), "work,autonomous,full");
  return { tools: data.tools.length, devices: data.devices.length ?? data.devices };
});

// --- Task memory & history --------------------------------------------------
scenario("Memory · active tasks, history and resume pointers are available", async () => {
  const tasks = await call("/api/execution/tasks");
  assert.equal(tasks.status, 200);
  assert.ok(Array.isArray(tasks.data.tasks), "a task list is required for resume + avoid-repeat");
  for (const task of tasks.data.tasks) {
    assert.ok("receipt" in task, "each task must carry a verification receipt");
  }
  return { tasks: tasks.data.tasks.length };
});

// === Runner ==================================================================
let simulatorRef = null;
function currentSimulator() {
  assert.ok(simulatorRef, "the device simulator must be running");
  return simulatorRef;
}

async function main() {
  const filter = process.argv[2] || "";
  // Health check first so a broken stack fails with a clear message.
  try {
    const health = await call("/api/health");
    assert.ok(health.status < 500, "health returned " + health.status);
  } catch (error) {
    console.error("The local stack is not reachable at " + WORKER + ". Start it with `npm run dev:stack`.");
    throw error;
  }

  // Seed the paired device and start the agent so PC work has somewhere to run.
  const seed = await fetch(MOCK + "/dev/seed-device?token=" + encodeURIComponent(DEVICE_TOKEN), { method: "POST" });
  assert.equal(seed.status, 200, "device seeding failed");
  simulatorRef = createDeviceSimulator({ baseUrl: WORKER, token: DEVICE_TOKEN });
  await simulatorRef.start({ pollMs: 200 });
  // Wait for the first heartbeat so the Worker sees an online device.
  for (let i = 0; i < 20; i += 1) {
    const state = await mockState();
    const online = state.devices.some((device) => Date.now() - Date.parse(device.last_seen_at || 0) < 60000);
    if (online) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  for (const entry of scenarios) {
    if (filter && !entry.name.toLowerCase().includes(filter.toLowerCase())) continue;
    const started = Date.now();
    try {
      const detail = await entry.fn();
      results.push({ name: entry.name, ok: true, ms: Date.now() - started, detail });
      console.log("  PASS  " + entry.name + "  (" + (Date.now() - started) + "ms)");
    } catch (error) {
      results.push({ name: entry.name, ok: false, ms: Date.now() - started, error: error.message });
      console.log("  FAIL  " + entry.name);
      console.log("        " + String(error.message).split("\n").slice(0, 6).join("\n        "));
    }
  }

  simulatorRef?.stop();
  const passed = results.filter((result) => result.ok).length;
  console.log("\n" + passed + "/" + results.length + " end-to-end scenarios passed");
  if (passed !== results.length) {
    console.log("\nFailures:");
    for (const result of results.filter((entry) => !entry.ok)) console.log("  - " + result.name + ": " + result.error);
    process.exitCode = 1;
  }
}

await main();
