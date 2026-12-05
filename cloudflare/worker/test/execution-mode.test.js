import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizeExecutionMode,
  classifyPcControlAction,
  PC_CONTROL_ACTIONS
} from "../src/execution-mode.js";

test("unknown or missing execution modes fail closed to Work Mode", () => {
  for (const value of [undefined, null, "", "admin", "X-mode ", 42]) {
    assert.equal(normalizeExecutionMode(value), "work");
  }
});

test("X-Mode allows routine paired-PC operations to execute without cloud approval", () => {
  for (const kind of PC_CONTROL_ACTIONS) {
    assert.equal(classifyPcControlAction("x", kind), "auto", kind);
  }
});

test("Work Mode requires approval for every PC-control operation", () => {
  for (const kind of PC_CONTROL_ACTIONS) {
    assert.equal(classifyPcControlAction("work", kind), "requires_approval", kind);
  }
});

test("X-Mode still requires approval for destructive or privileged operations", () => {
  for (const kind of ["delete_file", "overwrite_file", "install_software", "change_system_settings", "shutdown_pc"]) {
    assert.equal(classifyPcControlAction("x", kind), "requires_approval", kind);
  }
});

test("unknown PC-control actions are blocked in every mode", () => {
  for (const mode of ["x", "work"]) {
    assert.equal(classifyPcControlAction(mode, "run_arbitrary_shell"), "blocked");
    assert.equal(classifyPcControlAction(mode, "transfer_money"), "blocked");
  }
});
