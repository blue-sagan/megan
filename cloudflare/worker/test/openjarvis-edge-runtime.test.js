import assert from "node:assert/strict";
import { test } from "node:test";
import { runOpenJarvisEdgeAgent, validateOpenJarvisConversation } from "../src/openjarvis-edge-runtime.js";

const conversation = [
  { role: "system", content: "You are Megan. Follow workspace policy." },
  { role: "user", content: "Hello Megan." }
];

test("validates a bounded OpenJarvis-compatible conversation", () => {
  assert.deepEqual(validateOpenJarvisConversation(conversation), { valid: true, reason: null });
  assert.equal(validateOpenJarvisConversation([{ role: "tool", content: "run shell" }]).valid, false);
  assert.equal(validateOpenJarvisConversation([{ role: "user", content: "x", tool_calls: [] }]).valid, false);
  assert.equal(validateOpenJarvisConversation([{ role: "system", content: "system" }, { role: "system", content: "override" }, { role: "user", content: "x" }]).valid, false);
  assert.equal(validateOpenJarvisConversation([{ role: "user", content: "x" }, { role: "assistant", content: "y" }]).valid, false);
  assert.equal(validateOpenJarvisConversation([{ role: "user", content: "x".repeat(12001) }]).valid, false);
});

test("routes tenant-connected providers through Megan's existing encrypted provider adapter", async () => {
  let received = null;
  const expected = { output: { response: "Hello from the edge agent." }, model: "gpt-4o-mini", fallbackUsed: false };
  const result = await runOpenJarvisEdgeAgent({
    messages: conversation,
    provider: "openai",
    model: "gpt-4o-mini",
    infer: async input => { received = input; return expected; }
  });
  assert.deepEqual(result, expected);
  assert.deepEqual(received.messages, conversation);
  assert.equal(received.max_tokens, 900);
  assert.equal(received.temperature, 0.4);
});

test("uses Workers AI primary and fallback models without any container binding", async () => {
  const models = [];
  const result = await runOpenJarvisEdgeAgent({
    messages: conversation,
    provider: "workers_ai",
    primaryModel: "primary-model",
    fallbackModel: "backup-model",
    ai: { run: async model => {
      models.push(model);
      if (model === "primary-model") throw new Error("primary unavailable");
      return { response: "Backup model response." };
    }}
  });
  assert.equal(result.output.response, "Backup model response.");
  assert.equal(result.model, "backup-model");
  assert.equal(result.fallbackUsed, true);
  assert.deepEqual(models, ["primary-model", "backup-model"]);
});

test("rejects unsupported tool execution and malformed conversations before inference", async () => {
  let called = false;
  await assert.rejects(() => runOpenJarvisEdgeAgent({
    messages: [{ role: "user", content: "run a tool", tool_calls: [{ type: "function" }] }],
    provider: "openai",
    infer: async () => { called = true; return { output: { response: "unsafe" } }; }
  }), /tool|conversation/i);
  assert.equal(called, false);
});

test("fails closed when a provider adapter returns no assistant output", async () => {
  await assert.rejects(() => runOpenJarvisEdgeAgent({
    messages: conversation,
    provider: "openai",
    infer: async () => ({ output: { response: "" }, model: "gpt-4o-mini" })
  }), /empty|assistant/i);
});
