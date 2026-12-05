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


test("allows only read-only integration step kinds in a workflow plan", () => {
  assert.equal(validateWorkflowPlan({
    title: "Review connected tasks",
    steps: [{ kind: "read_outlook_todo", summary: "Read my tasks", details: "Show my Microsoft To Do tasks." }]
  }).valid, true);
  assert.equal(validateWorkflowPlan({
    title: "Send a reply",
    steps: [{ kind: "send_outlook_message", summary: "Send a reply", details: "Send the email now." }]
  }).valid, false);
});

test("does not access private integrations unless the original request clearly authorizes that service", async () => {
  let reads = 0;
  await assert.rejects(() => runBoundedWorkflow({
    request: "Research current cloud AI models.",
    infer: async () => ({ output: { response: JSON.stringify({
      title: "Research and inspect",
      steps: [{ kind: "read_outlook_todo", summary: "Read tasks", details: "Show my tasks." }]
    }) } }),
    fetchContext: async () => { reads += 1; return "private task data"; },
    stepInfer: async () => ({ output: { response: "Summary" } })
  }), /explicitly request|authorize|connected service/i);
  assert.equal(reads, 0);
});

test("runs a read-only connected-service step only after explicit service intent and stores only its summary", async () => {
  let received;
  const result = await runBoundedWorkflow({
    request: "Show my Microsoft To Do tasks and summarize them.",
    db: {},
    tenantId: "tenant-1",
    encryptionKey: new Uint8Array(32),
    infer: async () => ({ output: { response: JSON.stringify({
      title: "Review my tasks",
      steps: [{ kind: "read_outlook_todo", summary: "Read my tasks", details: "List my Microsoft To Do tasks." }]
    }) } }),
    fetchContext: async input => {
      received = input;
      return "PRIVATE CONNECTED TASK RECORD: Prepare release; due tomorrow.";
    },
    stepInfer: async input => ({
      output: { response: input.messages.at(-1).content.includes("PRIVATE CONNECTED TASK RECORD") ? "You have one task: prepare the release tomorrow." : "" }
    })
  });
  assert.ok(received, JSON.stringify(result));
  assert.equal(received.tenantId, "tenant-1");
  assert.deepEqual(received.intents, ["outlook"]);
  assert.equal(received.resourceKind, "read_outlook_todo");
  assert.equal(result.status, "completed");
  assert.match(result.steps[0].result.text, /prepare the release tomorrow/i);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE CONNECTED TASK RECORD/);
});


test("publishes safe per-step progress while a workflow executes", async () => {
  const progress = [];
  const result = await runBoundedWorkflow({
    request: "Research the topic and draft a reply.",
    infer: async () => ({ output: { response: JSON.stringify(validPlan) } }),
    onProgress: async snapshot => { progress.push(snapshot); },
    fetchImpl: async () => new Response(
      '<a class="result__a" href="https://example.com/source">Source</a><a class="result__snippet">Grounded evidence.</a>',
      { status: 200 }
    ),
    stepInfer: async () => ({ output: { response: "Prepared summary." } })
  });
  assert.equal(result.status, "completed");
  assert.ok(progress.some(item => item.steps.some(step => step.status === "running")));
  assert.equal(progress.at(-1).completed_steps, 2);
  assert.equal(progress.at(-1).steps.every(step => step.status === "completed"), true);
  assert.equal(JSON.stringify(progress).includes("PRIVATE CONNECTED"), false);
});

test("reports a failed step in progress without marking later steps completed", async () => {
  const progress = [];
  const result = await runBoundedWorkflow({
    request: "Research then draft",
    infer: async () => ({ output: { response: JSON.stringify(validPlan) } }),
    onProgress: async snapshot => { progress.push(snapshot); },
    fetchImpl: async () => new Response("<html>no results</html>", { status: 200 }),
    stepInfer: async () => ({ output: { response: "draft" } })
  });
  assert.equal(result.status, "failed");
  assert.equal(progress.at(-1).steps.length, 1);
  assert.equal(progress.at(-1).steps[0].status, "failed");
  assert.equal(progress.at(-1).completed_steps, 0);
});


test("allows Google workflow reads only when the original request explicitly asks for that Google resource", async () => {
  let googleReads = 0;
  await assert.rejects(() => runBoundedWorkflow({
    request: "Research the latest Gmail features.",
    infer: async () => ({ output: { response: JSON.stringify({
      title: "Research and inspect",
      steps: [{ kind: "read_google_gmail", summary: "Read inbox", details: "Inspect my Gmail inbox." }]
    }) } }),
    fetchGoogleContext: async () => { googleReads += 1; return "Private email."; },
    stepInfer: async () => ({ output: { response: "Summary." } })
  }), /explicitly request|authorize|Google service/i);
  assert.equal(googleReads, 0);
});

test("summarizes explicitly requested Google Drive workflow reads without retaining raw records", async () => {
  let received;
  const result = await runBoundedWorkflow({
    request: "Show my Google Drive files and summarize recent documents.",
    db: {},
    tenantId: "tenant-1",
    infer: async () => ({ output: { response: JSON.stringify({
      title: "Review recent Drive files",
      steps: [{ kind: "read_google_drive", summary: "Read recent files", details: "List recent Google Drive files." }]
    }) } }),
    fetchGoogleContext: async input => {
      received = input;
      return "PRIVATE DRIVE RECORD: Board strategy draft.";
    },
    stepInfer: async input => ({
      output: { response: input.messages.at(-1).content.includes("PRIVATE DRIVE RECORD") ? "One recent file is Board strategy draft." : "" }
    })
  });
  assert.equal(received.service, "drive");
  assert.equal(received.tenantId, "tenant-1");
  assert.equal(result.status, "completed");
  assert.equal(result.execution_mode, "bounded_preparation_and_explicit_read_only_integrations");
  assert.match(result.steps[0].result.text, /Board strategy draft/);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE DRIVE RECORD/);
});


test("scheduled workflows refuse private integration steps even when the text mentions a connected account", async () => {
  let reads = 0;
  await assert.rejects(() => runBoundedWorkflow({
    request: "Show my Google Drive files.",
    allowPrivateIntegrations: false,
    infer: async () => ({ output: { response: JSON.stringify({
      title: "Review Drive",
      steps: [{ kind: "read_google_drive", summary: "Read Drive files", details: "List my files." }]
    }) } }),
    fetchGoogleContext: async () => { reads += 1; return "private data"; },
    stepInfer: async () => ({ output: { response: "Summary." } })
  }), /private integration|not enabled|scheduled/i);
  assert.equal(reads, 0);
});


test("accepts read-only GitHub branch and commit inspection steps", () => {
  for (const kind of ["read_github_branches", "read_github_commits"]) {
    assert.equal(validateWorkflowPlan({
      title: "Inspect repository history",
      steps: [{ kind, summary: "Inspect repository", details: "Read the requested repository metadata." }]
    }).valid, true, kind);
  }
});


test("resumes completed workflow steps after a stale action lease without repeating them", async () => {
  let publicSearches = 0;
  let stepInput = "";
  const progress = [];
  const resumeFrom = {
    title: "Research and prepare",
    status: "running",
    completed_steps: 1,
    total_steps: 2,
    steps: [
      { index: 1, kind: "research_web", summary: "Research the topic", details: "Find reliable sources.", status: "completed", result: { text: "Previously verified research findings." } },
      { index: 2, kind: "draft_reply", summary: "Draft a concise reply", status: "running" }
    ]
  };
  const result = await runBoundedWorkflow({
    request: "Research the topic and draft a reply.",
    resumeFrom,
    infer: async () => ({ output: { response: JSON.stringify(validPlan) } }),
    onProgress: async snapshot => { progress.push(snapshot); },
    fetchImpl: async () => {
      publicSearches += 1;
      return new Response('<html></html>', { status: 200 });
    },
    stepInfer: async input => {
      stepInput = input.messages.at(-1).content;
      return { output: { response: "Draft using verified research." } };
    }
  });
  assert.equal(result.status, "completed");
  assert.equal(result.steps.length, 2);
  assert.equal(result.steps[0].result.text, "Previously verified research findings.");
  assert.equal(publicSearches, 0);
  assert.match(stepInput, /Previously verified research findings/);
  assert.equal(progress[0].steps[0].status, "completed");
  assert.equal(progress.at(-1).completed_steps, 2);
});

test("does not resume prior workflow progress when the generated plan has changed", async () => {
  let publicSearches = 0;
  const result = await runBoundedWorkflow({
    request: "Research the topic and draft a reply.",
    resumeFrom: {
      title: "An old workflow",
      status: "running",
      steps: [{ index: 1, kind: "research_web", summary: "Research the topic", status: "completed", result: { text: "Old result." } }]
    },
    infer: async () => ({ output: { response: JSON.stringify(validPlan) } }),
    fetchImpl: async () => {
      publicSearches += 1;
      return new Response('<html></html>', { status: 200 });
    },
    stepInfer: async () => ({ output: { response: "Draft." } })
  });
  assert.equal(result.status, "failed");
  assert.equal(publicSearches, 1);
  assert.notEqual(result.steps[0].result?.text, "Old result.");
});
