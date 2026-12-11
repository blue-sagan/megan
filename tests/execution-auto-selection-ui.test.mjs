import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseWindowsTaskPlan } from "../megan-command-center/src/data/taskModes.js";

const source = await readFile(new URL("../megan-command-center/src/components/ExecutionCenter.tsx", import.meta.url), "utf8");
const appSource = await readFile(new URL("../megan-command-center/src/App.tsx", import.meta.url), "utf8");
const taskModesSource = await readFile(new URL("../megan-command-center/src/data/taskModes.js", import.meta.url), "utf8");

test("cloud task creation delegates to Megan's automatic agent tool discovery", () => {
  assert.match(source, /onRunMission/);
  assert.match(source, /Megan automatically discovers connected apps and selects the tools required/);
  assert.match(source, /await onRunMission\(/);
});

test("cloud task creation does not require a manually selected Composio account or tool slug", () => {
  assert.doesNotMatch(source, /Select a Composio account and enter a tool slug/);
  assert.doesNotMatch(source, /setComposioAccount/);
  assert.doesNotMatch(source, /setComposioTool/);
  assert.doesNotMatch(source, /Composio tool slug/);
});


test("Windows PC mode prefers a structured allow-listed desktop action before PowerShell", () => {
  assert.match(taskModesSource, /discover_applications/);
  assert.match(taskModesSource, /list_windows/);
  assert.match(taskModesSource, /open_app/);
  assert.match(taskModesSource, /type_text_in_window/);
  assert.match(taskModesSource, /JSON/);
});

test("Windows PC chat dispatches supported action plans through the approval-aware device queue", () => {
  assert.match(appSource, /parseWindowsTaskPlan/);
  assert.match(appSource, /approval_required:\s*false/);
  assert.match(appSource, /mode:\s*'autonomous'/);
  assert.match(appSource, /\/api\/executions/);
});


test("Windows PC task parser accepts only supported native actions and reviewed PowerShell plans", () => {
  const fence = String.fromCharCode(96).repeat(3);
  assert.deepEqual(parseWindowsTaskPlan(fence + 'json\n{"action":"open_app","arguments":{"application":"Spotify"}}\n' + fence), {
    action: "open_app",
    arguments: { application: "Spotify" }
  });
  assert.deepEqual(parseWindowsTaskPlan(fence + 'powershell\nStart-Process notepad.exe\n' + fence), {
    action: "run_powershell",
    arguments: { script: "Start-Process notepad.exe" }
  });
  assert.equal(parseWindowsTaskPlan(fence + 'json\n{"action":"run_shell","arguments":{"command":"whoami"}}\n' + fence), null);
  assert.equal(parseWindowsTaskPlan(fence + 'json\nnot valid json\n' + fence), null);
  assert.equal(parseWindowsTaskPlan("No structured desktop task."), null);
});


test("Windows PC task plans accept safe desktop interaction and screenshot actions", () => {
  const fence = String.fromCharCode(96).repeat(3);
  for (const action of ["capture_screen", "click_screen", "press_key", "scroll_screen", "set_window_state", "close_window", "get_clipboard", "set_clipboard", "desktop_sequence", "wait"]) {
    const plan = parseWindowsTaskPlan(fence + 'json' + String.fromCharCode(10) + JSON.stringify({action,arguments:{}}) + String.fromCharCode(10) + fence);
    assert.equal(plan?.action, action);
  }
});

test("execution center previews private screenshots and can attach them to the vision chat flow", () => {
  assert.match(source, /MEGAN_SCREENSHOT_V1/);
  assert.match(source, /onAttachScreenshot/);
  assert.match(source, /Ask Megan about this screen/);
});


test("screenshot vision handoff preserves the virtual-screen coordinate transform", () => {
  assert.match(source, /MEGAN_SCREENSHOT_V1/);
  assert.match(source, /virtual_screen/);
  assert.match(appSource, /desktop_x = left \+ round\(image_x/);
  assert.match(appSource, /desktop_y = top \+ round\(image_y/);
});


test("captured screen can be attached either to ordinary vision chat or a PC task with coordinate mapping", () => {
  assert.match(source, /Use screenshot for a PC task/);
  assert.match(source, /onAttachScreenshot/);
  assert.match(source, /,'pc'\)/);
  assert.match(appSource, /mode === 'pc'/);
  assert.match(appSource, /setSelectedTaskMode\(mode\)/);
  assert.match(appSource, /My desktop task:/);
});


test("Windows task routing and Execution Center expose approval-gated network diagnostics", () => {
  assert.match(taskModesSource, /get_network_status/);
  assert.match(source, /get_network_status/);
});


test("Windows PC routing and Execution Center include approved audio and media controls", () => {
  assert.match(taskModesSource, /get_audio_status/);
  assert.match(taskModesSource, /test_speaker/);
  assert.match(taskModesSource, /media_control/);
  assert.match(source, /get_audio_status/);
  assert.match(source, /test_speaker/);
  assert.match(source, /media_control/);
});
