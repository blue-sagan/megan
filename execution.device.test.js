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

test("arbitrary PowerShell device tasks are rejected before they can be queued", () => {
  assert.throws(() => task(), /not part of Megan.s capability catalogue/i);
});

test("ordinary read-only device diagnostics run automatically in autonomous mode", () => {
  const result = task({ action: "get_system_info", arguments: {} });
  assert.equal(result.approval_required, false);
  assert.equal(result.status, "queued");
});

test("routine desktop actions such as launching an app and screenshotting need no approval", () => {
  for (const [action, args] of [
    ["launch_app", { application: "chrome.exe" }],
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
    ["screenshot", {}],
  ]) {
    const result = task({ action, arguments: args });
    assert.equal(result.approval_required, true, action + " must require approval");
    assert.equal(result.status, "awaiting_approval");
  }
});

test("supervised mode still requires approval for every desktop action", () => {
  const result = task({ action: "screenshot", arguments: {}, mode: "supervised" });
  assert.equal(result.approval_required, true);
  assert.equal(result.status, "awaiting_approval");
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


test("autonomous screenshot execution is queued for approval instead of immediate capture", () => {
  const result = task({ action: "screenshot", arguments: {}, mode: "autonomous" });
  assert.equal(result.approval_required, true);
  assert.equal(result.status, "awaiting_approval");
});
