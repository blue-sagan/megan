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
  assert.throws(() => task({ arguments: { script: "  " } }), /script is required|script between 1 and 12000/i);
});

test("PowerShell device tasks reject oversized scripts", () => {
  assert.throws(() => task({ arguments: { script: "x".repeat(12001) } }), /exceeds 12000 characters/i);
});

test("PowerShell device tasks reject UAC elevation and destructive disk commands", () => {
  assert.throws(() => task({ arguments: { script: 'Start-Process powershell -Verb RunAs' } }), /Administrator elevation is blocked/i);
  assert.throws(() => task({ arguments: { script: 'diskpart' } }), /Destructive disk or boot operations are blocked/i);
});

test("PowerShell device tasks reject security-control tampering", () => {
  assert.throws(() => task({ arguments: { script: 'Set-MpPreference -DisableRealtimeMonitoring $true' } }),
    /Security-control changes are blocked/i);
});

test("ordinary read-only device diagnostics run automatically in autonomous mode", () => {
  const result = task({ action: "get_system_info", arguments: {} });
  assert.equal(result.approval_required, false);
  assert.equal(result.status, "queued");
});

test("routine desktop actions such as launching an app and screenshotting need no approval", () => {
  for (const [action, args] of [
    ["launch_app", { application: "chrome.exe" }],
    ["screenshot", {}],
    ["media_control", { command: "play" }],
    ["write_text_file", { relative_path: "Desktop/note.md", content: "hello" }],
    ["search_files", { query: "invoice" }]
  ]) {
    const result = task({ action, arguments: args });
    assert.equal(result.approval_required, false, action + " should run automatically");
    assert.equal(result.status, "queued");
  }
});

test("sensitive desktop actions are gated behind one approval", () => {
  for (const [action, args] of [
    ["install_application", { package_id: "Notion.Notion" }],
    ["delete_file", { relative_path: "Downloads/old.zip" }],
    ["write_text_file", { relative_path: "Desktop/note.md", content: "x", overwrite: true }],
    ["change_setting", { setting: "volume", value: "20" }],
    ["run_powershell", { script: "Get-Date" }]
  ]) {
    const result = task({ action, arguments: args });
    assert.equal(result.approval_required, true, action + " must require approval");
    assert.equal(result.status, "awaiting_approval");
  }
});

test("supervised mode still requires approval for every desktop action", () => {
  const result = task({ action: "screenshot", arguments: {}, mode: "supervised" });
  assert.equal(result.approval_required, true);
});
