import test from "node:test";
import assert from "node:assert/strict";
import { validateExecutionInput } from "./execution.js";

const task = (overrides = {}) => validateExecutionInput({
  title: "Automate Windows task",
  instructions: "Complete a multi-step task on my PC.",
  target: "device",
  mode: "autonomous",
  action: "run_powershell",
  approval_required: false,
  arguments: { script: "Get-Process | Select-Object -First 3 Name" },
  ...overrides
});

test("PowerShell device tasks always require explicit approval, even in autonomous mode", () => {
  const result = task();
  assert.equal(result.approval_required, true);
  assert.equal(result.status, "awaiting_approval");
});

test("PowerShell device tasks reject empty scripts", () => {
  assert.throws(() => task({ arguments: { script: "  " } }), /script between 1 and 12000 characters/i);
});

test("PowerShell device tasks reject oversized scripts", () => {
  assert.throws(() => task({ arguments: { script: "x".repeat(12001) } }), /script between 1 and 12000 characters/i);
});

test("PowerShell device tasks reject UAC elevation and destructive disk commands", () => {
  assert.throws(() => task({ arguments: { script: 'Start-Process powershell -Verb RunAs' } }), /administrator elevation/i);
  assert.throws(() => task({ arguments: { script: 'diskpart' } }), /administrator elevation/i);
});

test("ordinary read-only device diagnostics remain eligible for autonomous execution", () => {
  const result = task({ action: "get_system_info", arguments: {} });
  assert.equal(result.approval_required, false);
  assert.equal(result.status, "queued");
});


test("desktop discovery actions are allow-listed and remain read-only", () => {
  for (const action of ["discover_applications", "list_windows"]) {
    const result = task({ action, arguments: {} });
    assert.equal(result.approval_required, false, action);
    assert.equal(result.status, "queued", action);
  }
});

test("opening a discovered Windows app is supported and approval-gated", () => {
  const result = task({ action: "open_app", arguments: { application: "Spotify" } });
  assert.equal(result.approval_required, true);
  assert.equal(result.status, "awaiting_approval");
  assert.equal(result.arguments.application, "Spotify");
  assert.throws(() => task({ action: "open_app", arguments: { application: " " } }), /application name/i);
});

test("typing into a visible window requires a title and approval, with an optional validated process ID", () => {
  const result = task({
    action: "type_text_in_window",
    arguments: { process_id: 1234, expected_title: "Spotify", text: "Search for jazz" }
  });
  assert.equal(result.approval_required, true);
  assert.equal(result.status, "awaiting_approval");
  const titleOnly = task({
    action: "type_text_in_window",
    arguments: { expected_title: "Spotify", text: "Search for jazz" }
  });
  assert.equal(titleOnly.approval_required, true);
  assert.equal(titleOnly.status, "awaiting_approval");
  assert.throws(() => task({ action: "type_text_in_window", arguments: { process_id: "1234", expected_title: "Spotify", text: "Hello" } }), /process ID/i);
  assert.throws(() => task({ action: "type_text_in_window", arguments: { process_id: 1234, text: "Hello" } }), /window title/i);
  assert.throws(() => task({ action: "type_text_in_window", arguments: { process_id: 1234, expected_title: "Spotify", text: "" } }), /text/i);
});


test("desktop capture and clipboard inspection require approval because they expose private screen content", () => {
  for (const action of ["capture_screen", "get_clipboard"]) {
    const result = task({ action, arguments: {} });
    assert.equal(result.approval_required, true, action);
    assert.equal(result.status, "awaiting_approval", action);
  }
});

test("mouse, keyboard, window and clipboard changes are allow-listed and approval-gated", () => {
  const cases = [
    ["click_screen", { expected_title: "Spotify", x: 120, y: 240, button: "left", clicks: 1 }],
    ["press_key", { expected_title: "Spotify", key: "L", modifiers: ["CTRL"] }],
    ["scroll_screen", { expected_title: "Spotify", x: 120, y: 240, direction: "down", ticks: 3 }],
    ["set_window_state", { expected_title: "Spotify", state: "minimize" }],
    ["close_window", { expected_title: "Spotify" }],
    ["set_clipboard", { text: "copied note" }]
  ];
  for (const [action, argumentsValue] of cases) {
    const result = task({ action, arguments: argumentsValue });
    assert.equal(result.approval_required, true, action);
    assert.equal(result.status, "awaiting_approval", action);
  }
});

test("mouse and keyboard actions reject unsafe coordinates and unrecognized keys", () => {
  assert.throws(() => task({ action: "click_screen", arguments: { expected_title: "Spotify", x: 999999, y: 20 } }), /screen coordinate/i);
  assert.throws(() => task({ action: "click_screen", arguments: { expected_title: "Spotify", x: 20, y: 20, button: "launch" } }), /mouse button/i);
  assert.throws(() => task({ action: "press_key", arguments: { expected_title: "Spotify", key: "POWERSHELL", modifiers: [] } }), /keyboard key/i);
  assert.throws(() => task({ action: "press_key", arguments: { expected_title: "Spotify", key: "L", modifiers: ["WIN"] } }), /modifier/i);
  assert.throws(() => task({ action: "scroll_screen", arguments: { expected_title: "Spotify", x: 10, y: 10, direction: "sideways", ticks: 3 } }), /scroll direction/i);
  assert.throws(() => task({ action: "set_window_state", arguments: { expected_title: "Spotify", state: "kill" } }), /window state/i);
});

test("clipboard writes are size-limited and require non-empty content", () => {
  assert.throws(() => task({ action: "set_clipboard", arguments: { text: "" } }), /clipboard text/i);
  assert.throws(() => task({ action: "set_clipboard", arguments: { text: "x".repeat(8001) } }), /clipboard text/i);
});


test("desktop sequences validate each native step and always require approval", () => {
  const result = task({
    action: "desktop_sequence",
    arguments: {
      steps: [
        { action: "open_app", arguments: { application: "Spotify" } },
        { action: "wait", arguments: { seconds: 2 } },
        { action: "press_key", arguments: { expected_title: "Spotify", key: "SPACE", modifiers: [] } }
      ]
    }
  });
  assert.equal(result.approval_required, true);
  assert.equal(result.status, "awaiting_approval");
  assert.throws(() => task({ action: "desktop_sequence", arguments: { steps: [] } }), /between 1 and 12/i);
  assert.throws(() => task({ action: "desktop_sequence", arguments: { steps: Array.from({length:13},()=>({action:"wait",arguments:{seconds:1}})) } }), /between 1 and 12/i);
  assert.throws(() => task({ action: "desktop_sequence", arguments: { steps: [{ action: "run_powershell", arguments: { script: "Get-Process" } }] } }), /PowerShell must be submitted as a separate/i);
  assert.throws(() => task({ action: "desktop_sequence", arguments: { steps: [{ action: "capture_screen", arguments: {} }, { action: "wait", arguments: { seconds: 1 } }] } }), /final sequence step/i);
});

test("desktop waits are bounded", () => {
  const result = task({ action: "wait", arguments: { seconds: 3 } });
  assert.equal(result.status, "queued");
  assert.equal(result.approval_required, false);
  assert.throws(() => task({ action: "wait", arguments: { seconds: 30 } }), /1 to 15 seconds/i);
});


test("network diagnostics expose local addressing only after explicit approval", () => {
  const result = task({ action: "get_network_status", arguments: {} });
  assert.equal(result.approval_required, true);
  assert.equal(result.status, "awaiting_approval");
});


test("audio diagnostics, speaker test and media controls require approval", () => {
  for (const [action, args] of [
    ["get_audio_status", {}],
    ["test_speaker", {}],
    ["media_control", { command: "play_pause" }]
  ]) {
    const result = task({ action, arguments: args });
    assert.equal(result.approval_required, true, action);
    assert.equal(result.status, "awaiting_approval", action);
  }
  assert.throws(() => task({ action: "media_control", arguments: { command: "shutdown" } }), /media command/i);
});
