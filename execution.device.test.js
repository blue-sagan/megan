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
  assert.throws(() => task({ action: "type_text_in_window", arguments: { expected_title: "Spotify", text: "Hello" } }), /valid numeric process ID/i);
  assert.throws(() => task({ action: "type_text_in_window", arguments: { process_id: 1234, text: "Hello" } }), /window title/i);
  assert.throws(() => task({ action: "type_text_in_window", arguments: { process_id: 1234, expected_title: "Spotify", text: "" } }), /text/i);
});


test("typing can select one visible window by its title when a process ID is not known", () => {
  const result = task({
    action: "type_text_in_window",
    arguments: { expected_title: "Spotify", text: "Search for jazz" }
  });
  assert.equal(result.approval_required, true);
  assert.equal(result.status, "awaiting_approval");
  assert.throws(() => task({
    action: "type_text_in_window",
    arguments: { process_id: "1234", expected_title: "Spotify", text: "Hello" }
  }), /process ID/i);
});


test("typing can select one visible window by its title when a process ID is not known", () => {
  const result = task({
    action: "type_text_in_window",
    arguments: { expected_title: "Spotify", text: "Search for jazz" }
  });
  assert.equal(result.approval_required, true);
  assert.equal(result.status, "awaiting_approval");
  assert.throws(() => task({
    action: "type_text_in_window",
    arguments: { process_id: "1234", expected_title: "Spotify", text: "Hello" }
  }), /process ID/i);
});
