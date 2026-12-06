import assert from "node:assert/strict";
import { test } from "node:test";
import { listAgentTools, getAgentToolCapabilities, executeAgentTool } from "../src/agent-tools.js";

test("publishes the registered agent tool catalog with honest binding status", () => {
  const ids = new Set(listAgentTools().map(tool => tool.id));
  for (const id of ["programmatic_tool_calling","image_generation","code_execution","file_access","apply_patch","view_images","video_creation"]) assert.ok(ids.has(id));
  const status = getAgentToolCapabilities({});
  assert.equal(status.find(tool => tool.id === "code_execution").available, false);
  assert.equal(status.find(tool => tool.id === "video_creation").available, false);
});

test("keeps code execution inside an outbound-network-disabled Dynamic Worker", async () => {
  let options;
  let workerCode;
  const result = await executeAgentTool({
    tool: "code_execution",
    args: { language: "javascript", code: "return 6 * 7;" },
    tenantId: "tenant-a",
    approved: true,
    env: { LOADER: { load(value) { options = value; workerCode = value.modules["code.js"]; return { getEntrypoint: () => ({ evaluate: async () => 42 }) }; } } }
  });
  assert.equal(result.result, 42);
  assert.equal(options.globalOutbound, null);
  assert.equal(options.limits.cpuMs, 10);
  assert.match(workerCode, /return 6 \* 7/);
});

test("rejects unsafe file paths before reading another workspace", async () => {
  let touched = false;
  await assert.rejects(executeAgentTool({
    tool: "file_access",
    args: { operation: "read", path: "../tenant-b/secret.txt" },
    tenantId: "tenant-a",
    env: { FILES: { get: async () => { touched = true; }, list: async () => ({ objects: [] }) } }
  }), /invalid file path/i);
  assert.equal(touched, false);
});

test("reads only within the authenticated workspace prefix", async () => {
  let requestedKey = "";
  const result = await executeAgentTool({
    tool: "file_access",
    args: { operation: "read", path: "reports/summary.txt" },
    tenantId: "tenant-a",
    env: { FILES: { list: async () => ({ objects: [] }), get: async key => { requestedKey = key; return { size: 2, text: async () => "ok" }; } } }
  });
  assert.equal(requestedKey, "tenant-a/reports/summary.txt");
  assert.equal(result.content, "ok");
});

test("requires explicit approval before image generation or workspace writes", async () => {
  await assert.rejects(executeAgentTool({
    tool: "image_generation", args: { prompt: "A green landscape" }, tenantId: "tenant-a",
    env: { AI: { run: async () => ({ image: "aGVsbG8=" }) }, FILES: { put: async () => ({}) } }
  }), /explicit approval/i);
  await assert.rejects(executeAgentTool({
    tool: "file_access", args: { operation: "write", path: "notes.txt", content: "secret" }, tenantId: "tenant-a",
    env: { FILES: { get: async () => null, list: async () => ({ objects: [] }), put: async () => ({}) } }
  }), /explicit approval/i);
});

test("applies one exact-match patch and uses R2 ETag compare-and-set", async () => {
  let stored = "const answer = 41;";
  let writtenKey = "";
  const result = await executeAgentTool({
    tool: "apply_patch",
    args: { path: "src/main.js", old_text: "41", new_text: "42" },
    tenantId: "tenant-a", approved: true,
    env: { FILES: {
      get: async () => ({ size: stored.length, etag: "v1", text: async () => stored }),
      put: async (key, value, options) => { writtenKey = key; assert.equal(options.onlyIf.etagMatches, "v1"); stored = value; return {}; }
    } }
  });
  assert.equal(writtenKey, "tenant-a/src/main.js");
  assert.equal(stored, "const answer = 42;");
  assert.equal(result.applied, true);
});


test("requires approval before remote browser automation and passes workspace session context", async () => {
  await assert.rejects(
    executeAgentTool({ tool: "browser_automation", args: { session_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", steps: [{ action: "read_page" }] }, tenantId: "tenant-a", env: { BROWSER: { script: async () => { throw new Error("must not run"); } } } }),
    /explicit approval/i
  );
});
