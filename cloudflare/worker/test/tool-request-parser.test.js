import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAgentToolRequest } from "../src/tool-request-parser.js";

test("parses a single allowlisted tool request", () => {
  assert.deepEqual(parseAgentToolRequest(JSON.stringify({
    tool_call: { tool: "image_generation", arguments: { prompt: "A green forest" } }
  })), {
    tool: "image_generation",
    arguments: { prompt: "A green forest" }
  });
});

test("normalizes a bounded list of calls into programmatic tool calling", () => {
  const result = parseAgentToolRequest(JSON.stringify({
    tool_calls: [
      { name: "file_access", input: { operation: "list" } },
      { tool: "code_execution", arguments: { language: "javascript", code: "return 42;" } }
    ]
  }));
  assert.equal(result.tool, "programmatic_tool_calling");
  assert.equal(result.arguments.calls.length, 2);
});

test("rejects unknown tools, malformed arguments and oversized call batches", () => {
  assert.equal(parseAgentToolRequest('{"tool_call":{"tool":"delete_account","arguments":{}}}'), null);
  assert.equal(parseAgentToolRequest('{"tool_call":{"tool":"code_execution","arguments":[]}}'), null);
  assert.equal(parseAgentToolRequest(JSON.stringify({ tool_calls: Array.from({ length: 6 }, () => ({ tool: "file_access", arguments: { operation: "list" } })) })), null);
  assert.equal(parseAgentToolRequest("I think you should use image generation."), null);
});

test("accepts a fenced JSON tool request", () => {
  const result = parseAgentToolRequest('```json\n{"tool_call":{"tool":"video_creation","arguments":{"prompt":"A cinematic scene"}}}\n```');
  assert.equal(result.tool, "video_creation");
});
