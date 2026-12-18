import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  DEVICE_ACTIONS,
  PERMISSION_SCOPES,
  actionTimeoutMs,
  describeDeviceCapabilities,
  isDeviceAction,
  resolveActionRisk,
  validateDeviceActionArguments
} from "../src/desktop/catalog.js";
import {
  buildCapabilityBrief,
  chooseModelProfileForTask,
  describeDeviceCapability,
  missingScopesForAction,
  routeTask,
  scoreTaskSurfaces,
  selectBestDevice,
  suggestDeviceActions,
  validatePlanAgainstDevice
} from "../src/desktop/router.js";
import {
  buildCompletionReport,
  buildPlanPrompt,
  categoryForFileName,
  derivePlan,
  describeSensitiveStep,
  interpretStepResult,
  parsePlannedSteps,
  prepareTask,
  previewArguments,
  resolveApplicationName
} from "../src/desktop/tasks.js";

const onlineDevice = (overrides = {}) => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Studio PC",
  platform: "windows",
  status: "active",
  last_seen_at: new Date().toISOString(),
  permission_scopes: [...PERMISSION_SCOPES],
  ...overrides
});

// === Catalogue ===============================================================
test("the catalogue covers every desktop capability named in the product brief", () => {
  for (const group of [
    ["get_system_info", "get_disk_usage", "get_processes", "get_device_health"],
    ["list_user_files", "search_files", "read_text_file", "write_text_file", "create_folder", "organize_folder", "delete_file"],
    ["launch_app", "close_app", "list_windows", "focus_window", "list_displays"],
    ["open_url", "browser_search", "browser_automate"],
    ["keyboard_input", "mouse_click", "media_control", "screenshot", "clipboard_read", "clipboard_write"],
    ["install_application", "change_setting"],
    ["run_plan"]
  ]) {
    for (const action of group) {
      assert.equal(isDeviceAction(action), true, action + " should exist in the catalogue");
      assert.ok(DEVICE_ACTIONS[action].label, action + " needs a human label");
      assert.ok(DEVICE_ACTIONS[action].scope, action + " needs a permission scope");
    }
  }
});

test("routine actions are auto-runnable while sensitive actions are flagged", () => {
  for (const action of ["launch_app", "media_control", "open_url", "get_system_info", "search_files", "list_displays"]) {
    assert.equal(resolveActionRisk(action, {}), "routine", action + " should be routine");
  }
  for (const action of ["delete_file", "install_application", "change_setting", "clipboard_read", "keyboard_input", "screenshot"]) {
    assert.equal(resolveActionRisk(action, {}), "sensitive", action + " should be sensitive");
  }
});

test("risk escalates per invocation: creating a document is routine, overwriting it is not", () => {
  const target = { relative_path: "Desktop/plan.md", content: "notes" };
  assert.equal(resolveActionRisk("write_text_file", target), "routine");
  assert.equal(resolveActionRisk("write_text_file", { ...target, overwrite: true }), "sensitive");
  assert.equal(resolveActionRisk("organize_folder", { relative_path: "Downloads", apply: false }), "routine");
  assert.equal(resolveActionRisk("organize_folder", { relative_path: "Downloads", apply: true }), "sensitive");
});

test("argument validation rejects path escapes, bad URLs and dangerous scripts", () => {
  assert.equal(validateDeviceActionArguments("read_text_file", {}).ok, false);
  assert.equal(validateDeviceActionArguments("open_url", { url: "http://example.com" }).ok, false);
  assert.equal(validateDeviceActionArguments("open_url", { url: "https://example.com" }).ok, true);
  assert.equal(isDeviceAction("run_powershell"), false);
  assert.equal(validateDeviceActionArguments("run_powershell", { script: "Get-Date" }).ok, false);
  assert.equal(validateDeviceActionArguments("change_setting", { setting: "registry_root", value: "1" }).ok, false);
  assert.equal(validateDeviceActionArguments("change_setting", { setting: "volume", value: "30" }).ok, true);
  assert.equal(validateDeviceActionArguments("launch_app", { application: "chrome.exe; rm -rf" }).ok, false);
});

test("run_plan validates every nested step and refuses nesting", () => {
  const good = validateDeviceActionArguments("run_plan", {
    steps: [
      { action: "launch_app", arguments: { application: "notepad.exe" } },
      { action: "screenshot", arguments: {} }
    ]
  });
  assert.equal(good.ok, true);
  const nested = validateDeviceActionArguments("run_plan", {
    steps: [{ action: "run_plan", arguments: { steps: [] } }]
  });
  assert.equal(nested.ok, false);
  const unknown = validateDeviceActionArguments("run_plan", {
    steps: [{ action: "run_shell", arguments: {} }]
  });
  assert.equal(unknown.ok, false);
});

test("capability descriptions are safe to expose to the dashboard", () => {
  const described = describeDeviceCapabilities();
  assert.ok(described.length > 20);
  for (const entry of described) {
    assert.ok(["routine", "sensitive"].includes(entry.risk));
    assert.equal(typeof entry.action, "string");
  }
  assert.equal(actionTimeoutMs("install_application") >= 300000, true);
});

// === Routing =================================================================
test("desktop phrasing routes to the device when one is enrolled", () => {
  const decision = routeTask("Open Chrome and play music on Spotify", { devices: [onlineDevice()] });
  assert.equal(decision.surface, "device");
  assert.ok(decision.suggestedActions.some((item) => item.action === "launch_app"));
});

test("a desktop request without any device explains the real limitation", () => {
  const decision = routeTask("Organize my downloads folder", { devices: [] });
  assert.equal(decision.surface, "device-offline");
  assert.match(decision.limitation, /enroll/i);
});

test("connected-app phrasing routes to cloud only when an app connection exists", () => {
  const withApp = routeTask("Send an email to the client from my gmail", {
    devices: [onlineDevice()],
    connectedApps: [{ toolkit: "gmail", status: "ACTIVE" }]
  });
  assert.equal(withApp.surface, "cloud");

  const withoutApp = routeTask("Send an email to the client from my gmail", {
    devices: [onlineDevice()],
    connectedApps: []
  });
  assert.equal(withoutApp.surface, "cloud-unavailable");
  assert.match(withoutApp.limitation, /connect/i);
});

test("plain questions are answered without tool execution", () => {
  const decision = routeTask("What is the capital of Kenya?", { devices: [onlineDevice()] });
  assert.equal(decision.surface, "answer");
});

test("model profile selection follows task character", () => {
  assert.equal(chooseModelProfileForTask("refactor this TypeScript function"), "coding");
  assert.equal(chooseModelProfileForTask("take a screenshot", { hasImage: false }), "fast");
  assert.equal(chooseModelProfileForTask("look at this", { hasImage: true }), "vision");
  assert.equal(chooseModelProfileForTask("plan a multi-step migration workflow", { isDesktopTask: true }), "reasoning");
});

test("device selection prefers an online device and reports missing permission scopes", () => {
  const offline = onlineDevice({ id: "22222222-2222-4222-8222-222222222222", name: "Old PC", last_seen_at: new Date(Date.now() - 86_400_000).toISOString() });
  const chosen = selectBestDevice([offline, onlineDevice()]);
  assert.equal(chosen.name, "Studio PC");
  assert.equal(chosen.online, true);

  const limited = describeDeviceCapability(onlineDevice({ permission_scopes: ["system.info"] }));
  assert.deepEqual(missingScopesForAction("install_application", limited), ["software.install"]);
  assert.deepEqual(missingScopesForAction("get_system_info", limited), []);
});

test("the capability brief tells the model when desktop execution is unavailable", () => {
  const withoutDevice = buildCapabilityBrief({ devices: [] });
  assert.match(withoutDevice, /unavailable/i);
  assert.match(withoutDevice, /Execution Center/i);

  const withDevice = buildCapabilityBrief({ devices: [onlineDevice()], connectedApps: [{ toolkit: "gmail" }] });
  assert.match(withDevice, /available/i);
  assert.match(withDevice, /launch_app/);
  assert.match(withDevice, /gmail/);
});

test("surface scoring recognises desktop vocabulary over cloud vocabulary", () => {
  const scores = scoreTaskSurfaces("take a screenshot of my desktop and save it to downloads");
  assert.ok(scores.device > scores.cloud);
});

test("plan validation catches ungranted permissions and unapproved sensitive steps", () => {
  const capability = describeDeviceCapability(onlineDevice({ permission_scopes: ["system.info"] }));
  const result = validatePlanAgainstDevice([{ action: "install_application", arguments: { package_id: "x" } }], capability);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => /software.install/.test(problem)));
});

// === Plan derivation =========================================================
test("every example request from the brief becomes an executable plan", () => {
  const cases = [
    ["Play music on Spotify.", ["launch_app", "media_control"]],
    ["Open Chrome and search for the weather in Nairobi.", ["browser_search"]],
    ["Create a document called Weekly Notes on my desktop.", ["write_text_file"]],
    ["Organize my downloads folder.", ["organize_folder"]],
    ["Take a screenshot.", ["screenshot"]],
    ["Install Notion.", ["install_application"]],
    ["Open VS Code.", ["launch_app"]],
    ["Find a file called invoice 2026 and summarize it.", ["search_files", "read_text_file"]],
    ["Change my volume to 40%.", ["change_setting"]]
  ];
  for (const [request, expected] of cases) {
    const plan = derivePlan(request);
    assert.ok(plan, "expected a plan for: " + request);
    assert.deepEqual(plan.steps.map((step) => step.action), expected, request);
  }
});

test("derived plans carry the correct risk classification", () => {
  const organize = derivePlan("Organize my downloads folder.");
  assert.equal(organize.steps[0].risk, "sensitive");

  const screenshot = derivePlan("Take a screenshot.");
  assert.equal(screenshot.steps[0].risk, "sensitive");
});

test("document creation asks for content instead of inventing it", () => {
  const withoutBody = derivePlan("Create a document called Plan on my desktop.");
  assert.equal(withoutBody.needsContent, true);
  assert.match(withoutBody.needsInput, /what should the document say/i);

  const withBody = derivePlan("Create a note called plan.md on my desktop with the text: ship the agent");
  assert.equal(withBody.needsContent, false);
  assert.equal(withBody.steps[0].arguments.content, "ship the agent");
  assert.equal(withBody.steps[0].arguments.relative_path, "Desktop/plan.md");
});

test("browser search keeps the query and chosen browser", () => {
  const plan = derivePlan("open edge and search for F1 standings");
  assert.equal(plan.steps[0].action, "browser_search");
  assert.equal(plan.steps[0].arguments.browser, "edge");
  assert.match(plan.steps[0].arguments.query, /f1 standings/i);
});

test("application names resolve to Windows executables", () => {
  assert.equal(resolveApplicationName("chrome"), "chrome.exe");
  assert.equal(resolveApplicationName("VS Code"), "code.exe");
  assert.equal(resolveApplicationName("spotify"), "Spotify.exe");
  assert.equal(resolveApplicationName("unknown thing"), null);
});

test("file categories map extensions for folder organization", () => {
  assert.equal(categoryForFileName("photo.JPG"), "images");
  assert.equal(categoryForFileName("report.pdf"), "documents");
  assert.equal(categoryForFileName("song.mp3"), "audio");
  assert.equal(categoryForFileName("archive.zip"), "archives");
  assert.equal(categoryForFileName("setup.exe"), "installers");
  assert.equal(categoryForFileName("unknown.xyz"), null);
});

test("ambiguous requests are left for the model planner", () => {
  assert.equal(derivePlan("Compare two laptops and recommend one"), null);
});

test("the plan prompt publishes the catalogue and the approval contract", () => {
  const prompt = buildPlanPrompt("Tidy my desktop", { device: onlineDevice() });
  assert.match(prompt, /Return JSON only/);
  assert.match(prompt, /organize_folder/);
  assert.match(prompt, /Studio PC/);
  assert.match(prompt, /Approval for sensitive actions is handled by Megan/);
});

test("model-authored plans are re-validated before they can run", () => {
  const good = parsePlannedSteps({
    summary: "Look up the file",
    steps: [{ action: "search_files", arguments: { query: "invoice" }, label: "Find the invoice" }]
  }, { device: onlineDevice() });
  assert.equal(good.steps.length, 1);
  assert.equal(good.steps[0].risk, "routine");

  assert.equal(parsePlannedSteps({ steps: [{ action: "run_shell", arguments: {} }] }, { device: onlineDevice() }), null);
  assert.equal(parsePlannedSteps({ steps: [{ action: "open_url", arguments: { url: "file:///etc/passwd" } }] }, { device: onlineDevice() }), null);
  assert.equal(parsePlannedSteps("not json at all"), null);

  const fenced = parsePlannedSteps('```json\n{"steps":[{"action":"screenshot","arguments":{}}]}\n```', { device: onlineDevice() });
  assert.equal(fenced.steps[0].action, "screenshot");
});

test("prepareTask requires approval before capturing a desktop screenshot", () => {
  const routine = prepareTask("Take a screenshot", { device: onlineDevice(), mode: "autonomous" });
  assert.equal(routine.requiresApproval, true);
  assert.equal(routine.plan.steps[0].action, "screenshot");

  const sensitive = prepareTask("Organize my downloads folder", { device: onlineDevice(), mode: "autonomous" });
  assert.equal(sensitive.requiresApproval, true);

  const supervised = prepareTask("Take a screenshot", { device: onlineDevice(), mode: "supervised" });
  assert.equal(supervised.requiresApproval, true);
});

// === Presentation ============================================================
test("approval summaries describe the sensitive action precisely", () => {
  const summary = describeSensitiveStep("install_application", { package_id: "Notion.Notion" });
  assert.match(summary, /Install/);
  assert.match(summary, /Notion\.Notion/);

  const fileSummary = describeSensitiveStep("write_text_file", { relative_path: "Desktop/plan.md", overwrite: true });
  assert.match(fileSummary, /Desktop\/plan\.md/);
});

test("argument previews redact secrets before a human sees them", () => {
  const preview = previewArguments("install_application", { package_id: "Notion.Notion", api_key: "super-secret" });
  assert.equal(preview.api_key, "[redacted]");
  assert.equal(preview.package_id, "Notion.Notion");
  const fieldPreview = previewArguments("ui_automation", {
    operation: "set_value", element_name: "Search", value: "private text that must not appear in approval summaries"
  });
  assert.equal(fieldPreview.value, "[hidden field value; 55 characters]");
  assert.doesNotMatch(JSON.stringify(fieldPreview), /private text/);
});

test("device results are normalised and completion reports are human readable", () => {
  const result = interpretStepResult({ status: "completed", output: "Moved 12 files", evidence: { moved: 12 } });
  assert.equal(result.status, "completed");
  assert.equal(result.evidence.moved, 12);

  const failed = interpretStepResult({ ok: false, error: "Folder missing" });
  assert.equal(failed.status, "failed");

  const report = buildCompletionReport({
    title: "Organize Downloads",
    steps: [
      { action: "organize_folder", label: "Organize Downloads", status: "completed", result: "Moved 12 files" },
      { action: "list_user_files", label: "List Downloads", status: "completed", result: "12 items" }
    ],
    verify: "Checked the folder listing."
  });
  assert.match(report, /^Done/);
  assert.match(report, /✓ Organize Downloads/);
  assert.match(report, /Verification: Checked the folder listing\./);
});

test("the catalogue, router and planner never execute anything at import time", () => {
  const sources = ["catalog.js", "router.js", "tasks.js"].map((file) =>
    readFileSync(new URL("../src/desktop/" + file, import.meta.url), "utf8"));
  for (const source of sources) {
    assert.doesNotMatch(source, /globalThis\.fetch\s*=|execSync|child_process/);
  }
});

test("the desktop agent script is distributed with the repository", () => {
  const script = readFileSync(new URL("../device-agent/MeganDeviceAgent.ps1", import.meta.url), "utf8");
  assert.match(script, /Megan Windows Desktop Agent/);
  // Version must be a real semantic version; the exact number is checked loosely so an
  // agent upgrade does not fail the suite for the wrong reason.
  assert.match(script, /AgentVersion = "\d+\.\d+\.\d+"/);
  assert.match(script, /function Get-MeganMediaSession/);
  assert.match(script, /\$AllowedActions = @\(/);
});


test("desktop plans never execute model-supplied PowerShell code", () => {
  const plan = derivePlan("Run this PowerShell script:\n```powershell\nGet-Date\n```");
  assert.equal(plan, null);
});

test("desktop action catalogue and Windows agent contain no arbitrary PowerShell executor", () => {
  const script = readFileSync(new URL("../device-agent/MeganDeviceAgent.ps1", import.meta.url), "utf8");
  assert.doesNotMatch(script, /function Invoke-MeganPowershell/);
  assert.doesNotMatch(script, /\$engine\.AddScript\(/);
  assert.doesNotMatch(script, /"run_powershell"/);
  assert.doesNotMatch(script, /\bshell\.powershell\b/);
});


test("autonomous screenshot capture requires explicit approval", () => {
  assert.equal(resolveActionRisk("screenshot", {}), "sensitive");
  const task = prepareTask("Take a screenshot", { device: onlineDevice(), mode: "autonomous" });
  assert.equal(task.requiresApproval, true);
});
