import { runPlanActObserveVerify, encodeSseEvent, validateExecutionPlan } from "./orchestrator.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function apiError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export async function createAgentRunSseResponse(request, env, auth, dependencies) {
  const {
    ApiError,
    dbRequest,
    serviceDbRequest,
    createPlan,
    executeStep,
    reflectStep,
    approvalForStep
  } = dependencies;

  const body = await request.json();
  const goal = String(body.goal || "").trim();
  if (!goal || goal.length > 8000) throw new ApiError(400, "An agent goal must contain 1–8,000 characters.");
  const conversationId = body.conversation_id ? String(body.conversation_id) : null;
  const projectId = body.project_id ? String(body.project_id) : null;
  if (conversationId && !UUID_RE.test(conversationId)) throw new ApiError(400, "Invalid conversation ID.");
  if (projectId && !UUID_RE.test(projectId)) throw new ApiError(400, "Invalid project ID.");

  let autonomyMode = "copilot";
  if (projectId) {
    const projects = await dbRequest(env, auth,
      "projects?select=id,autonomy_mode&id=eq." + encodeURIComponent(projectId) +
      "&user_id=eq." + encodeURIComponent(auth.user.id) + "&limit=1");
    if (!Array.isArray(projects) || !projects.length) throw new ApiError(404, "Project not found in this account.");
    autonomyMode = projects[0].autonomy_mode || "copilot";
  }
  if (conversationId) {
    const conversations = await dbRequest(env, auth,
      "megan_conversations?select=id,project_id&id=eq." + encodeURIComponent(conversationId) +
      "&user_id=eq." + encodeURIComponent(auth.user.id) + "&limit=1");
    if (!Array.isArray(conversations) || !conversations.length) throw new ApiError(404, "Conversation not found.");
    if (projectId && conversations[0].project_id && conversations[0].project_id !== projectId) {
      throw new ApiError(409, "This conversation is already attached to another project.");
    }
    if (projectId && !conversations[0].project_id) {
      await dbRequest(env, auth,
        "megan_conversations?id=eq." + encodeURIComponent(conversationId) +
        "&user_id=eq." + encodeURIComponent(auth.user.id), {
          method: "PATCH",
          body: { project_id: projectId, updated_at: new Date().toISOString() },
          prefer: "return=minimal"
        });
    }
  }

  const created = await serviceDbRequest(env, "agent_runs?select=id,user_id,conversation_id,project_id,goal,status,started_at", {
    method: "POST",
    body: {
      user_id: auth.user.id,
      conversation_id: conversationId,
      project_id: projectId,
      goal,
      status: "planning",
      plan_json: { steps: [] }
    },
    prefer: "return=representation"
  });
  const run = Array.isArray(created) ? created[0] : created;
  if (!run?.id) throw new ApiError(502, "Megan could not create the agent run.");

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const emit = (event) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(encodeSseEvent({ runId: run.id, ...event })));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        if (closed) return;
        closed = true;
        try { controller.close(); } catch {}
      };
      const persistRun = async (patch) => {
        const status = String(patch.status || "running");
        const safePatch = { status };
        if (patch.plan_json) safePatch.plan_json = patch.plan_json;
        if (typeof patch.final_summary === "string") safePatch.final_summary = patch.final_summary.slice(0, 12000);
        if (["completed", "failed", "cancelled"].includes(status)) safePatch.completed_at = new Date().toISOString();
        const rows = await serviceDbRequest(env,
          "agent_runs?id=eq." + encodeURIComponent(run.id) + "&user_id=eq." + encodeURIComponent(auth.user.id) +
          "&select=id,status,completed_at", {
            method: "PATCH", body: safePatch, prefer: "return=representation"
          });
        if (!Array.isArray(rows) || !rows.length) throw new Error("The agent run could not update its state.");
      };
      const persistStep = async (step) => {
        const stepType = ["plan", "model_call", "tool_call", "code_exec", "memory_write", "reflection"].includes(step.step_type)
          ? step.step_type : "model_call";
        const row = {
          run_id: run.id,
          user_id: auth.user.id,
          step_index: Math.max(0, Math.min(7, Number(step.step_index) || 0)),
          step_type: stepType,
          title: String(step.title || "Agent step").slice(0, 240),
          input_json: isPlainObject(step.input_json) ? step.input_json : {},
          output_json: isPlainObject(step.output_json) ? step.output_json : {},
          status: String(step.status || "pending").slice(0, 40),
          provider: step.provider ? String(step.provider).slice(0, 120) : null,
          model_id: step.model_id ? String(step.model_id).slice(0, 240) : null,
          latency_ms: Number.isFinite(Number(step.latency_ms)) ? Math.max(0, Math.floor(Number(step.latency_ms))) : null
        };
        await serviceDbRequest(env, "agent_steps", {
          method: "POST", body: row, prefer: "return=minimal"
        });
      };

      emit({ type: "agent_started", goal, autonomyMode });
      try {
        const runContext = {
          runId: run.id,
          userId: auth.user.id,
          conversationId,
          projectId,
          autonomyMode,
          emit
        };
        const result = await runPlanActObserveVerify({
          goal,
          createPlan: createPlan ? (runGoal) => createPlan(runGoal, runContext) : undefined,
          executeStep: (step, context) => executeStep(step, { ...runContext, ...context }),
          reflectStep: reflectStep ? (step, result, context) => reflectStep(step, result, { ...runContext, ...context }) : undefined,
          approvalForStep: approvalForStep ? (step) => approvalForStep(step, runContext) : undefined,
          persistRun,
          persistStep,
          emit,
          maxIterations: 8
        });
        emit({ type: "agent_run_status", status: result.status, summary: result.finalSummary || null });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Agent execution failed.";
        await persistRun({ status: "failed", final_summary: message }).catch(() => {});
        emit({ type: "agent_error", message: message.slice(0, 500) });
      } finally {
        close();
      }
    }
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "connection": "keep-alive",
      "x-accel-buffering": "no",
      "x-megan-agent-run-id": run.id
    }
  });
}
