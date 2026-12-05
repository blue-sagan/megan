import assert from "node:assert/strict";
import { test } from "node:test";
import { validateWorkflowPlan, runBoundedWorkflow } from "../src/workflow-engine.js";

const validPlan = {
  title: "Research and prepare",
  steps: [
    { kind: "research_web", summary: "Research the topic", details: "Find reliable sources." },
    { kind: "draft_reply", summary: "Draft a concise reply", details: "Use the research findings." }
  ]
};

test("accepts a bounded plan containing only supported preparation steps", () => {
  assert.deepEqual(validateWorkflowPlan(validPlan), { valid: true, reason: null });
});

test("rejects plans that include external side effects or unknown step types", () => {
  for (const kind of ["send_message", "send_whatsapp_message", "purchase_item", "publish_post", "run_command", "delete_file", "unknown"]) {
    const result = validateWorkflowPlan({ ...validPlan, steps: [{ kind, summary: "Unsafe step", details: "" }] });
    assert.equal(result.valid, false, kind);
  }
});

test("rejects empty, oversized, malformed, or excessive plans", () => {
  assert.equal(validateWorkflowPlan({ title: "x", steps: [] }).valid, false);
  assert.equal(validateWorkflowPlan({ title: "x", steps: Array(6).fill(validPlan.steps[0]) }).valid, false);
  assert.equal(validateWorkflowPlan({ title: "x", steps: [{ ...validPlan.steps[0], summary: "x".repeat(161) }] }).valid, false);
  assert.equal(validateWorkflowPlan(null).valid, false);
});

test("plans and executes safe preparation steps sequentially using the tenant provider", async () => {
  const calls = [];
  const planResponse = JSON.stringify(validPlan);
  const result = await runBoundedWorkflow({
    request: "Research the topic and draft a reply.",
    infer: async input => {
      calls.push({ phase: "plan", input });
      return { output: { response: planResponse }, model: "tenant-model" };
    },
    fetchImpl: async () => new Response(
      '<a class="result__a" href="https://example.com/source">Source</a><a class="result__snippet">Grounded evidence.</a>',
      { status: 200 }
    ),
    stepInfer: async input => {
      const text = input.messages.at(-1).content;
      calls.push({ phase: "step", text });
      return { output: { response: "Prepared: " + text.slice(0, 60) }, model: "tenant-model" };
    }
  });
  assert.equal(result.status, "completed");
  assert.equal(result.steps.length, 2);
  assert.deepEqual(calls.map(call => call.phase), ["plan", "step", "step"]);
  assert.equal(result.steps[0].status, "completed");
  assert.equal(result.steps[1].status, "completed");
});

test("does not execute any step when the generated plan contains an unsafe action", async () => {
  let executed = false;
  await assert.rejects(() => runBoundedWorkflow({
    request: "Do something",
    infer: async () => ({
      output: { response: JSON.stringify({ title: "Unsafe", steps: [{ kind: "send_message", summary: "Send email", details: "" }] }) }
    }),
    stepInfer: async () => { executed = true; return { output: { response: "sent" } }; }
  }), /unsafe|unsupported|not allowed/i);
  assert.equal(executed, false);
});

test("stops at the first failed step and never claims later steps completed", async () => {
  const result = await runBoundedWorkflow({
    request: "Research then draft",
    infer: async () => ({ output: { response: JSON.stringify(validPlan) } }),
    fetchImpl: async () => new Response("<html>no search results</html>", { status: 200 }),
    stepInfer: async () => ({ output: { response: "draft" } })
  });
  assert.equal(result.status, "failed");
  assert.equal(result.steps.length, 1);
  assert.equal(result.steps[0].status, "failed");
});
