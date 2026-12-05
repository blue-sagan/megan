import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeExecutionMode, classifyPcControlAction, PC_CONTROL_ACTIONS } from "../src/execution-mode.js";

test("execution mode defaults safely to Work Mode and normalizes X-Mode", () => {
  for (const invalid of [undefined, null, "", "unknown", 42]) assert.equal(normalizeExecutionMode(invalid), "work");
  assert.equal(normalizeExecutionMode("X-Mode"), "x");
  assert.equal(normalizeExecutionMode("x"), "x");
});

test("routine PC actions are automatic only in X-Mode and approval-gated in Work Mode", () => {
  for (const kind of PC_CONTROL_ACTIONS.filter(kind => kind !== "delete_file" && kind !== "close_window")) {
    assert.equal(classifyPcControlAction("x", kind), "auto", kind);
    assert.equal(classifyPcControlAction("work", kind), "requires_approval", kind);
  }
});

test("destructive and privileged actions always require approval", () => {
  for (const kind of ["delete_file", "close_window"]) {
    assert.equal(classifyPcControlAction("x", kind), "requires_approval", kind);
    assert.equal(classifyPcControlAction("work", kind), "requires_approval", kind);
  }
});

test("unknown shell and financial actions are blocked in every mode", () => {
  for (const mode of ["x", "work"]) {
    assert.equal(classifyPcControlAction(mode, "run_command"), "blocked");
    assert.equal(classifyPcControlAction(mode, "transfer_money"), "blocked");
  }
});
