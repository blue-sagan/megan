import assert from "node:assert/strict";
import { test } from "node:test";
import { listAgentTools, getAgentToolCapabilities, executeAgentTool } from "../src/agent-tools.js";

test("publishes the requested agent tool catalog with honest capability status", () => {
  const tools = listAgentTools();
  for (const id of ["programmatic_tool_calling","image_generation","code_execution","file_access","apply_patch","view_images","video_creation"]) {
    assert.ok(tools.some(tool => tool.id === id), `missing tool ${id}`);
  }
  const status = getAgentToolCapabilities({});
  assert.equal(status.find(tool => tool.id === "code_execution").available, false);
  assert.equal(status.find(tool => tool.id === "video_creation").available, false);
});

test("does not execute code when the isolated sandbox binding is missing", async () => {
  await assert.rejects(
    executeAgentTool({ tool: "code_execution", args: { code: "1+1" }, env: {}, approved: true, tenantId: "tenant-a" }),
    /isolated code sandbox is not configured/i
  );
});

test("rejects dangerous file paths before touching storage", async () => {
  let touched = false;
  await assert.rejects(
    executeAgentTool({ tool: "file_access", args: { operation: "read", path: "../other-tenant/secret.txt" }, env: { FILES: { list: async () => ({ objects: [] }), get: async () => { touched = true; } } }, tenantId: "tenant-a" }),
    /invalid file path/i
  );
  assert.equal(touched, false);
});

test("scopes file reads to the authenticated tenant prefix", async () => {
  let requestedKey = "";
  const result = await executeAgentTool({
    tool: "file_access",
    args: { operation: "read", path: "reports/summary.txt" },
    tenantId: "tenant-a",
    env: { FILES: { list: async () => ({ objects: [] }), get: async key => { requestedKey = key; return { text: async () => "ok" }; } } }
  });
  assert.equal(requestedKey, "tenant-a/reports/summary.txt");
  assert.equal(result.content, "ok");
});

test("applies patches only through the isolated sandbox adapter", async () => {
  let patch = "";
  const result = await executeAgentTool({
    tool: "apply_patch",
    args: { patch: "*** Begin Patch\n*** End Patch" },
    env: { CODE_SANDBOX: { applyPatch: async value => { patch = value; return { applied: true }; } } },
    approved: true,
    tenantId: "tenant-a"
  });
  assert.equal(patch, "*** Begin Patch\n*** End Patch");
  assert.deepEqual(result, { applied: true });
});
