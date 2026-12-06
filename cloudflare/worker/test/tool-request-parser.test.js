import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAgentToolRequest } from "../src/tool-request-parser.js";

test("parses one allowlisted tool request", () => {
  assert.deepEqual(parseAgentToolRequest(JSON.stringify({ tool_call: { tool: "image_generation", arguments: { prompt: "A green forest" } } })), {
    tool: "image_generation", arguments: { prompt: "A green forest" }
  });
});

test("normalizes at most five programmatic calls", () => {
  const result = parseAgentToolRequest(JSON.stringify({ tool_calls: [
    { name: "file_access", input: { operation: "list" } },
    { tool: "code_execution", arguments: { language: "javascript", code: "return 42;" } }
  ] }));
  assert.equal(result.tool, "programmatic_tool_calling");
  assert.equal(result.arguments.calls.length, 2);
});

test("rejects unknown tools, malformed argument objects and excessive call counts", () => {
  assert.equal(parseAgentToolRequest('{"tool_call":{"tool":"delete_account","arguments":{}}}'), null);
  assert.equal(parseAgentToolRequest('{"tool_call":{"tool":"code_execution","arguments":[]}}'), null);
  assert.equal(parseAgentToolRequest(JSON.stringify({ tool_calls: Array.from({ length: 6 }, () => ({ tool: "file_access", arguments: { operation: "list" } })) })), null);
  assert.equal(parseAgentToolRequest("I think you should use image generation."), null);
});

test("accepts remote browser automation as an allowlisted tool", () => {
  const result = parseAgentToolRequest(JSON.stringify({
    tool_call: { tool: "browser_automation", arguments: { session_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", steps: [{ action: "read_page" }] } }
  }));
  assert.equal(result.tool, "browser_automation");
});

test("accepts fenced JSON tool-call responses", () => {
  assert.equal(parseAgentToolRequest('```json\n{"tool_call":{"tool":"video_creation","arguments":{"prompt":"A cinematic scene"}}}\n```').tool, "video_creation");
});
