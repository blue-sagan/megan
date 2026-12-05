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
    /dynamic workers are not configured/i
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

test("applies exact-match patches only within the authenticated workspace", async () => {
  let stored = "const answer = 41;";
  let writtenKey = "";
  const result = await executeAgentTool({
    tool: "apply_patch",
    args: { path: "src/main.js", old_text: "41", new_text: "42" },
    env: {
      FILES: {
        get: async key => ({ size: stored.length, etag: "etag-1", text: async () => stored }),
        put: async (key, value, options) => { writtenKey = key; stored = value; assert.equal(options.onlyIf.etagMatches, "etag-1"); return {}; }
      }
    },
    approved: true,
    tenantId: "tenant-a"
  });
  assert.equal(writtenKey, "tenant-a/src/main.js");
  assert.equal(stored, "const answer = 42;");
  assert.equal(result.applied, true);
});

test("writes text files only under the authenticated workspace prefix", async () => {
  let writtenKey = "";
  let writtenContent = "";
  const result = await executeAgentTool({
    tool: "file_access",
    args: { operation: "write", path: "notes/plan.txt", content: "approved content" },
    tenantId: "tenant-a",
    env: { FILES: {
      list: async () => ({ objects: [] }),
      get: async () => null,
      put: async (key, content, options) => { writtenKey = key; writtenContent = content; assert.equal(options.onlyIf.etagDoesNotMatch, "*"); return {}; }
    } }
  });
  assert.equal(writtenKey, "tenant-a/notes/plan.txt");
  assert.equal(writtenContent, "approved content");
  assert.equal(result.written, true);
});

test("executes approved JavaScript only in a network-isolated Dynamic Worker", async () => {
  let workerCode;
  let options;
  const result = await executeAgentTool({
    tool: "code_execution",
    args: { language: "javascript", code: "return 6 * 7;" },
    tenantId: "tenant-a",
    approved: true,
    env: {
      LOADER: {
        load(value) {
          options = value;
          workerCode = value.modules["code.js"];
          return { getEntrypoint(name) {
            assert.equal(name, "Code");
            return { evaluate: async () => 42 };
          } };
        }
      }
    }
  });
  assert.equal(result.result, 42);
  assert.equal(options.globalOutbound, null);
  assert.equal(options.limits.cpuMs, 10);
  assert.match(workerCode, /return 6 \* 7/);
});

test("stores generated images in the current workspace R2 prefix", async () => {
  let savedKey = "";
  let savedType = "";
  const result = await executeAgentTool({
    tool: "image_generation",
    args: { prompt: "A clean geometric green abstract landscape" },
    tenantId: "tenant-a",
    approved: true,
    env: {
      AI: { run: async model => {
        assert.equal(model, "@cf/black-forest-labs/flux-1-schnell");
        return { image: "aGVsbG8=" };
      } },
      FILES: { put: async (key, bytes, options) => {
        savedKey = key;
        savedType = options.httpMetadata.contentType;
        assert.equal(new TextDecoder().decode(bytes), "hello");
      } }
    }
  });
  assert.match(savedKey, /^tenant-a\/generated-images\/[a-f0-9-]{36}\.jpg$/);
  assert.equal(savedType, "image/jpeg");
  assert.match(result.image_path, /^generated-images\//);
});

test("routes approved video creation through Cloudflare AI Gateway", async () => {
  let modelName = "";
  let input;
  let savedKey = "";
  const result = await executeAgentTool({
    tool: "video_creation",
    args: { prompt: "A cinematic product reveal with soft studio lighting", duration_seconds: 8 },
    tenantId: "tenant-a",
    approved: true,
    env: {
      AI: { run: async (model, args) => {
        modelName = model;
        input = args;
        return { state: "Completed", result: { video: "https://examples.aig.cloudflare.com/video.mp4" } };
      } },
      FILES: { put: async (key, bytes, options) => {
        savedKey = key;
        assert.equal(new TextDecoder().decode(bytes), "video-data");
        assert.equal(options.httpMetadata.contentType, "video/mp4");
      } }
    },
    fetchImpl: async url => {
      assert.equal(String(url), "https://examples.aig.cloudflare.com/video.mp4");
      return new Response("video-data", { headers: { "Content-Type": "video/mp4", "Content-Length": "10" } });
    }
  });
  assert.equal(modelName, "black-forest-labs/flux-3-video");
  assert.equal(input.duration, 8);
  assert.equal(input.mode, "t2v");
  assert.match(savedKey, /^tenant-a\/generated-videos\/[a-f0-9-]{36}\.mp4$/);
  assert.match(result.video_path, /^generated-videos\//);
});

test("uses the Python Workers compatibility flag and default entrypoint", async () => {
  let options;
  let entrypointName = "unset";
  const result = await executeAgentTool({
    tool: "code_execution",
    args: { language: "python", code: "return 42" },
    tenantId: "tenant-a",
    approved: true,
    env: { LOADER: { load(value) {
      options = value;
      return { getEntrypoint(name) {
        entrypointName = name;
        return { evaluate: async () => 42 };
      } };
    } } }
  });
  assert.deepEqual(options.compatibilityFlags, ["python_workers"]);
  assert.equal(options.mainModule, "code.py");
  assert.match(options.modules["code.py"], /class Default\(WorkerEntrypoint\)/);
  assert.equal(entrypointName, undefined);
  assert.equal(result.result, 42);
});
