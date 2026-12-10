const MAX_AGENT_STEPS = 8;
const PROFILES = new Set(["fast", "reasoning", "coding", "vision"]);
const RUN_STATUSES = new Set(["planning", "running", "awaiting_approval", "completed", "failed", "cancelled"]);

function safeTelemetry(value, depth = 0) {
  if (depth > 7) return "[truncated]";
  if (typeof value === "string") {
    return value
      .replace(/\bBearer\s+[A-Za-z0-9._~-]+/gi, "Bearer [redacted]")
      .replace(/\b(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,})\b/g, "[redacted credential]")
      .slice(0, 12000);
  }
  if (Array.isArray(value)) return value.slice(0, 60).map((item) => safeTelemetry(item, depth + 1));
  if (value && typeof value === "object") {
    const output = {};
    for (const [key, item] of Object.entries(value).slice(0, 80)) {
      if (/api[_-]?key|secret|token|password|authorization|cookie|encrypted_secret|service_role/i.test(key)) {
        output[key] = "[redacted]";
      } else {
        output[key] = safeTelemetry(item, depth + 1);
      }
    }
    return output;
  }
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  return String(value ?? "");
}

export function classifyToolMutability(actionName, description = "") {
  const action = String(actionName || "").toUpperCase();
  const text = (action + " " + String(description || "").toUpperCase()).replace(/[^A-Z0-9]+/g, " ");
  if (/\b(SEND|CREATE|UPDATE|DELETE|POST|PATCH|PUT|WRITE|MODIFY|EXECUTE|UPLOAD|MOVE|REMOVE|INVITE|SHARE|PUBLISH|ARCHIVE|TRASH|REPLY|FORWARD|DRAFT|LABEL|MARK|CLOSE|RESOLVE|CANCEL|APPROVE|SUBMIT|SCHEDULE|WEBHOOK)\b/.test(text)) return "write";
  if (/\b(GET|LIST|SEARCH|FIND|FETCH|READ|RETRIEVE|LOOKUP|QUERY|CHECK|VIEW|DESCRIBE|DOWNLOAD|WHOAMI)\b/.test(text)) return "read";
  return "write";
}

export function requiresToolApproval({ actionName, description = "", policyMode = "ask_write", autonomyMode = "copilot" } = {}) {
  const mutability = classifyToolMutability(actionName, description);
  const mode = ["advisor", "copilot", "autopilot"].includes(autonomyMode) ? autonomyMode : "copilot";
  const policy = ["ask_all", "ask_write", "auto"].includes(policyMode) ? policyMode : "ask_write";
  if (policy === "ask_all") return true;
  if (mutability === "read") return false;
  if (mode !== "autopilot") return true;
  return policy !== "auto";
}

export function normalizeExecutionPlan(rawPlan) {
  let value = rawPlan;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { throw new Error("The reasoning model did not return a valid JSON execution plan."); }
  }
  if (!value || typeof value !== "object" || !Array.isArray(value.steps)) {
    throw new Error("The reasoning model returned an invalid execution plan.");
  }
  const steps = value.steps.slice(0, MAX_AGENT_STEPS).map((step, index) => {
    const title = String(step?.title || step?.description || "").trim().slice(0, 240);
    if (!title) throw new Error("Every execution plan step needs a title.");
    const assignedProfile = PROFILES.has(step?.assignedProfile) ? step.assignedProfile : "reasoning";
    return {
      id: String(step?.id || "step-" + (index + 1)).slice(0, 80),
      title,
      assignedProfile,
      toolHint: String(step?.toolHint || "").trim().slice(0, 240),
      stepType: step?.stepType === "tool_call" ? "tool_call" : "model_call"
    };
  });
  if (!steps.length) throw new Error("The execution plan contains no steps.");
  return { steps };
}

function emit(onEvent, event) {
  try { onEvent?.(safeTelemetry(event)); } catch { /* Telemetry must not break the task. */ }
}

async function persistStep(adapter, runId, userId, step, index, patch = {}) {
  const data = {
    run_id: runId,
    user_id: userId,
    step_index: index,
    step_type: patch.step_type || step.stepType || "model_call",
    title: step.title,
    input_json: safeTelemetry(patch.input_json || {}),
    output_json: patch.output_json === undefined ? null : safeTelemetry(patch.output_json),
    status: patch.status || "running",
    provider: patch.provider || null,
    model_id: patch.model_id || null,
    latency_ms: Number.isFinite(patch.latency_ms) ? Math.max(0, Math.trunc(patch.latency_ms)) : null
  };
  if (patch.id) {
    await adapter.updateStep?.(patch.id, data);
    return { id: patch.id, ...data };
  }
  return adapter.addStep ? adapter.addStep(data) : { ...data, id: "local-step-" + index };
}

async function executeWithOneReflection(adapter, step, context) {
  let outcome = await adapter.executeStep(step, context);
  const failed = (result) => Boolean(result?.error) ||
    (!result?.toolCall && result?.content === undefined && result?.output === undefined);
  if (failed && typeof adapter.reflect === "function") {
    const repaired = await adapter.reflect(step, outcome, context);
    if (repaired && typeof repaired === "object") {
      const revisedStep = { ...step, ...repaired, assignedProfile: PROFILES.has(repaired.assignedProfile) ? repaired.assignedProfile : step.assignedProfile };
      outcome = await adapter.executeStep(revisedStep, { ...context, reflectionAttempt: 1, repaired: true });
      return { step: revisedStep, outcome, reflected: true };
    }
  }
  return { step, outcome, reflected: false };
}

export async function runAgent(options = {}) {
  const {
    goal,
    userId,
    conversationId = null,
    project = null,
    projectId = null,
    existingRunId = null,
    existingPlan = null,
    startStepIndex = 0,
    adapter,
    onEvent
  } = options;
  if (!String(goal || "").trim()) throw new Error("An agent goal is required.");
  if (!String(userId || "").trim()) throw new Error("An authenticated user is required.");
  if (!adapter || typeof adapter.createRun !== "function" || typeof adapter.plan !== "function" || typeof adapter.executeStep !== "function") {
    throw new TypeError("The agent adapter is missing required methods.");
  }

  let run;
  let runId;
  const started = Date.now();
  if (existingRunId) {
    runId = existingRunId;
    run = { id: runId };
  } else {
    run = await adapter.createRun({
      user_id: userId,
      conversation_id: conversationId,
      project_id: projectId || project?.id || null,
      goal: String(goal).trim().slice(0, 12000),
      status: "planning",
      plan_json: null,
      started_at: new Date(started).toISOString()
    });
    runId = run?.id;
    if (!runId) throw new Error("Agent run could not be persisted.");
  }

  const updateRun = async (patch) => adapter.updateRun?.(runId, {
    ...patch,
    ...(RUN_STATUSES.has(patch.status) && ["completed", "failed", "cancelled"].includes(patch.status)
      ? { completed_at: new Date().toISOString() }
      : {})
  });

  try {
    await updateRun({ status: existingPlan ? "running" : "planning" });
    emit(onEvent, { type: "agent_run", runId, status: existingPlan ? "running" : "planning", goal });
    const plan = existingPlan ? normalizeExecutionPlan(existingPlan) : normalizeExecutionPlan(await adapter.plan(goal, {
      runId, userId, project, conversationId, profile: "reasoning"
    }));
    if (!existingPlan) {
      await updateRun({ status: "running", plan_json: safeTelemetry(plan) });
      emit(onEvent, { type: "agent_plan", runId, plan });
    } else {
      emit(onEvent, { type: "agent_plan", runId, plan, resumed: true });
    }

    const results = Array.isArray(options.initialResults) ? options.initialResults.slice(0, MAX_AGENT_STEPS) : [];
    for (let index = Math.max(0, startStepIndex); index < plan.steps.length && index < MAX_AGENT_STEPS; index += 1) {
      const originalStep = plan.steps[index];
      const stepStarted = Date.now();
      let stepRecord = await persistStep(adapter, runId, userId, originalStep, index, {
        step_type: originalStep.stepType,
        input_json: { title: originalStep.title, assignedProfile: originalStep.assignedProfile, toolHint: originalStep.toolHint },
        status: "running"
      });
      emit(onEvent, { type: "agent_step", runId, stepId: stepRecord.id, index, status: "running", title: originalStep.title, assignedProfile: originalStep.assignedProfile });

      let { step, outcome, reflected } = await executeWithOneReflection(adapter, originalStep, {
        runId, userId, conversationId, project, projectId, stepIndex: index,
        profile: originalStep.assignedProfile, iteration: index + 1, maxIterations: MAX_AGENT_STEPS,
        previousResults: results
      });
      if (outcome?.toolCall) {
        const tool = outcome.toolCall;
        const policyMode = adapter.getActionPolicy
          ? await adapter.getActionPolicy(tool.app_slug, userId)
          : "ask_write";
        const approvalRequired = requiresToolApproval({
          actionName: tool.action_name,
          description: tool.description,
          policyMode,
          autonomyMode: project?.autonomy_mode || "copilot"
        });
        if (approvalRequired) {
          if (typeof adapter.createPendingToolCall !== "function") throw new Error("Approval storage is not configured.");
          const pending = await adapter.createPendingToolCall({
            user_id: userId,
            run_id: runId,
            conversation_id: conversationId,
            step_index: index,
            app_slug: String(tool.app_slug || "").slice(0, 80),
            action_name: String(tool.action_name || "").slice(0, 160),
            arguments_json: safeTelemetry(tool.arguments || {}),
            risk_summary: String(tool.risk_summary || tool.description || "Review this connected-app action.").slice(0, 1000),
            status: "pending",
            expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString()
          });
          await persistStep(adapter, runId, userId, step, index, {
            id: stepRecord.id, status: "awaiting_approval", output_json: { pending_tool_call_id: pending?.id || null },
            latency_ms: Date.now() - stepStarted, step_type: "tool_call"
          });
          await updateRun({ status: "awaiting_approval" });
          const event = { type: "tool_approval_required", runId, stepId: stepRecord.id, pendingToolCallId: pending?.id, app_slug: tool.app_slug, action_name: tool.action_name, risk_summary: tool.risk_summary, expires_at: pending?.expires_at };
          emit(onEvent, event);
          return { status: "awaiting_approval", runId, stepIndex: index, pendingToolCallId: pending?.id, plan };
        }
        if (typeof adapter.executeTool !== "function") throw new Error("Connected-app tool execution is not configured.");
        let toolResult = await adapter.executeTool(tool, { runId, userId, conversationId, project });
        if (toolResult?.error || toolResult?.content === "" || toolResult?.output === "" ||
          (toolResult?.content === undefined && toolResult?.output === undefined)) {
          if (typeof adapter.reflect === "function") {
            const repaired = await adapter.reflect(step, toolResult, { runId, userId, project, stepIndex: index, failedToolCall: tool });
            if (repaired?.toolCall) {
              const retryTool = repaired.toolCall;
              const sameApprovedAction = String(retryTool.app_slug || "").toLowerCase() === String(tool.app_slug || "").toLowerCase() &&
                String(retryTool.action_name || "") === String(tool.action_name || "");
              if (sameApprovedAction) {
                toolResult = await adapter.executeTool(retryTool, { runId, userId, conversationId, project, reflectionAttempt: 1 });
              } else {
                toolResult = { error: "Reflection proposed a different connected-app action. It was not executed and requires a fresh approval." };
              }
            } else if (repaired && typeof repaired === "object") {
              const repairedStep = { ...step, ...repaired, assignedProfile: PROFILES.has(repaired.assignedProfile) ? repaired.assignedProfile : step.assignedProfile };
              const retry = await adapter.executeStep(repairedStep, {
                runId, userId, conversationId, project, projectId, stepIndex: index,
                profile: repairedStep.assignedProfile, iteration: index + 1, maxIterations: MAX_AGENT_STEPS,
                previousResults: results, reflectionAttempt: 1, repaired: true
              });
              if (retry?.toolCall) {
                toolResult = { error: "Reflection proposed a new tool action. It was not executed and requires a fresh approval." };
              } else if (retry?.error || (retry?.content === undefined && retry?.output === undefined)) {
                toolResult = { error: String(retry?.error || "The repaired step returned no usable result.") };
              } else {
                toolResult = { content: retry.content ?? retry.output, reflected: true };
              }
            }
          }
        }
        if (toolResult?.error) {
          outcome = { error: String(toolResult.error), toolResult: safeTelemetry(toolResult) };
        } else {
          outcome = { content: toolResult?.content ?? toolResult?.output ?? toolResult, toolResult: safeTelemetry(toolResult) };
        }
      }

      if (outcome?.error || (!outcome?.toolCall && outcome?.content === undefined && outcome?.output === undefined)) {
        await persistStep(adapter, runId, userId, step, index, {
          id: stepRecord.id, status: "failed", output_json: { error: String(outcome?.error || "The step returned no usable result.") },
          latency_ms: Date.now() - stepStarted
        });
        throw new Error(String(outcome?.error || "Agent step returned no usable result."));
      }

      const output = safeTelemetry(outcome.content ?? outcome.output ?? outcome);
      await persistStep(adapter, runId, userId, step, index, {
        id: stepRecord.id,
        status: "completed",
        step_type: outcome.toolResult ? "tool_call" : step.stepType || "model_call",
        output_json: { result: output, reflected, toolResult: outcome.toolResult || undefined },
        provider: outcome.provider,
        model_id: outcome.modelId || outcome.model_id,
        latency_ms: Date.now() - stepStarted
      });
      results.push({ step: step.title, profile: step.assignedProfile, result: output });
      emit(onEvent, { type: "agent_step", runId, stepId: stepRecord.id, index, status: "completed", title: step.title, result: output });
    }

    const finalSummary = adapter.summarize
      ? await adapter.summarize(goal, results, { runId, userId, project })
      : results.map(item => item.step + ": " + String(item.result)).join("\n").slice(0, 12000);
    await updateRun({ status: "completed", final_summary: String(finalSummary || "").slice(0, 12000) });
    emit(onEvent, { type: "agent_complete", runId, status: "completed", summary: finalSummary, duration_ms: Date.now() - started });
    return { status: "completed", runId, summary: finalSummary, results, plan };
  } catch (error) {
    const message = String(error?.message || "Agent run failed.").slice(0, 2000);
    await updateRun({ status: "failed", final_summary: message });
    emit(onEvent, { type: "agent_error", runId, status: "failed", message });
    throw error;
  }
}
