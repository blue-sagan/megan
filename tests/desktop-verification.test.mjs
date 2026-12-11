import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PLAYBACK_APPS,
  buildCompletionReport,
  buildVerificationReceipt,
  derivePlan,
  detectPlaybackApp,
  detectPlaybackSelection,
  prepareTask
} from "../src/desktop/tasks.js";
import { validateDeviceActionArguments, resolveActionRisk } from "../src/desktop/catalog.js";
import { routeTask } from "../src/desktop/router.js";

const AGENT = readFileSync(new URL("../device-agent/MeganDeviceAgent.ps1", import.meta.url), "utf8");

const onlineDevice = () => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Studio PC",
  platform: "windows",
  status: "active",
  last_seen_at: new Date().toISOString(),
  permission_scopes: [
    "system.info", "process.list", "process.control", "files.read", "files.create",
    "files.modify", "files.delete", "desktop.launch", "desktop.input", "desktop.capture",
    "desktop.clipboard", "desktop.windows", "desktop.media", "browser.open",
    "browser.automate", "shell.powershell", "software.install", "settings.system"
  ]
});

const actionNames = (plan) => (plan?.steps || []).map((step) => step.action);

// === §7 Spotify regression ===================================================

test("Spotify: the request is detected as a Windows desktop task", () => {
  const decision = routeTask("Play music on Spotify.", { devices: [onlineDevice()] });
  assert.equal(decision.surface, "device");
  assert.ok(decision.deviceId);
  assert.ok(decision.suggestedActions.some((item) => item.action === "launch_app"));
});

test("Spotify: offline detection is reported instead of a fake success", () => {
  const offline = { ...onlineDevice(), last_seen_at: new Date(Date.now() - 30 * 60 * 1000).toISOString() };
  const decision = routeTask("Play music on Spotify.", { devices: [offline] });
  assert.equal(decision.surface, "device-offline");
  assert.match(decision.limitation, /recent heartbeat|online/i);
  const none = routeTask("Play music on Spotify.", { devices: [] });
  assert.equal(none.surface, "device-offline");
  assert.match(none.limitation, /No enrolled Windows PC is online/);
});

test("Spotify: opening the player then starting playback is the plan", () => {
  const plan = derivePlan("Play music on Spotify.", {});
  assert.deepEqual(actionNames(plan), ["launch_app", "media_control"]);
  assert.equal(plan.steps[0].arguments.application, "Spotify.exe");
  assert.equal(plan.steps[1].arguments.command, "play");
  // Nothing here needs approval: opening a player and pressing play are routine.
  assert.equal(plan.steps.every((step) => step.risk === "routine"), true);
});

test("Spotify: a named track adds a verified search step", () => {
  const plan = derivePlan("Play Bohemian Rhapsody on Spotify", {});
  assert.deepEqual(actionNames(plan), ["launch_app", "type_text_in_window", "media_control"]);
  assert.equal(plan.steps[1].arguments.text, "Bohemian Rhapsody");
  assert.equal(plan.steps[1].arguments.expected_title, "Spotify");
  // Typing into an application is sensitive and must be approved.
  assert.equal(plan.steps[1].risk, "sensitive");
});

test("Spotify: a vague instruction offers one concise question", () => {
  const plan = derivePlan("Play music on Spotify.", {});
  assert.ok(plan.needsSelection);
  assert.match(plan.needsSelection, /what would you like me to play on spotify/i);
  // A specific selection needs no question.
  assert.equal(derivePlan("Play Bohemian Rhapsody on Spotify", {}).needsSelection, null);
});

test("Spotify: the web player is used when the app is not installed", () => {
  const plan = derivePlan("play jazz on youtube music", {});
  assert.equal(plan.steps[0].arguments.application, "https://music.youtube.com");
  // The catalogue accepts an HTTPS playback surface.
  assert.equal(validateDeviceActionArguments("launch_app", { application: "https://music.youtube.com" }).ok, true);
  assert.equal(validateDeviceActionArguments("launch_app", { application: "http://music.youtube.com" }).ok, false);
});

test("Spotify: opening the player is never reported as playback", () => {
  const plan = derivePlan("Play music on Spotify.", {});
  const steps = plan.steps.map((step) => ({ ...step, status: "completed" }));
  // The agent launched Spotify and sent play, but Windows reported no media session.
  const receipt = buildVerificationReceipt({ stepResults: steps, evidence: {} });
  assert.equal(receipt.verified, false);
  assert.match(receipt.unverified.join(" "), /cannot confirm audio is playing/);
  const report = buildCompletionReport({ title: "Play music on Spotify", steps, verification: receipt });
  assert.match(report, /outcome is unconfirmed/i);
  assert.doesNotMatch(report, /^Done/m);
});

test("Spotify: real playback state is reported with the track and artist", () => {
  const plan = derivePlan("Play music on Spotify.", {});
  const steps = plan.steps.map((step) => ({ ...step, status: "completed" }));
  const receipt = buildVerificationReceipt({
    stepResults: steps,
    evidence: {
      launch: { process_running: true, process_name: "Spotify.exe", window_title: "Spotify Premium" },
      media_session: { available: true, playing: true, title: "So What", artist: "Miles Davis", source_app: "SpotifyAB.SpotifyMusic" }
    }
  });
  assert.equal(receipt.verified, true);
  assert.match(receipt.summary, /So What/);
  const report = buildCompletionReport({ title: "Play music on Spotify", steps, verification: receipt });
  assert.match(report, /^Done/);
});

test("Spotify: a paused session is not reported as playing", () => {
  const plan = derivePlan("Play music on Spotify.", {});
  const steps = plan.steps.map((step) => ({ ...step, status: "completed" }));
  const receipt = buildVerificationReceipt({
    stepResults: steps,
    evidence: { media_session: { available: true, playing: false, status: "Paused" } }
  });
  assert.equal(receipt.verified, false);
});

test("Spotify: a failed launch is reported as unconfirmed, not done", () => {
  const plan = derivePlan("Play music on Spotify.", {});
  const steps = plan.steps.map((step) => ({ ...step, status: "completed" }));
  const receipt = buildVerificationReceipt({
    stepResults: steps,
    evidence: { launch: { process_running: false, process_name: "Spotify.exe" } }
  });
  assert.equal(receipt.verified, false);
  assert.match(receipt.unverified.join(" "), /did not open/);
});

test("Spotify: the flow is generic, not a hardcoded special case", () => {
  // Another player reaches the same shape with no player-specific branch.
  const youtube = derivePlan("play some music on youtube music", {});
  assert.deepEqual(actionNames(youtube), ["launch_app", "media_control"]);
  assert.equal(detectPlaybackApp("play music in media player").name, "Media Player");
  assert.equal(detectPlaybackApp("just play something"), null);
  assert.equal(detectPlaybackSelection("play music"), null);
  assert.equal(detectPlaybackSelection('play "Nights" on Spotify'), "Nights");
  assert.ok(PLAYBACK_APPS.length >= 2);
});

test("Spotify: a regression on any player is caught by the same assertions", () => {
  for (const app of PLAYBACK_APPS) {
    const plan = derivePlan("play music on " + app.name.toLowerCase(), {});
    assert.ok(plan && plan.steps.length >= 1, app.name);
    assert.equal(plan.steps[0].action, "launch_app");
    assert.equal(plan.steps[plan.steps.length - 1].action, "media_control");
  }
});

// === Verification rules in general ==========================================

test("a written document is verified by the bytes the agent observed", () => {
  const receipt = buildVerificationReceipt({
    stepResults: [{ action: "write_text_file", status: "completed", arguments: { relative_path: "Desktop/notes.md" } }],
    evidence: { path: "Desktop/notes.md", characters: 120 }
  });
  assert.equal(receipt.verified, true);
  assert.match(receipt.summary, /Desktop\/notes\.md/);
});

test("a write with no observed bytes is unverified", () => {
  const receipt = buildVerificationReceipt({
    stepResults: [{ action: "write_text_file", status: "completed", arguments: { relative_path: "Desktop/notes.md" } }],
    evidence: {}
  });
  assert.equal(receipt.verified, false);
});

test("a screenshot is verified by its image artifact", () => {
  const receipt = buildVerificationReceipt({
    stepResults: [{ action: "screenshot", status: "completed" }],
    evidence: { width: 1280, height: 720, bytes: 40000 },
    artifacts: [{ stored: true, artifact_type: "screenshot", mime_type: "image/jpeg", byte_size: 40000, width: 1280, height: 720 }]
  });
  assert.equal(receipt.verified, true);
  assert.match(receipt.summary, /1280x720/);
});

test("a capture with no image bytes is unverified", () => {
  const receipt = buildVerificationReceipt({
    stepResults: [{ action: "screenshot", status: "completed" }], evidence: {}, artifacts: []
  });
  assert.equal(receipt.verified, false);
});

test("a plan with nothing to verify reports no false claims", () => {
  const receipt = buildVerificationReceipt({
    stepResults: [{ action: "get_system_info", status: "completed" }], evidence: {}
  });
  assert.deepEqual(receipt.receipts, []);
  assert.equal(receipt.summary, "");
});

test("a partially failed plan is reported as partial, never done", () => {
  const report = buildCompletionReport({
    title: "Organize downloads",
    steps: [
      { action: "organize_folder", label: "Organize Downloads", status: "completed" },
      { action: "list_user_files", label: "List Downloads", status: "failed", error: "Access denied" }
    ]
  });
  assert.match(report, /Partially completed/);
  assert.match(report, /Access denied/);
});

// === Approval gates around the new actions ==================================

test("typing into an application is sensitive and cannot be auto-run", () => {
  assert.equal(resolveActionRisk("type_text_in_window", { expected_title: "Spotify", text: "x" }), "sensitive");
  const prepared = prepareTask("Play Bohemian Rhapsody on Spotify", { device: onlineDevice(), mode: "autonomous" });
  assert.equal(prepared.requiresApproval, true);
  assert.match(prepared.reason, /sensitive step/);
});

test("routine playback control needs no approval in autonomous mode", () => {
  const prepared = prepareTask("Play music on Spotify.", { device: onlineDevice(), mode: "autonomous" });
  assert.equal(prepared.requiresApproval, false);
  assert.equal(prepared.plan.steps.length, 2);
});

test("supervised mode gates even a routine playback request", () => {
  const prepared = prepareTask("Play music on Spotify.", { device: onlineDevice(), mode: "supervised" });
  assert.equal(prepared.requiresApproval, true);
});

test("open_app stays approval-gated while discover_applications does not", () => {
  assert.equal(resolveActionRisk("open_app", { application: "Spotify" }), "sensitive");
  assert.equal(resolveActionRisk("discover_applications", {}), "routine");
});

// === Windows agent contract =================================================

test("the agent reports real media-session state instead of assuming playback", () => {
  assert.match(AGENT, /function Get-MeganMediaSession/);
  assert.match(AGENT, /GlobalSystemMediaTransportControlsSessionManager/);
  assert.match(AGENT, /playback state is unverified/);
  assert.match(AGENT, /so playback is not confirmed/);
});

test("the agent verifies launches by observing the process", () => {
  assert.match(AGENT, /function Get-MeganLaunchProbe/);
  assert.match(AGENT, /process_running/);
  assert.match(AGENT, /no running process was observed yet/);
});

test("the agent reports merged evidence with the final result", () => {
  assert.match(AGENT, /\$mergedEvidence = @\{\}/);
  assert.match(AGENT, /\$payload\.evidence = \$mergedEvidence/);
});

test("the agent enforces its own action allow-list", () => {
  assert.match(AGENT, /\$AllowedActions = @\(/);
  assert.match(AGENT, /if \(\$AllowedActions -notcontains \$action\)/);
  // Every catalogue action the Worker can dispatch must be knowingly allowed here.
  assert.match(AGENT, /"type_text_in_window"/);
  assert.match(AGENT, /"discover_applications"/);
  assert.match(AGENT, /default \{ throw "Action is not allow-listed on this device\." \}/);
});

test("the agent never elevates or stores a plaintext credential in evidence", () => {
  assert.doesNotMatch(AGENT, /-Verb RunAs/);
  assert.doesNotMatch(AGENT, /function Invoke-MeganPowershell|\$engine\.AddScript\(/);
  assert.match(AGENT, /Protect-MeganToken|ConvertTo-SecureString/);
});


test("screenshot verification cannot be satisfied by unpersisted bytes or a client-supplied data URL", () => {
  const receipt = buildVerificationReceipt({
    stepResults: [{ action: "screenshot", status: "completed" }],
    evidence: { width: 1280, height: 720, bytes: 40000 },
    artifacts: [{ type: "image", mime: "image/jpeg", data_url: "data:image/jpeg;base64,AAAA" }]
  });
  assert.equal(receipt.verified, false);
  assert.match(receipt.unverified.join(" "), /no stored screenshot artifact/i);
});


test("one persisted screenshot cannot verify a plan containing multiple screenshot captures", () => {
  const receipt = buildVerificationReceipt({
    stepResults: [
      { action: "screenshot", status: "completed" },
      { action: "screenshot", status: "completed" }
    ],
    artifacts: [{
      stored: true, artifact_type: "screenshot", mime_type: "image/jpeg",
      byte_size: 40000, width: 1280, height: 720
    }]
  });
  assert.equal(receipt.verified, false);
  assert.match(receipt.unverified.join(" "), /one screenshot can be stored per task/i);
});
