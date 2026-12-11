import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseWindowsTaskPlan } from "../megan-command-center/src/data/taskModes.js";

const source = await readFile(new URL("../megan-command-center/src/components/ExecutionCenter.tsx", import.meta.url), "utf8");
const appSource = await readFile(new URL("../megan-command-center/src/App.tsx", import.meta.url), "utf8");
const taskModesSource = await readFile(new URL("../megan-command-center/src/data/taskModes.js", import.meta.url), "utf8");
const readmeSource = await readFile(new URL("../README.md", import.meta.url), "utf8");
const executionDocsSource = await readFile(new URL("../docs/execution-engine.md", import.meta.url), "utf8");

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


test("Windows PC mode prefers structured allow-listed desktop actions with no arbitrary shell path", () => {
  assert.match(taskModesSource, /discover_applications/);
  assert.match(taskModesSource, /list_windows/);
  assert.match(taskModesSource, /open_app/);
  assert.match(taskModesSource, /type_text_in_window/);
  assert.match(taskModesSource, /JSON/);
  assert.doesNotMatch(taskModesSource, /run_powershell|powershellMatch/i);
});

test("Windows PC task parser accepts only native JSON actions and rejects PowerShell scripts", () => {
  const fence = String.fromCharCode(96).repeat(3);
  assert.deepEqual(parseWindowsTaskPlan(fence + 'json\\n{"action":"open_app","arguments":{"application":"Spotify"}}\\n' + fence), {
    action: "open_app",
    arguments: { application: "Spotify" }
  });
  assert.equal(parseWindowsTaskPlan(fence + 'powershell\\nStart-Process notepad.exe\\n' + fence), null);
  assert.equal(parseWindowsTaskPlan(fence + 'json\\n{"action":"run_shell","arguments":{"command":"whoami"}}\\n' + fence), null);
  assert.equal(parseWindowsTaskPlan(fence + 'json\\nnot valid json\\n' + fence), null);
  assert.equal(parseWindowsTaskPlan("No structured desktop task."), null);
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


test("Execution Center describes screenshot approval and offers no remote PowerShell control", () => {
  assert.match(source, /approval[^<]{0,100}screenshot|screenshot[^<]{0,100}approval/i);
  assert.doesNotMatch(source, /value="run_powershell"|j\.action==='run_powershell'/);
  assert.doesNotMatch(appSource, /run_powershell|reviewable PowerShell task/i);
});


test("desktop documentation matches the sensitive screenshot and no-remote-shell policy", () => {
  assert.match(readmeSource, /Capture a screenshot[^\n]*One explicit approval/i);
  assert.match(readmeSource, /Arbitrary model-supplied PowerShell scripts are not accepted/i);
  assert.match(readmeSource, /Installation is temporarily paused/i);
  assert.doesNotMatch(readmeSource, /\| Routine \|[^\n]*screenshots/i);
  assert.doesNotMatch(executionDocsSource, /run_powershell/i);
  assert.doesNotMatch(executionDocsSource, /Routine[^\n]*screenshots/i);
  assert.match(executionDocsSource, /screenshot capture/i);
  assert.match(executionDocsSource, /Installation is paused while Microsoft Defender review is pending/i);
});
