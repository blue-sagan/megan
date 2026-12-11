import test from "node:test";
import assert from "node:assert/strict";
import { buildTaskPrompt, CHAT_TASK_MODES } from "./taskModes.js";

test("ordinary chat prompts are passed through unchanged", () => {
  assert.equal(buildTaskPrompt("chat", "Hello Megan"), "Hello Megan");
});

test("connected-app tasks explicitly request the signed-in connected-app tools and approval for writes", () => {
  const prompt = buildTaskPrompt("apps", "Find my latest invoice");
  assert.match(prompt, /connected apps/i);
  assert.match(prompt, /approval before external changes/i);
  assert.ok(prompt.endsWith("Find my latest invoice"));
});

test("Windows PC mode requests direct desktop execution instead of a script to run manually", () => {
  const prompt = buildTaskPrompt("pc", "Organize my Downloads folder");
  assert.match(prompt, /directly on my enrolled Windows PC/i);
  assert.match(prompt, /Do not return a script/i);
  assert.match(prompt, /sensitive actions will pause for my approval/i);
  assert.ok(prompt.endsWith("Organize my Downloads folder"));
});

test("research and coding buttons select distinct task instructions", () => {
  assert.match(buildTaskPrompt("research", "Compare providers"), /reliable sources/i);
  assert.match(buildTaskPrompt("coding", "Fix the bug"), /software engineering task/i);
});

test("unknown task modes safely fall back to ordinary chat", () => {
  assert.equal(buildTaskPrompt("unknown", "Hello"), "Hello");
  assert.deepEqual(CHAT_TASK_MODES.map(mode => mode.id), ["chat", "apps", "pc", "research", "coding", "create"]);
});
