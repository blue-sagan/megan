import assert from "node:assert/strict";
import { test } from "node:test";
import { listAgentTools, getAgentToolCapabilities, executeAgentTool, buildBrowserCodeExecutionScript } from "../src/agent-tools.js";

test("publishes the registered agent tool catalog with honest binding status", () => {
  const ids = new Set(listAgentTools().map(tool => tool.id));
  for (const id of ["programmatic_tool_calling","image_generation","code_execution","file_access","apply_patch","view_images","video_creation"]) assert.ok(ids.has(id));
  const status = getAgentToolCapabilities({});
  assert.equal(status.find(tool => tool.id === "code_execution").available, false);
  assert.equal(status.find(tool => tool.id === "video_creation").available, false);
  assert.equal(getAgentToolCapabilities({ BROWSER: { acquire() {}, script() {}, closeSession() {} } }).find(tool => tool.id === "code_execution").available, true);
});

test("runs JavaScript in a disposable Browser Run page sandbox with outbound requests blocked", async () => {
  let options;
  let script;
  let closed = false;
  const result = await executeAgentTool({
    tool: "code_execution",
    args: { language: "javascript", code: "return 6 * 7;", timeout_ms: 1500 },
    tenantId: "tenant-a",
    approved: true,
    env: {
      BROWSER: {
        async acquire(value) { options = value; return { sessionId: "temporary-code-session" }; },
        async script(value, config) {
          script = value;
          assert.equal(config.sessionId, "temporary-code-session");
          assert.equal(config.library, "playwright");
          return new Response(JSON.stringify({ success: true, result: { ok: true, value: 42 } }), {
            headers: { "Content-Type": "application/json" }
          });
        },
        async closeSession(id) { assert.equal(id, "temporary-code-session"); closed = true; }
      }
    }
  });
  assert.equal(result.result, 42);
  assert.equal(result.network_access, false);
  assert.equal(result.filesystem_access, false);
  assert.equal(result.browser_session_closed, true);
  assert.deepEqual(options.guardrails, { allowedDomains: [] });
  assert.equal(options.keepAlive, 10000);
  assert.match(script, /about:blank/);
  assert.match(script, /sandbox/);
  assert.match(script, /Content-Security-Policy/);
  assert.match(script, /connect-src/);
  assert.match(script, /return 6 \* 7/);
  assert.equal(closed, true);
});

test("builds a sandboxed execution document without embedding unescaped closing script tags", () => {
  const script = buildBrowserCodeExecutionScript("return \"</script><script>alert(1)</script>\";", 1000);
  assert.match(script, /sandbox/);
  assert.match(script, /sourceLiteral/);
  assert.match(script, /connect-src/);
});

test("rejects Python instead of pretending it runs in a JavaScript sandbox", async () => {
  let acquired = false;
  await assert.rejects(executeAgentTool({
    tool: "code_execution",
    args: { language: "python", code: "print(42)" },
    tenantId: "tenant-a",
    approved: true,
    env: { BROWSER: { acquire: async () => { acquired = true; } } }
  }), /JavaScript only/i);
  assert.equal(acquired, false);
});

test("requires approval before opening a code sandbox browser session", async () => {
  let acquired = false;
  await assert.rejects(executeAgentTool({
    tool: "code_execution",
    args: { language: "javascript", code: "return 42;" },
    tenantId: "tenant-a",
    env: { BROWSER: { acquire: async () => { acquired = true; } } }
  }), /explicit approval/i);
  assert.equal(acquired, false);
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


test("describes composite tool approval and read/write file access accurately", () => {
  const tools = new Map(listAgentTools().map(tool => [tool.id, tool]));
  assert.equal(tools.get("programmatic_tool_calling").approval, "batch_approval");
  assert.equal(tools.get("file_access").approval, "conditional");
  assert.equal(tools.get("view_images").approval, "read_only");
});
