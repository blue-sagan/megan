import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  SPECIALISTS,
  resolveSpecialist,
  specialistInstruction,
  buildSpecialistContext,
  evaluateSpecialistOutput
} from "../src/agent/specialists.js";

test("specialist registry exposes bounded, task-specific roles without creating a second agent runtime", () => {
  assert.ok(SPECIALISTS.researcher);
  assert.ok(SPECIALISTS.developer);
  assert.ok(SPECIALISTS.knowledge_curator);
  assert.ok(SPECIALISTS.visual_analyst);
  assert.ok(SPECIALISTS.voice_specialist);
  assert.ok(SPECIALISTS.desktop_operator);
  assert.ok(SPECIALISTS.strategist);
  assert.equal(SPECIALISTS.developer.profile, "coding");
});

test("specialist routing recognises research, code, desktop, visual, audio and knowledge work", () => {
  assert.equal(resolveSpecialist("auto", { title: "Research current AI frameworks", toolHint: "MEGAN_WEB_SEARCH" }), "researcher");
  assert.equal(resolveSpecialist("auto", { title: "Fix TypeScript tests" }), "developer");
  assert.equal(resolveSpecialist("auto", { title: "Move a window on my Windows desktop", toolHint: "run_desktop_task" }), "desktop_operator");
  assert.equal(resolveSpecialist("auto", { title: "Take a screenshot on my Windows PC", toolHint: "run_desktop_task" }), "desktop_operator");
  assert.equal(resolveSpecialist("auto", { title: "Understand this screenshot", assignedProfile: "vision" }), "visual_analyst");
  assert.equal(resolveSpecialist("auto", { title: "Transcribe this audio recording" }), "voice_specialist");
  assert.equal(resolveSpecialist("auto", { title: "Search my knowledge base documents" }), "knowledge_curator");
  assert.equal(resolveSpecialist("unknown-role", { title: "Plan an ambiguous mission" }), "strategist");
});

test("specialist instruction is bounded and includes source/evidence expectations", () => {
  const instruction = specialistInstruction("researcher");
  assert.match(instruction, /sources/i);
  assert.match(instruction, /uncertainty/i);
  assert.ok(instruction.length <= 1800);
});

test("specialist context bounds prior outputs and never accepts non-array step history", () => {
  const context = buildSpecialistContext("developer", {
    goal: "Fix the application",
    completedSteps: [{ title: "Read code", output: "x".repeat(9000) }, null]
  });
  assert.equal(context.specialist, "developer");
  assert.ok(context.completedSteps[0].output.length <= 1200);
  assert.equal(context.completedSteps.length, 1);
});

test("specialist evaluator rejects empty and explicit error outputs but accepts verifiable evidence", () => {
  assert.equal(evaluateSpecialistOutput({ ok: true, data: "" }).ok, false);
  assert.equal(evaluateSpecialistOutput({ ok: false, error: "provider failed" }).ok, false);
  assert.equal(evaluateSpecialistOutput({ ok: true, data: { files_changed: 2, tests_passed: true } }).ok, true);
});

test("Worker planner assigns specialist roles and execution prompts apply their bounded instructions", async () => {
  const worker = await readFile(new URL("../worker.js", import.meta.url), "utf8");
  assert.match(worker, /specialist\\":\\\"strategist\\|researcher\\|developer/);
  assert.match(worker, /Assign the best-fit specialist to every step/);
  assert.ok(worker.includes("specialistInstruction(step.specialist)"));
  assert.match(worker, /SPECIALIST CONTEXT:/);
});
