import test from "node:test";
import assert from "node:assert/strict";
import {
  WORKSPACE_FUNCTION_TOOLS,
  normalizeWorkspaceFunctionCalls,
  shouldUseWorkspaceFunctionCalling,
  runWorkspaceFunctionCalls
} from "../src/workspace-function-calling.js";

test("exposes a small schema-bound workspace tool set", () => {
  assert.deepEqual(WORKSPACE_FUNCTION_TOOLS.map(tool => tool.name), [
    "list_workspace_files",
    "read_workspace_file",
    "create_workspace_file",
    "apply_workspace_patch",
    "generate_image"
  ]);
  assert.ok(WORKSPACE_FUNCTION_TOOLS.every(tool => tool.parameters?.type === "object"));
});

test("detects likely workspace operations without matching unrelated chats", () => {
  assert.equal(shouldUseWorkspaceFunctionCalling("List the files in my workspace"), true);
  assert.equal(shouldUseWorkspaceFunctionCalling("Create an image of a green robot"), true);
  assert.equal(shouldUseWorkspaceFunctionCalling("Read project/notes.md"), true);
  assert.equal(shouldUseWorkspaceFunctionCalling("What is the capital of Kenya?"), false);
});

test("normalizes traditional and OpenAI-style function tool call responses", () => {
  assert.deepEqual(normalizeWorkspaceFunctionCalls({
    tool_calls: [
      { name: "list_workspace_files", arguments: { limit: 10 } },
      { function: { name: "read_workspace_file", arguments: "{\"path\":\"notes.md\"}" } }
    ]
  }), [
    { name: "list_workspace_files", arguments: { limit: 10 } },
    { name: "read_workspace_file", arguments: { path: "notes.md" } }
  ]);
  assert.deepEqual(normalizeWorkspaceFunctionCalls({
    choices: [{ message: { tool_calls: [
      { function: { name: "generate_image", arguments: "{\"prompt\":\"An image\"}" } }
    ] } }]
  }), [
    { name: "generate_image", arguments: { prompt: "An image" } }
  ]);
});

test("calls model with approved function definitions and executes reads in the current owner scope", async () => {
  const calls = [];
  const ai = { run: async (model, input) => {
    calls.push({ model, input });
    return { tool_calls: [{ name: "list_workspace_files", arguments: { limit: 10 } }] };
  } };
  const results = await runWorkspaceFunctionCalls({
    ai,
    model: "@cf/google/gemma-4-26b-a4b-it",
    messages: [{ role: "user", content: "List the files in my workspace" }],
    userMessage: "List the files in my workspace",
    files: { list: async options => {
      assert.equal(options.prefix, "owner-a/");
      return { objects: [{ key: "owner-a/notes.txt", size: 5 }] };
    } },
    ownerId: "owner-a"
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input.tool_choice, "auto");
  assert.ok(Array.isArray(calls[0].input.tools));
  assert.equal(results.results[0].tool, "list_workspace_files");
  assert.equal(results.results[0].value.files[0].path, "notes.txt");
});

test("reads only a workspace path explicitly named in the user's message", async () => {
  const ai = { run: async () => ({ tool_calls: [
    { name: "read_workspace_file", arguments: { path: "project/notes.md" } }
  ] }) };
  const value = await runWorkspaceFunctionCalls({
    ai, model: "test-model",
    messages: [{ role: "user", content: "Read project/notes.md" }],
    userMessage: "Read project/notes.md",
    files: { get: async key => ({ size: 6, httpMetadata: { contentType: "text/markdown" }, text: async () => "Notes" }) },
    ownerId: "owner-a"
  });
  assert.equal(value.results[0].ok, true);
  assert.equal(value.results[0].value.content, "Notes");

  const blocked = await runWorkspaceFunctionCalls({
    ai, model: "test-model",
    messages: [{ role: "user", content: "List my files" }],
    userMessage: "List my files",
    files: { get: async () => { throw new Error("must not be called"); } },
    ownerId: "owner-a"
  });
  assert.equal(blocked.results[0].ok, false);
  assert.match(blocked.results[0].error, /exact path/);
});

test("mutating function calls create pending approval actions and never write directly", async () => {
  let action = null;
  let writes = 0;
  const ai = { run: async () => ({ tool_calls: [{
    name: "create_workspace_file",
    arguments: { path: "notes.md", content: "# Approved later", contentType: "text/markdown" }
  }] }) };
  const result = await runWorkspaceFunctionCalls({
    ai,
    model: "test-model",
    messages: [{ role: "user", content: "Create a file" }],
    userMessage: "Create a file",
    files: { put: async () => { writes += 1; } },
    ownerId: "owner-a",
    createAction: async value => { action = value; return { id: "action-1", status: "pending_approval", decision: "requires_approval" }; }
  });
  assert.equal(writes, 0);
  assert.equal(action.kind, "agent_tool_execution");
  assert.equal(action.payload.tool, "file_access");
  assert.equal(action.payload.arguments.path, "notes.md");
  assert.equal(result.results[0].value.status, "pending_approval");
});

test("patch and image-generation tool calls also create approval requests", async () => {
  const created = [];
  const ai = { run: async () => ({ tool_calls: [
    { name: "apply_workspace_patch", arguments: { path: "app.js", oldText: "a", newText: "b" } },
    { name: "generate_image", arguments: { prompt: "A blue mountain landscape" } }
  ] }) };
  const result = await runWorkspaceFunctionCalls({
    ai, model: "test-model",
    messages: [{ role: "user", content: "Patch this and generate a blue mountain image" }],
    userMessage: "Patch this and generate a blue mountain image",
    ownerId: "owner-a",
    createAction: async action => {
      created.push(action);
      return { id: "action-" + created.length, status: "pending_approval", decision: "requires_approval" };
    }
  });
  assert.equal(created.length, 2);
  assert.deepEqual(created.map(item => item.payload.tool), ["apply_patch", "image_generation"]);
  assert.equal(result.results.length, 2);
  assert.equal(result.results.every(item => item.value.status === "pending_approval"), true);
});

test("ignores unknown tool names and limits model calls to three actions", async () => {
  let actions = 0;
  const ai = { run: async () => ({ tool_calls: [
    { name: "run_shell", arguments: { command: "whoami" } },
    { name: "list_workspace_files", arguments: {} },
    { name: "read_workspace_file", arguments: { path: "a.txt" } },
    { name: "generate_image", arguments: { prompt: "test image" } }
  ] }) };
  const result = await runWorkspaceFunctionCalls({
    ai, model: "test-model",
    messages: [{ role: "user", content: "List my files" }],
    userMessage: "List my files",
    ownerId: "owner-a",
    files: {
      list: async () => ({ objects: [] }),
      get: async () => ({ text: async () => "ok", httpMetadata: { contentType: "text/plain" }, size: 2 })
    },
    createAction: async () => { actions += 1; return { id: "should-not-exist" }; }
  });
  assert.equal(result.results.length, 3);
  assert.equal(result.results.some(item => item.tool === "run_shell"), false);
  assert.equal(actions, 0);
});
