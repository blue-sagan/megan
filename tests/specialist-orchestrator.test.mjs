import test from "node:test";
import assert from "node:assert/strict";
import { validateExecutionPlan, runPlanActObserveVerify } from "../src/agent/orchestrator.js";

test("plan validation assigns bounded specialist roles and uses specialist model profiles when omitted", () => {
  const plan = validateExecutionPlan({ steps: [
    { id: "research", title: "Research the current market", toolHint: "MEGAN_WEB_SEARCH" },
    { id: "code", title: "Fix the TypeScript test suite" },
    { id: "desktop", title: "Move a window on the Windows desktop", toolHint: "run_desktop_task" },
    { id: "vision", title: "Understand the screenshot", assignedProfile: "vision" }
  ] });
  assert.deepEqual(plan.steps.map(step => step.specialist), ["researcher", "developer", "desktop_operator", "visual_analyst"]);
  assert.deepEqual(plan.steps.map(step => step.assignedProfile), ["reasoning", "coding", "fast", "vision"]);
});

test("orchestrator exposes specialist context before executing each step", async () => {
  let received;
  const events = [];
  const result = await runPlanActObserveVerify({
    goal: "Research a question",
    plan: { steps: [{ id: "research", title: "Research current AI frameworks", toolHint: "MEGAN_WEB_SEARCH" }] },
    executeStep: async (step, context) => {
      received = { specialist: step.specialist, specialistContext: context.specialistContext };
      return { ok: true, data: "A verified research result." };
    },
    emit: event => events.push(event)
  });
  assert.equal(result.status, "completed");
  assert.equal(received.specialist, "researcher");
  assert.equal(received.specialistContext.specialist, "researcher");
  assert.ok(events.some(event => event.type === "agent_specialist" && event.specialist === "researcher"));
});
