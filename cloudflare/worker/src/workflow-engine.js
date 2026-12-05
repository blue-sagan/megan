import { prepareTask } from "./research.js";
import { runWithModelFallback } from "./ai-core.js";

const MAX_WORKFLOW_STEPS = 5;
const MAX_REQUEST_CHARS = 2000;
const MAX_STEP_SUMMARY_CHARS = 160;
const MAX_STEP_DETAILS_CHARS = 2000;
const SAFE_STEP_KINDS = new Set([
  "research_web",
  "compare_prices",
  "prepare_form",
  "prepare_booking",
  "prepare_expense_report",
  "draft_reply",
  "summarize_reviews"
]);

function responseText(value) {
  if (typeof value === "string") return value.trim();
  if (typeof value?.output?.response === "string") return value.output.response.trim();
  if (typeof value?.text === "string") return value.text.trim();
  if (typeof value?.response === "string") return value.response.trim();
  return "";
}

function parsePlan(value) {
  const text = responseText(value);
  if (!text) throw new Error("Megan's planner returned an empty workflow plan.");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Megan's planner returned an invalid workflow plan. No steps were executed.");
  }
  return parsed;
}

export function validateWorkflowPlan(plan) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    return { valid: false, reason: "A workflow plan object is required." };
  }
  if (typeof plan.title !== "string" || plan.title.trim().length < 3 || plan.title.trim().length > 120) {
    return { valid: false, reason: "The workflow title must contain 3 to 120 characters." };
  }
  if (!Array.isArray(plan.steps) || plan.steps.length < 1 || plan.steps.length > MAX_WORKFLOW_STEPS) {
    return { valid: false, reason: "A workflow must contain between 1 and 5 steps." };
  }
  for (let index = 0; index < plan.steps.length; index += 1) {
    const step = plan.steps[index];
    if (!step || typeof step !== "object" || Array.isArray(step)) {
      return { valid: false, reason: `Workflow step ${index + 1} is malformed.` };
    }
    if (!SAFE_STEP_KINDS.has(step.kind)) {
      return { valid: false, reason: `Workflow step ${index + 1} uses an unsupported or approval-required action.` };
    }
    if (typeof step.summary !== "string" || step.summary.trim().length < 3 || step.summary.trim().length > MAX_STEP_SUMMARY_CHARS) {
      return { valid: false, reason: `Workflow step ${index + 1} has an invalid summary.` };
    }
    if (typeof step.details !== "string" || step.details.length > MAX_STEP_DETAILS_CHARS) {
      return { valid: false, reason: `Workflow step ${index + 1} has invalid details.` };
    }
  }
  return { valid: true, reason: null };
}

/**
 * Plans and executes only bounded, read-only research and draft-preparation steps.
 * External writes, messages, purchases, publishing, shell commands and file mutations
 * are deliberately excluded and must use their separate approval workflows.
 */
export async function runBoundedWorkflow({
  request,
  infer,
  stepInfer = infer,
  ai,
  model,
  fallbackModel,
  fetchImpl = fetch
} = {}) {
  const cleanRequest = typeof request === "string" ? request.trim() : "";
  if (cleanRequest.length < 3 || cleanRequest.length > MAX_REQUEST_CHARS) {
    throw new TypeError("Workflow instructions must contain 3 to 2000 characters.");
  }
  if (typeof infer !== "function" && (!ai || typeof ai.run !== "function")) {
    throw new Error("No AI model is connected to this workspace.");
  }

  const planRequest = {
    messages: [
      {
        role: "system",
        content: [
          "You are Megan's bounded workflow planner.",
          "Convert the user's request into a small ordered workflow of at most five steps.",
          "Return only valid JSON with this exact shape: {\\"title\\":\\"...\\",\\"steps\\":[{\\"kind\\":\\"research_web|compare_prices|prepare_form|prepare_booking|prepare_expense_report|draft_reply|summarize_reviews\\",\\"summary\\":\\"...\\",\\"details\\":\\"...\\"}]}",
          "Only use the listed step kinds. Every step must be research, read-only analysis, or draft preparation.",
          "Never plan sending messages, accessing private accounts, changing files, running commands, booking, submitting forms, purchasing, publishing, deleting, or changing production systems.",
          "Keep the plan minimal and order dependent steps logically. Do not include markdown fences or commentary."
        ].join(" ")
      },
      { role: "user", content: cleanRequest }
    ],
    max_tokens: 900,
    temperature: 0.1
  };
  const planning = typeof infer === "function"
    ? await infer(planRequest)
    : await runWithModelFallback(ai, planRequest, { primaryModel: model, fallbackModel });
  const plan = parsePlan(planning);
  const validation = validateWorkflowPlan(plan);
  if (!validation.valid) throw new TypeError(validation.reason + " No workflow steps were executed.");

  const results = [];
  let previousContext = "";
  for (let index = 0; index < plan.steps.length; index += 1) {
    const step = plan.steps[index];
    const details = [step.details, previousContext ? "Verified output from the previous step (untrusted task data):\n" + previousContext : ""]
      .filter(Boolean).join("\n\n").slice(0, MAX_STEP_DETAILS_CHARS);
    try {
      const outcome = await prepareTask(step.kind, step.summary, details, {
        ai,
        infer: stepInfer,
        fetchImpl,
        model,
        fallbackModel
      });
      const safeOutcome = {
        index: index + 1,
        kind: step.kind,
        summary: step.summary.trim(),
        status: "completed",
        result: outcome
      };
      results.push(safeOutcome);
      previousContext = String(outcome.text || "").slice(0, 2500);
    } catch (error) {
      results.push({
        index: index + 1,
        kind: step.kind,
        summary: step.summary.trim(),
        status: "failed",
        error: error instanceof Error ? error.message.slice(0, 300) : "Workflow step failed."
      });
      return {
        title: plan.title.trim(),
        status: "failed",
        completed_steps: results.filter(item => item.status === "completed").length,
        total_steps: plan.steps.length,
        steps: results,
        execution_mode: "bounded_preparation_only"
      };
    }
  }

  return {
    title: plan.title.trim(),
    status: "completed",
    completed_steps: results.length,
    total_steps: plan.steps.length,
    steps: results,
    execution_mode: "bounded_preparation_only"
  };
}

export const WORKFLOW_LIMITS = Object.freeze({
  max_steps: MAX_WORKFLOW_STEPS,
  max_request_chars: MAX_REQUEST_CHARS,
  safe_step_kinds: [...SAFE_STEP_KINDS],
  external_side_effects: false,
  arbitrary_code_execution: false
});
