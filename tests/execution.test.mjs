import test from "node:test";
import assert from "node:assert/strict";
import { validateExecutionInput, canTransitionExecution, SAFE_ACTIONS } from "../execution.js";

test("device task defaults to supervised approval", () => {
  const task = validateExecutionInput({ title: "Research", instructions: "Compare options.", target: "device", action: "get_system_info" });
  assert.equal(task.target, "device");
  assert.equal(task.mode, "supervised");
  assert.equal(task.status, "awaiting_approval");
  assert.equal(task.approval_required, true);
});

test("autonomous device task can be queued when explicitly approval-free and action is allow-listed", () => {
  const task = validateExecutionInput({
    title: "Check disk", instructions: "Report disk usage", target: "device",
    mode: "autonomous", approval_required: false, action: "get_disk_usage"
  });
  assert.equal(task.status, "queued");
  assert.equal(task.approval_required, false);
  assert.equal(SAFE_ACTIONS.has(task.action), true);
});

test("rejects arbitrary device shell actions", () => {
  assert.throws(() => validateExecutionInput({
    title: "Run command", instructions: "run arbitrary code", target: "device",
    mode: "x", action: "run_powershell"
  }), /approved device catalogue/);
});

test("scheduled tasks must be valid and in the future", () => {
  assert.throws(() => validateExecutionInput({
    title: "Later", instructions: "Do it", schedule_at: "not-a-date"
  }), /valid future date/);
});

test("execution state machine rejects terminal-state resurrection except explicit retry path", () => {
  assert.equal(canTransitionExecution("queued", "running"), true);
  assert.equal(canTransitionExecution("completed", "queued"), false);
  assert.equal(canTransitionExecution("running", "completed"), true);
  assert.equal(canTransitionExecution("awaiting_approval", "queued"), true);
});

test("scheduled approval remains required when task reaches its scheduled time", () => {
  const task = validateExecutionInput({ title: "Later", instructions: "Run report", target: "device", action: "get_system_info", mode: "supervised", schedule_at: new Date(Date.now() + 60000).toISOString() });
  assert.equal(task.status, "scheduled");
  assert.equal(task.approval_required, true);
});

test("cloud jobs accept only MCP and Composio adapters", () => {
  assert.throws(() => validateExecutionInput({ title: "Bad", instructions: "Run", target: "cloud", action: "shell" }), /MCP or Composio/);
  const task = validateExecutionInput({ title: "Tool call", instructions: "Run tool", target: "cloud", mode: "autonomous", approval_required: false, action: "mcp_tool", arguments: { server_id: "00000000-0000-4000-8000-000000000001", tool_name: "search" } });
  assert.equal(task.status, "queued");
});

test("device tasks cannot be queued without an approved action", () => {
  assert.throws(() => validateExecutionInput({ title: "Missing action", instructions: "Run", target: "device" }), /Select an action/);
});

test("Composio cloud jobs use the user's session without requiring an unsupported account selector", () => {
  const task = validateExecutionInput({
    title: "Read my calendar",
    instructions: "Find my next meeting",
    target: "cloud",
    mode: "autonomous",
    approval_required: false,
    action: "composio_tool",
    arguments: {
      tool_slug: "GOOGLECALENDAR_LIST_EVENTS",
      tool_arguments: { time_min: "2026-12-11T00:00:00Z" }
    }
  });
  assert.equal(task.status, "queued");
  assert.equal(task.arguments.tool_slug, "GOOGLECALENDAR_LIST_EVENTS");
  assert.equal("connected_account_id" in task.arguments, false);
});

test("Composio cloud jobs reject malformed tool slugs", () => {
  assert.throws(() => validateExecutionInput({
    title: "Bad tool", instructions: "Run it", target: "cloud",
    mode: "autonomous", approval_required: false, action: "composio_tool",
    arguments: { tool_slug: "not a valid slug" }
  }), /valid Composio tool slug/);
});
