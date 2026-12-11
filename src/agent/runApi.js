import { runPlanActObserveVerify, encodeSseEvent, validateExecutionPlan, MAX_AGENT_PLAN_STEPS } from "./orchestrator.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function configuredMaxSteps(env) {
  const value = Number(env?.AGENT_MAX_STEPS);
  return Number.isFinite(value) && value > 0
    ? Math.max(1, Math.min(MAX_AGENT_PLAN_STEPS, Math.floor(value)))
    : 8;
}

function latestRunSteps(rows, maxSteps) {
  const byIndex = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const index = Number(row.step_index);
    if (!Number.isInteger(index) || index < 0 || index >= maxSteps) continue;
    const previous = byIndex.get(index);
    if (!previous || String(row.created_at || "") >= String(previous.created_at || "")) byIndex.set(index, row);
  }
  return [...byIndex.values()].sort((a, b) => Number(a.step_index) - Number(b.step_index));
}

export async function createAgentRunSseResponse(request, env, auth, dependencies, options = {}) {
  const {
    ApiError,
    dbRequest,
    serviceDbRequest,
    createPlan,
    executeStep,
    reflectStep,
    approvalForStep,
    extractMemories,
    persistConversation
  } = dependencies;
  const body = await request.json().catch(() => ({}));
  const maxSteps = configuredMaxSteps(env);
  const resumeRunId = options.resumeRunId || body.run_id || null;

  let run = null;
  let goal = "";
  let conversationId = null;
  let projectId = null;
  let autonomyMode = "copilot";
  let plan = null;
  let alreadyCompleted = [];
  let startIndex = 0;

  if (resumeRunId) {
    if (!UUID_RE.test(String(resumeRunId))) throw new ApiError(400, "Invalid agent run ID.");
    const rows = await serviceDbRequest(env,
      "agent_runs?select=id,user_id,conversation_id,project_id,routine_id,goal,status,plan_json,started_at" +
      "&id=eq." + encodeURIComponent(resumeRunId) +
      "&user_id=eq." + encodeURIComponent(auth.user.id) + "&limit=1");
    run = Array.isArray(rows) ? rows[0] : null;
    if (!run) throw new ApiError(404, "Agent run not found.");
    if (run.status !== "awaiting_approval") throw new ApiError(409, "This run is not waiting for an approved action.");
    goal = String(run.goal || "");
    conversationId = run.conversation_id || null;
    projectId = run.project_id || null;
    plan = validateExecutionPlan(run.plan_json, maxSteps);

    const pending = await serviceDbRequest(env,
      "pending_tool_calls?select=id,status,expires_at&run_id=eq." + encodeURIComponent(run.id) +
      "&user_id=eq." + encodeURIComponent(auth.user.id) + "&status=eq.pending&limit=10");
    if (Array.isArray(pending) && pending.length) {
      throw new ApiError(409, "Resolve the pending tool approval before resuming this run.");
    }
    const stepRows = await serviceDbRequest(env,
      "agent_steps?select=id,step_index,step_type,title,input_json,output_json,status,created_at" +
      "&run_id=eq." + encodeURIComponent(run.id) +
      "&user_id=eq." + encodeURIComponent(auth.user.id) + "&order=created_at.asc&limit=512");
    const latestSteps = latestRunSteps(stepRows, maxSteps);
    for (const step of latestSteps) {
      if (step.status !== "completed") break;
      alreadyCompleted.push({
        id: "step-" + step.step_index,
        title: step.title,
        assignedProfile: step.input_json?.assignedProfile || "reasoning",
        output: step.output_json?.output ?? step.output_json ?? "completed"
      });
      startIndex = Number(step.step_index) + 1;
    }
    if (startIndex >= plan.steps.length) {
      throw new ApiError(409, "All planned steps are already complete.");
    }
  } else {
    goal = String(body.goal || "").trim();
    if (!goal || goal.length > 8000) throw new ApiError(400, "An agent goal must contain 1–8,000 characters.");
    conversationId = body.conversation_id ? String(body.conversation_id) : null;
    projectId = body.project_id ? String(body.project_id) : null;
    if (conversationId && !UUID_RE.test(conversationId)) throw new ApiError(400, "Invalid conversation ID.");
    if (projectId && !UUID_RE.test(projectId)) throw new ApiError(400, "Invalid project ID.");
  }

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

  if (!conversationId) {
    const createdConversation = await dbRequest(env, auth, "megan_conversations?select=id", {
      method: "POST",
      body: {
        user_id: auth.user.id,
        title: ("Mission · " + goal).slice(0, 90),
        ...(projectId ? { project_id: projectId } : {})
      },
      prefer: "return=representation"
    });
    conversationId = Array.isArray(createdConversation) ? createdConversation[0]?.id || null : null;
    if (!conversationId) throw new ApiError(502, "Megan could not create a mission conversation.");
  }

  if (!run) {
    const created = await serviceDbRequest(env,
      "agent_runs?select=id,user_id,conversation_id,project_id,goal,status,started_at", {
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
    run = Array.isArray(created) ? created[0] : created;
    if (!run?.id) throw new ApiError(502, "Megan could not create the agent run.");
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const emit = (event) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(encodeSseEvent({ runId: run.id, ...event })));
        } catch { closed = true; }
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
        else safePatch.completed_at = null;
        const rows = await serviceDbRequest(env,
          "agent_runs?id=eq." + encodeURIComponent(run.id) + "&user_id=eq." + encodeURIComponent(auth.user.id) +
          "&select=id,status,completed_at", {
            method: "PATCH", body: safePatch, prefer: "return=representation"
          });
        if (!Array.isArray(rows) || !rows.length) throw new Error("The agent run could not update its state.");
        if (run.routine_id) {
          await serviceDbRequest(env,
            "scheduled_routines?id=eq." + encodeURIComponent(run.routine_id) +
            "&user_id=eq." + encodeURIComponent(auth.user.id), {
              method: "PATCH",
              body: { last_status: status, updated_at: new Date().toISOString() },
              prefer: "return=minimal"
            });
        }
      };
      const persistStep = async (step) => {
        const stepType = ["plan", "model_call", "tool_call", "code_exec", "memory_write", "reflection"].includes(step.step_type)
          ? step.step_type : "model_call";
        const row = {
          run_id: run.id,
          user_id: auth.user.id,
          step_index: Math.max(0, Math.min(maxSteps - 1, Number(step.step_index) || 0)),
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

      emit({ type: "agent_started", goal, autonomyMode, resumed: Boolean(resumeRunId) });
      try {
        const runContext = {
          runId: run.id,
          userId: auth.user.id,
          conversationId,
          projectId,
          autonomyMode,
          maxSteps,
          goal,
          emit
        };
        const result = await runPlanActObserveVerify({
          goal,
          plan: plan || undefined,
          startIndex,
          alreadyCompleted,
          createPlan: createPlan ? (runGoal) => createPlan(runGoal, runContext) : undefined,
          executeStep: (step, context) => executeStep(step, { ...runContext, ...context }),
          reflectStep: reflectStep ? (step, result, context) => reflectStep(step, result, { ...runContext, ...context }) : undefined,
          approvalForStep: approvalForStep ? (step) => approvalForStep(step, runContext) : undefined,
          persistRun,
          persistStep,
          emit,
          maxIterations: maxSteps
        });
        if (result.status === "completed" && typeof extractMemories === "function") {
          emit({ type: "memory_extraction_started" });
          try {
            const saved = await extractMemories(result, runContext);
            if (Array.isArray(saved) && saved.length) {
              await persistStep({
                step_index: Math.min(maxSteps - 1, Math.max(0, result.steps.length - 1)),
                step_type: "memory_write",
                title: "Saved " + saved.length + " durable memory item(s)",
                input_json: { count: saved.length },
                output_json: { saved: saved.map(item => ({ id: item.id, category: item.category })) },
                status: "completed"
              });
              emit({ type: "memory_write", saved: saved.length, categories: saved.map(item => item.category) });
            } else {
              emit({ type: "memory_write", saved: 0 });
            }
          } catch (error) {
            emit({ type: "memory_extraction_skipped", reason: error instanceof Error ? error.message.slice(0, 240) : "unavailable" });
          }
        }
        if (result.status === "completed" || result.status === "failed") {
          const summary = result.finalSummary || result.error || "The mission did not complete.";
          if (typeof persistConversation === "function") {
            try {
              await persistConversation({ conversationId, goal, summary, routineId: run.routine_id || null });
            } catch {
              emit({ type: "conversation_save_warning", message: "The mission finished, but Megan could not save its summary to conversation history." });
            }
          }
        }
        emit({ type: "agent_run_status", status: result.status, summary: result.finalSummary || result.error || null });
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
