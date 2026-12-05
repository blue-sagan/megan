import assert from "node:assert/strict";
import { test } from "node:test";

import { parseDuckDuckGoResults, prepareTask } from "../src/research.js";

test("parses safe DuckDuckGo result links, titles and snippets", () => {
  const html = `
    <div class="result">
      <a class="result__a" href="https://example.com/research">Example <b>Research</b></a>
      <a class="result__snippet">A useful overview of the topic.</a>
    </div>
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fguide%3Futm_source%3Dsearch">Example Guide</a>
      <div class="result__snippet">A second source with details.</div>
    </div>
  `;

  assert.deepEqual(parseDuckDuckGoResults(html), [
    {
      title: "Example Research",
      url: "https://example.com/research",
      snippet: "A useful overview of the topic."
    },
    {
      title: "Example Guide",
      url: "https://example.org/guide?utm_source=search",
      snippet: "A second source with details."
    }
  ]);
});

test("rejects unsafe and duplicate result URLs and respects the result limit", () => {
  const html = `
    <a class="result__a" href="javascript:alert(1)">Unsafe</a>
    <a class="result__snippet">Unsafe link.</a>
    <a class="result__a" href="https://example.com/same">First</a>
    <a class="result__snippet">First result.</a>
    <a class="result__a" href="https://example.com/same">Duplicate</a>
    <a class="result__snippet">Duplicate result.</a>
    <a class="result__a" href="https://example.net/another">Second</a>
    <a class="result__snippet">Second result.</a>
  `;

  const results = parseDuckDuckGoResults(html, 1);
  assert.equal(results.length, 1);
  assert.equal(results[0].url, "https://example.com/same");
});

test("runs bounded web research and passes the retrieved sources to cloud AI", async () => {
  let requestedUrl = "";
  let aiInput = null;
  const fetchImpl = async (url, options) => {
    requestedUrl = String(url);
    assert.equal(options.redirect, "follow");
    assert.match(options.headers.Accept, /text\/html/);
    return new Response(`
      <a class="result__a" href="https://example.com/source">Source</a>
      <a class="result__snippet">Evidence from the source page.</a>
    `, { status: 200, headers: { "Content-Type": "text/html" } });
  };
  const ai = {
    run: async (model, input) => {
      aiInput = { model, input };
      return { response: "Research summary with one cited source: https://example.com/source" };
    }
  };

  const result = await prepareTask(
    "research_web",
    "Research online-first personal assistants",
    "Focus on safe task execution.",
    { ai, fetchImpl, model: "@cf/test/model" }
  );

  assert.match(requestedUrl, /html\.duckduckgo\.com\/html/);
  assert.match(new URL(requestedUrl).searchParams.get("q"), /Research online-first personal assistants/);
  assert.equal(aiInput.model, "@cf/test/model");
  assert.match(aiInput.input.messages[0].content, /Do not invent sources/);
  assert.match(aiInput.input.messages[1].content, /https:\/\/example.com\/source/);
  assert.equal(result.mode, "web_research");
  assert.equal(result.sources.length, 1);
  assert.match(result.text, /Research summary/);
});

test("prepares a form from user-supplied details without accessing external sites", async () => {
  let fetchCalled = false;
  let aiInput = null;
  const result = await prepareTask(
    "prepare_form",
    "Prepare an expense reimbursement form",
    "Amount: KES 4,500. Date: 2026-12-01. Purpose: transport.",
    {
      ai: {
        run: async (_model, input) => {
          aiInput = input;
          return { response: "Draft fields: amount KES 4,500; date 2026-12-01; purpose transport." };
        }
      },
      fetchImpl: async () => { fetchCalled = true; throw new Error("Unexpected web request"); }
    }
  );

  assert.equal(fetchCalled, false);
  assert.equal(result.mode, "draft_only");
  assert.deepEqual(result.sources, []);
  assert.match(aiInput.messages[1].content, /KES 4,500/);
  assert.match(result.text, /Draft fields/);
});

test("does not fabricate results when search produces no usable sources", async () => {
  await assert.rejects(
    prepareTask(
      "research_web",
      "Find current pricing",
      "",
      {
        ai: { run: async () => ({ response: "This must not be called." }) },
        fetchImpl: async () => new Response("<html><body>Blocked</body></html>", { status: 200 })
      }
    ),
    /No usable search results/
  );
});

test("rejects unrecognized task types", async () => {
  await assert.rejects(
    prepareTask("delete_account", "Delete account", "", { ai: { run: async () => ({response:""}) } }),
    /not an executable preparation task/
  );
});

test("routes draft preparation through a specialist and configured fallback model", async () => {
  const calls = [];
  const result = await prepareTask(
    "prepare_booking",
    "Plan a hotel booking",
    "Draft an itinerary only.",
    {
      ai: { run: async (model) => {
        calls.push(model);
        if (model === "primary-model") throw new Error("primary unavailable");
        return { response: "Draft itinerary prepared." };
      }},
      model: "primary-model",
      fallbackModel: "fallback-model"
    }
  );
  assert.deepEqual(calls, ["primary-model", "fallback-model"]);
  assert.equal(result.agent, "planner");
  assert.equal(result.model, "fallback-model");
  assert.equal(result.fallback_used, true);
  assert.equal(result.mode, "draft_only");
});


test("runs task preparation through the tenant-selected provider without Workers AI", async () => {
  let inferenceRequest = null;
  const result = await prepareTask(
    "draft_reply",
    "Draft a customer reply",
    "Acknowledge the delay and apologise.",
    {
      infer: async request => {
        inferenceRequest = request;
        return { output: { response: "We apologise for the delay." }, model: "openai:gpt-4o-mini", fallbackUsed: false };
      }
    }
  );
  assert.equal(result.text, "We apologise for the delay.");
  assert.equal(result.model, "openai:gpt-4o-mini");
  assert.equal(result.fallback_used, false);
  assert.ok(inferenceRequest.messages.some(message => message.role === "user"));
});

test("applies the platform-wide Megan master instructions to scheduled and manual AI task preparation", async () => {
  let systemPrompt = "";
  await prepareTask(
    "prepare_form",
    "Prepare a draft form",
    "Draft only.",
    { ai: { run: async (_model, input) => {
      systemPrompt = input.messages[0].content;
      return { response: "Draft ready." };
    }}}
  );
  assert.match(systemPrompt, /MEGAN AI — MASTER AGENT INSTRUCTION GUIDE/);
  assert.match(systemPrompt, /End-to-end project execution/);
  assert.match(systemPrompt, /Approval required/);
  assert.match(systemPrompt, /Do not submit, send, confirm, purchase/);
});
