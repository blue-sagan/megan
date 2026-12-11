import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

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
