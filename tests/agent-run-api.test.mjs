import test from "node:test";
import assert from "node:assert/strict";
import { createAgentRunSseResponse } from "../src/agent/runApi.js";

const auth = { user: { id: "d8c83d86-e2cb-4f11-a12b-9198b2ed7a50" } };
const env = {};
const runId = "17f3fd0b-2ac6-4096-901e-a2730032350d";

function makeDependencies(overrides = {}) {
  const writes = [];
  return {
    writes,
    ApiError: class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } },
    dbRequest: async (_env, _auth, path, options = {}) => {
      if (path === "megan_conversations?select=id" && options.method === "POST") {
        return [{ id: "conversation-123" }];
      }
      return [];
    },
    serviceDbRequest: async (_env, path, options = {}) => {
      writes.push({ path, options });
      if (path.startsWith("agent_runs?select=") && options.method === "POST") {
        return [{ id: runId, status: "planning" }];
      }
      if (path.startsWith("agent_runs?") && options.method === "PATCH") return [{ id: runId, status: options.body.status }];
      return [];
    },
    createPlan: async () => ({ steps: [{ id: "step-1", title: "Research", assignedProfile: "reasoning" }] }),
    executeStep: async () => ({ ok: true, data: "Verified report" }),
    reflectStep: async () => ({ action: "stop" }),
    approvalForStep: async () => ({ required: false }),
    ...overrides
  };
}

test("agent run endpoint streams plan, step telemetry and completion", async () => {
  const deps = makeDependencies();
  const request = new Request("https://megan.test/api/agentic/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ goal: "Research this issue" })
  });
  const response = await createAgentRunSseResponse(request, env, auth, deps);
  const stream = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  assert.equal(response.headers.get("x-megan-agent-run-id"), runId);
  assert.match(stream, /agent_plan/);
  assert.match(stream, /agent_step/);
  assert.match(stream, /agent_completed/);
  assert.ok(deps.writes.some(write => write.path === "agent_steps"));
  assert.ok(deps.writes.some(write => write.path.includes("agent_runs?") && write.options.body.status === "completed"));
});

test("agent run pauses for approval before executing a connected action", async () => {
  let executed = false;
  const deps = makeDependencies({
    createPlan: async () => ({ steps: [{ id: "step-1", title: "Send email", assignedProfile: "fast", toolHint: "gmail_send_email", toolArguments: { to: "client@example.com" } }] }),
    approvalForStep: async () => ({ required: true, pendingCall: { id: "approval-1", action_name: "gmail_send_email" } }),
    executeStep: async () => { executed = true; return { ok: true, data: "sent" }; }
  });
  const request = new Request("https://megan.test/api/agentic/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ goal: "Send an email" })
  });
  const response = await createAgentRunSseResponse(request, env, auth, deps);
  const stream = await response.text();
  assert.match(stream, /tool_approval_required/);
  assert.match(stream, /approval-1/);
  assert.equal(executed, false);
  assert.ok(deps.writes.some(write => write.path.includes("agent_runs?") && write.options.body.status === "awaiting_approval"));
});

test("completed agent runs extract memory and persist a conversation summary", async () => {
  let extracted = 0;
  let persisted = 0;
  const deps = makeDependencies({
    extractMemories: async result => {
      extracted += 1;
      assert.equal(result.status, "completed");
      return [{ id: "memory-1", category: "preference" }];
    },
    persistConversation: async ({ conversationId, goal, summary }) => {
      persisted += 1;
      assert.equal(conversationId, "conversation-123");
      assert.equal(goal, "Research this issue");
      assert.match(summary, /Research/);
    }
  });
  const request = new Request("https://megan.test/api/agentic/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ goal: "Research this issue" })
  });
  const response = await createAgentRunSseResponse(request, env, auth, deps);
  const stream = await response.text();
  assert.match(stream, /memory_extraction_started/);
  assert.match(stream, /memory_write/);
  assert.equal(extracted, 1);
  assert.equal(persisted, 1);
  assert.ok(deps.writes.some(write => write.path === "agent_steps" && write.options.body?.step_type === "memory_write"));
});

test("resume loads only the user's run and resumes after the completed approval step", async () => {
  const writes = [];
  const deps = {
    ApiError: class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } },
    dbRequest: async (_env, _auth, path, options = {}) => {
      if (path === "megan_conversations?select=id" && options.method === "POST") {
        return [{ id: "conversation-resume-123" }];
      }
      return [];
    },
    serviceDbRequest: async (_env, path, options = {}) => {
      writes.push({ path, options });
      if (path.startsWith("agent_runs?select=")) return [{
        id: runId,
        user_id: auth.user.id,
        goal: "Research and send",
        project_id: null,
        conversation_id: null,
        status: "awaiting_approval",
        plan_json: { steps: [
          { id: "step-1", title: "Send email", assignedProfile: "fast", toolHint: "gmail_send_email", toolArguments: { to: "client@example.com" } },
          { id: "step-2", title: "Summarize result", assignedProfile: "reasoning" }
        ]}
      }];
      if (path.startsWith("pending_tool_calls?")) return [];
      if (path.startsWith("agent_steps?")) return [{
        id: "approved-step",
        step_index: 0,
        title: "Send email",
        input_json: { assignedProfile: "fast" },
        output_json: { approved: true, output: "sent" },
        status: "completed",
        created_at: "2026-12-11T00:00:00.000Z"
      }];
      if (path.startsWith("agent_runs?") && options.method === "PATCH") return [{ id: runId }];
      return [];
    },
    createPlan: async () => { throw new Error("A resumed run must reuse its saved plan."); },
    executeStep: async step => ({ ok: true, data: "completed " + step.id }),
    reflectStep: async () => ({ action: "stop" }),
    approvalForStep: async () => ({ required: false })
  };
  const request = new Request("https://megan.test/api/agentic/runs/" + runId + "/resume", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}"
  });
  const response = await createAgentRunSseResponse(request, env, auth, deps, { resumeRunId: runId });
  const stream = await response.text();
  assert.equal(response.status, 200);
  assert.match(stream, /resumed":true/);
  assert.match(stream, /completed step-2/);
  assert.ok(writes.some(write => write.path === "agent_steps" && write.options.body?.step_index === 1));
});


test("agent run endpoint uses the configured step ceiling and persists higher step indexes", async () => {
  const deps = makeDependencies({
    createPlan: async (_goal, context) => { assert.equal(context.maxSteps, 12); return ({ steps: Array.from({ length: 12 }, (_, index) => ({
      id: "step-" + index, title: "Research part " + index, assignedProfile: "reasoning"
    })) }); },
    reflectStep: async () => ({ action: "continue" })
  });
  const request = new Request("https://megan.test/api/agentic/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ goal: "Research a long-running task" })
  });
  const response = await createAgentRunSseResponse(request, { AGENT_MAX_STEPS: "12" }, auth, deps);
  const stream = await response.text();
  assert.equal(response.status, 200);
  assert.match(stream, /agent_completed/);
  assert.ok(deps.writes.some(write => write.path === "agent_steps" && write.options.body?.step_index === 11));
});


test("resuming a saved 12-step plan still works if the current default is eight", async () => {
  const writes = [];
  const planSteps = Array.from({ length: 12 }, (_, index) => ({
    id: "step-" + index, title: "Saved step " + index, assignedProfile: "reasoning"
  }));
  const completedRows = Array.from({ length: 11 }, (_, index) => ({
    id: "completed-" + index, step_index: index, title: "Saved step " + index,
    input_json: { assignedProfile: "reasoning" }, output_json: { output: "done " + index },
    status: "completed", created_at: "2026-12-18T19:00:" + String(index).padStart(2, "0") + ".000Z"
  }));
  const deps = {
    ApiError: class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } },
    dbRequest: async (_env, _auth, path, options = {}) => path === "megan_conversations?select=id" && options.method === "POST" ? [{ id: "conversation-resume-12" }] : [],
    serviceDbRequest: async (_env, path, options = {}) => {
      writes.push({ path, options });
      if (path.startsWith("agent_runs?select=")) return [{
        id: runId, user_id: auth.user.id, goal: "Finish saved mission", project_id: null,
        conversation_id: null, status: "awaiting_approval", plan_json: { steps: planSteps }
      }];
      if (path.startsWith("pending_tool_calls?")) return [];
      if (path.startsWith("agent_steps?")) return completedRows;
      if (path.startsWith("agent_runs?") && options.method === "PATCH") return [{ id: runId, status: options.body.status }];
      return [];
    },
    createPlan: async () => { throw new Error("A saved plan must be reused."); },
    executeStep: async step => ({ ok: true, data: "completed " + step.id }),
    reflectStep: async () => ({ action: "stop" }),
    approvalForStep: async () => ({ required: false })
  };
  const request = new Request("https://megan.test/api/agentic/runs/" + runId + "/resume", {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}"
  });
  const response = await createAgentRunSseResponse(request, {}, auth, deps, { resumeRunId: runId });
  const stream = await response.text();
  assert.equal(response.status, 200);
  assert.match(stream, /completed step-11/);
  assert.ok(writes.some(write => write.path === "agent_steps" && write.options.body?.step_index === 11));
});
