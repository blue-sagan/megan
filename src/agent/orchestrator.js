import { SPECIALISTS, resolveSpecialist, buildSpecialistContext, evaluateSpecialistOutput } from "./specialists.js";

const PROFILES = new Set(["fast", "reasoning", "coding", "vision"]);
export const MAX_AGENT_PLAN_STEPS = 128;

export function configuredMaxSteps(env) {
  const value = Number(env?.AGENT_MAX_STEPS);
  return Number.isFinite(value) && value > 0
    ? Math.max(1, Math.min(MAX_AGENT_PLAN_STEPS, Math.floor(value)))
    : 8;
}
const READ_ACTIONS = /(?:^|[_-])(get|list|search|fetch|read|find|lookup|retrieve|check|describe|view)(?:$|[_-])/i;
const WRITE_ACTIONS = /(?:^|[_-])(send|create|update|delete|post|put|patch|execute|run|upload|publish|invite|schedule|cancel|remove|modify)(?:$|[_-])/i;

function validateToolArguments(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Tool arguments must be a JSON object.");
  const raw = JSON.stringify(value);
  if (raw.length > 12000) throw new Error("Tool arguments exceed the 12 KB review limit.");
  const inspect = (item, depth = 0) => {
    if (depth > 8) throw new Error("Tool arguments are too deeply nested.");
    if (Array.isArray(item)) {
      if (item.length > 100) throw new Error("Tool arguments contain too many values.");
      item.forEach(value => inspect(value, depth + 1));
    } else if (item && typeof item === "object") {
      for (const [key, child] of Object.entries(item)) {
        if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error("Tool arguments contain a forbidden key.");
        inspect(child, depth + 1);
      }
    }
  };
  inspect(value);
  return value;
}

export function validateExecutionPlan(value, maxSteps = 8) {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  if (!Array.isArray(input.steps) || input.steps.length < 1) {
    throw new Error("An execution plan must contain at least one step.");
  }
  const stepLimit = Math.max(1, Math.min(MAX_AGENT_PLAN_STEPS, Math.floor(Number(maxSteps) || 8)));
  if (input.steps.length > stepLimit) {
    throw new Error("An execution plan may contain a maximum of " + stepLimit + " steps.");
  }
  const ids = new Set();
  const steps = input.steps.map((step, index) => {
    const item = step && typeof step === "object" && !Array.isArray(step) ? step : {};
    const id = String(item.id || "step-" + (index + 1)).trim();
    const title = String(item.title || "").trim();
    const hasAssignedProfile = item.assignedProfile !== undefined || item.assigned_profile !== undefined;
    const specialist = resolveSpecialist(item.specialist || "auto", { title, toolHint: item.toolHint, assignedProfile: item.assignedProfile || item.assigned_profile });
    const assignedProfile = String(hasAssignedProfile ? (item.assignedProfile || item.assigned_profile) : SPECIALISTS[specialist].profile).toLowerCase();
    if (!id || id.length > 80 || ids.has(id)) throw new Error("Each plan step needs a unique identifier of at most 80 characters.");
    if (!title || title.length > 240) throw new Error("Each plan step needs a title of 1–240 characters.");
    if (!PROFILES.has(assignedProfile)) throw new Error("The execution plan selected an unsupported model profile.");
    ids.add(id);
    return {
      id,
      title,
      specialist,
      assignedProfile,
      toolHint: typeof item.toolHint === "string" ? item.toolHint.slice(0, 180) : "",
      toolArguments: validateToolArguments(item.toolArguments ?? item.arguments ?? {}),
      stepType: ["plan", "model_call", "tool_call", "code_exec", "memory_write", "reflection"].includes(item.stepType || item.step_type)
        ? (item.stepType || item.step_type)
        : (item.toolHint ? "tool_call" : "model_call")
    };
  });
  return { steps };
}

export function classifyToolMutability(actionName) {
  const name = String(actionName || "").trim();
  if (READ_ACTIONS.test(name)) return "read";
  if (WRITE_ACTIONS.test(name)) return "write";
  return "write";
}

export function requiresToolApproval({ autonomyMode = "copilot", policyMode = "ask_write", actionName = "" } = {}) {
  const mode = ["advisor", "copilot", "autopilot"].includes(autonomyMode) ? autonomyMode : "copilot";
  const policy = ["ask_all", "ask_write", "auto"].includes(policyMode) ? policyMode : "ask_write";
  if (mode === "advisor" || policy === "ask_all") return true;
  const mutability = classifyToolMutability(actionName);
  if (policy === "ask_write" && mutability === "write") return true;
  if (policy === "auto") return mode !== "autopilot";
  return mutability === "write";
}

function isEmptyOutput(result) {
  if (result === null || result === undefined) return true;
  if (typeof result === "string") return !result.trim();
  if (Array.isArray(result)) return result.length === 0;
  if (typeof result === "object") {
    if (result.ok === false || result.error) return true;
    if (Object.prototype.hasOwnProperty.call(result, "data")) return isEmptyOutput(result.data);
    if (Object.prototype.hasOwnProperty.call(result, "output")) return isEmptyOutput(result.output);
  }
  return false;
}

export function encodeSseEvent(event) {
  const type = String(event?.type || "message").replace(/[\r\n]/g, "");
  return "event: " + type + "\ndata: " + JSON.stringify(event) + "\n\n";
}

export async function runPlanActObserveVerify({
  goal,
  plan,
  createPlan,
  executeStep,
  reflectStep = async () => ({ action: "stop" }),
  approvalForStep = async () => ({ required: false }),
  persistRun = async () => {},
  persistStep = async () => {},
  emit = () => {},
  maxIterations = 8,
  startIndex = 0,
  alreadyCompleted = [],
  signal
}) {
  if (typeof executeStep !== "function") throw new TypeError("An execution adapter is required.");
  const runGoal = String(goal || "").trim();
  if (!runGoal) throw new Error("An agent run needs a goal.");
  await persistRun({ status: "planning", goal: runGoal });
  let preparedPlan = plan;
  if (!preparedPlan) {
    if (typeof createPlan !== "function") throw new TypeError("A reasoning-model plan adapter is required.");
    preparedPlan = await createPlan(runGoal);
  }
  const validated = validateExecutionPlan(preparedPlan, maxIterations);
  await persistRun({ status: "running", plan_json: validated });
  emit({ type: "agent_plan", goal: runGoal, plan: validated });

  const completed = Array.isArray(alreadyCompleted) ? alreadyCompleted.slice(0, MAX_AGENT_PLAN_STEPS) : [];
  const firstIndex = Math.max(0, Math.min(validated.steps.length, Math.floor(Number(startIndex) || 0)));
  for (let index = firstIndex; index < validated.steps.length; index += 1) {
    if (signal?.aborted) {
      await persistRun({ status: "cancelled", completed_steps: completed.length });
      return { status: "cancelled", steps: completed };
    }
    const step = validated.steps[index];
    const specialistContext = buildSpecialistContext(step.specialist, { goal: runGoal, completedSteps: completed });
    const startedAt = Date.now();
    emit({ type: "agent_specialist", stepId: step.id, specialist: step.specialist, label: specialistContext.label, profile: step.assignedProfile });
    await persistStep({
      step_index: index, step_type: step.stepType, title: step.title,
      input_json: { specialist: step.specialist, assignedProfile: step.assignedProfile, toolHint: step.toolHint, toolArguments: step.toolArguments },
      status: "running"
    });
    emit({ type: "agent_step", stepId: step.id, stepIndex: index, title: step.title, status: "running" });

    const approval = await approvalForStep(step, { goal: runGoal, stepIndex: index, completedSteps: completed });
    if (approval?.blocked) {
      const reason = String(approval.reason || "This action is outside the current autonomy policy.").slice(0, 500);
      await persistStep({
        step_index: index, step_type: "tool_call", title: step.title,
        input_json: { action: step.toolHint, blocked: true },
        output_json: { blocked: true, reason },
        status: "blocked", latency_ms: Date.now() - startedAt
      });
      completed.push({ id: step.id, title: step.title, assignedProfile: step.assignedProfile, output: reason });
      emit({ type: "agent_step", stepId: step.id, stepIndex: index, title: step.title, status: "blocked", reason });
      continue;
    }
    if (approval?.required) {
      const pendingCall = approval.pendingCall || null;
      await persistStep({
        step_index: index, step_type: "tool_call", title: step.title,
        input_json: { action: step.toolHint, arguments: step.toolArguments }, output_json: { pendingCallId: pendingCall?.id || null },
        status: "awaiting_approval", latency_ms: Date.now() - startedAt
      });
      await persistRun({ status: "awaiting_approval", pending_call_id: pendingCall?.id || null });
      emit({ type: "tool_approval_required", stepId: step.id, stepIndex: index, pendingCall });
      return { status: "awaiting_approval", steps: completed, pendingCall };
    }

    let result;
    try {
      result = await executeStep(step, { goal: runGoal, stepIndex: index, completedSteps: completed, specialistContext, signal });
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : "Step execution failed." };
    }

    if (isEmptyOutput(result) || !evaluateSpecialistOutput(result).ok) {
      await persistStep({
        step_index: index, step_type: "reflection", title: "Diagnose and repair: " + step.title,
        input_json: { error: result?.error || "The step returned an empty result." },
        status: "running"
      });
      emit({ type: "agent_reflection", stepId: step.id, reason: result?.error || "empty_result" });
      let repair = { action: "stop" };
      try { repair = await reflectStep(step, result, { goal: runGoal, stepIndex: index, completedSteps: completed }); }
      catch (error) { repair = { action: "stop", error: error instanceof Error ? error.message : "Reflection failed." }; }
      if (repair?.action === "retry" && repair.step) {
        const repaired = validateExecutionPlan({ steps: [repair.step] }, 1).steps[0];
        // The repair model is not a trusted policy boundary. Replace the persisted
        // step before executing it, then run the identical HITL gate as the first attempt.
        validated.steps[index] = repaired;
        await persistRun({ status: "running", plan_json: validated });
        if (repaired.toolHint) {
          const repairedApproval = await approvalForStep(repaired, {
            goal: runGoal, stepIndex: index, completedSteps: completed, repaired: true
          });
          if (repairedApproval?.required) {
            const pendingCall = repairedApproval.pendingCall || null;
            await persistStep({
              step_index: index, step_type: "tool_call", title: repaired.title,
              input_json: { action: repaired.toolHint, arguments: repaired.toolArguments, repaired: true },
              output_json: { pendingCallId: pendingCall?.id || null },
              status: "awaiting_approval", latency_ms: Date.now() - startedAt
            });
            await persistRun({ status: "awaiting_approval", plan_json: validated, pending_call_id: pendingCall?.id || null });
            emit({ type: "tool_approval_required", stepId: repaired.id, stepIndex: index, pendingCall, repaired: true });
            return { status: "awaiting_approval", steps: completed, pendingCall };
          }
        }
        try {
          const repairedSpecialistContext = buildSpecialistContext(repaired.specialist, { goal: runGoal, completedSteps: completed });
          emit({ type: "agent_specialist", stepId: repaired.id, specialist: repaired.specialist, label: repairedSpecialistContext.label, profile: repaired.assignedProfile, repaired: true });
          result = await executeStep(repaired, {
            goal: runGoal, stepIndex: index, completedSteps: completed, specialistContext: repairedSpecialistContext, repaired: true, signal
          });
        } catch (error) {
          result = { ok: false, error: error instanceof Error ? error.message : "Repaired step failed." };
        }
      }
    }

    if (isEmptyOutput(result) || !evaluateSpecialistOutput(result).ok) {
      const message = String(result?.error || "The step could not be verified after one repair attempt.");
      await persistStep({
        step_index: index, step_type: step.stepType, title: step.title,
        output_json: { error: message }, status: "failed", latency_ms: Date.now() - startedAt
      });
      await persistRun({ status: "failed", final_summary: message });
      emit({ type: "agent_step", stepId: step.id, stepIndex: index, title: step.title, status: "failed", error: message });
      return { status: "failed", steps: completed, error: message };
    }

    const activeStep = validated.steps[index];
    const safeOutput = result && typeof result === "object" && Object.prototype.hasOwnProperty.call(result, "data")
      ? result.data
      : result;
    const completedStep = { id: activeStep.id, title: activeStep.title, assignedProfile: activeStep.assignedProfile, output: safeOutput };
    completed.push(completedStep);
    await persistStep({
      step_index: index, step_type: activeStep.stepType, title: activeStep.title,
      output_json: { verified: true, output: safeOutput }, status: "completed",
      latency_ms: Date.now() - startedAt, provider: result?.provider || null, model_id: result?.modelId || null
    });
    emit({ type: "agent_step", stepId: step.id, stepIndex: index, title: step.title, status: "completed" });
  }

  const finalSummary = completed.map((step) => step.title + ": " + String(step.output ?? "completed").slice(0, 500)).join("\n");
  await persistRun({ status: "completed", final_summary: finalSummary, completed_steps: completed.length });
  emit({ type: "agent_completed", finalSummary });
  return { status: "completed", steps: completed, finalSummary };
}
