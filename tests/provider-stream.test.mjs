import test from "node:test";
import assert from "node:assert/strict";
import { consumeProviderStream } from "../src/agent/providerStream.ts";

function makeEventStream(blocks) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const block of blocks) controller.enqueue(encoder.encode(block));
      controller.close();
    }
  }), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

test("OpenAI-compatible SSE returns accumulated assistant text and streams each token delta", async () => {
  const seen = [];
  const response = makeEventStream([
    'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"world."},"finish_reason":"stop"}]}\n\n',
    "data: [DONE]\n\n"
  ]);
  const result = await consumeProviderStream(response, { protocol: "openai", onToken: token => seen.push(token) });
  assert.equal(result.choices[0].message.content, "Hello world.");
  assert.deepEqual(seen, ["Hello ", "world."]);
});

test("OpenAI-compatible SSE reconstructs streamed Composio tool arguments", async () => {
  const response = makeEventStream([
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-1","function":{"name":"GMAIL_SEND_EMAIL","arguments":"{\\"to\\":"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"person@example.com\\",\\"subject\\":\\"Hello\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
    "data: [DONE]\n\n"
  ]);
  const result = await consumeProviderStream(response, { protocol: "openai" });
  const call = result.choices[0].message.tool_calls[0];
  assert.equal(call.function.name, "GMAIL_SEND_EMAIL");
  assert.deepEqual(JSON.parse(call.function.arguments), { to: "person@example.com", subject: "Hello" });
});

test("Anthropic SSE accumulates text and tool-use JSON input", async () => {
  const seen = [];
  const response = makeEventStream([
    'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12}}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Done safely."}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tool-1","name":"GMAIL_SEND_EMAIL","input":{}}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"to\\":\\"person@example.com\\"}"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":9}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n'
  ]);
  const result = await consumeProviderStream(response, { protocol: "anthropic", onToken: token => seen.push(token) });
  assert.deepEqual(seen, ["Done safely."]);
  assert.equal(result.usage.input_tokens, 12);
  assert.equal(result.usage.output_tokens, 9);
  assert.deepEqual(result.content.find(block => block.type === "tool_use").input, { to: "person@example.com" });
});

test("JSON-only compatible endpoints are still accepted when a provider ignores stream mode", async () => {
  const seen = [];
  const response = new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Buffered response" } }] }), {
    headers: { "content-type": "application/json" }
  });
  const result = await consumeProviderStream(response, { protocol: "openai", onToken: token => seen.push(token) });
  assert.equal(result.choices[0].message.content, "Buffered response");
  assert.deepEqual(seen, ["Buffered response"]);
});


test("provider stream reader rejects promptly when the per-attempt signal aborts", async () => {
  const controller = new AbortController();
  let cancelled = false;
  const response = new Response(new ReadableStream({
    pull() {},
    cancel() { cancelled = true; }
  }), { headers: { "content-type": "text/event-stream" } });
  const pending = consumeProviderStream(response, { protocol: "openai", signal: controller.signal });
  controller.abort(new Error("Provider attempt timed out."));
  await assert.rejects(pending, /timed out/i);
  assert.equal(cancelled, true);
});
