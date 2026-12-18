import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateExecutionPlan, configuredMaxSteps, MAX_AGENT_PLAN_STEPS } from "../src/agent/orchestrator.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const migration = readFileSync(join(root, "supabase/migrations/20261218200000_megan_agent_run_step_capacity.sql"), "utf8");
const runApi = readFileSync(join(root, "src/agent/runApi.js"), "utf8");
const worker = readFileSync(join(root, "worker.js"), "utf8");
const wrangler = readFileSync(join(root, "wrangler.toml"), "utf8");

test("agent plan hard ceiling is 128 while the default remains eight", () => {
  assert.equal(MAX_AGENT_PLAN_STEPS, 128);
  const defaultPlan = { steps: Array.from({ length: 8 }, (_, index) => ({
    id: "default-" + index, title: "Default step " + index, assignedProfile: "fast"
  })) };
  assert.equal(validateExecutionPlan(defaultPlan).steps.length, 8);
  const overDefault = { steps: Array.from({ length: 9 }, (_, index) => ({
    id: "default-over-" + index, title: "Default step " + index, assignedProfile: "fast"
  })) };
  assert.throws(() => validateExecutionPlan(overDefault), /maximum of 8 steps/);
});

test("agent plan accepts configured ceilings and enforces the platform hard limit", () => {
  const twelve = { steps: Array.from({ length: 12 }, (_, index) => ({
    id: "twelve-" + index, title: "Step " + index, assignedProfile: "reasoning"
  })) };
  assert.equal(validateExecutionPlan(twelve, 12).steps.length, 12);
  assert.throws(() => validateExecutionPlan(twelve, 11), /maximum of 11 steps/);
  const tooMany = { steps: Array.from({ length: 129 }, (_, index) => ({
    id: "too-many-" + index, title: "Step " + index, assignedProfile: "fast"
  })) };
  assert.throws(() => validateExecutionPlan(tooMany, 129), /maximum of 128 steps/);
});

test("agent run API reads the configured ceiling and bounds persisted step indexes", () => {
  assert.ok(runApi.includes("configuredMaxSteps"));
  assert.ok(runApi.includes("latestRunSteps(stepRows, maxSteps)"));
  assert.ok(runApi.includes("Math.min(maxSteps - 1"));
  assert.ok(runApi.includes("maxIterations: maxSteps"));
  assert.ok(runApi.includes("limit=512"));
});

test("planner prompt and scheduled routines honor the same configured ceiling", () => {
  assert.ok(worker.includes("context?.maxSteps"));
  assert.ok(worker.includes("maxIterations: maxSteps"));
  assert.ok(worker.includes("Math.min(maxSteps - 1"));
  assert.match(wrangler, /AGENT_MAX_STEPS = "8"/);
});

test("migration widens only the agent step index check and remains additive", () => {
  assert.ok(migration.toLowerCase().includes("alter table public.agent_steps"));
  assert.ok(migration.toLowerCase().includes("drop constraint if exists agent_steps_step_index_check"));
  assert.ok(migration.toLowerCase().includes("check (step_index between 0 and 127)"));
  assert.doesNotMatch(migration, /drop table|delete from|truncate/i);
});


test("configured step ceiling defaults safely and clamps invalid or excessive values", () => {
  assert.equal(configuredMaxSteps({}), 8);
  assert.equal(configuredMaxSteps({ AGENT_MAX_STEPS: "12" }), 12);
  assert.equal(configuredMaxSteps({ AGENT_MAX_STEPS: "0" }), 8);
  assert.equal(configuredMaxSteps({ AGENT_MAX_STEPS: "-4" }), 8);
  assert.equal(configuredMaxSteps({ AGENT_MAX_STEPS: "129" }), 128);
});
