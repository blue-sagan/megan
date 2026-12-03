import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizePersonality,
  personalityInstruction,
  normalizeModelKey,
  resolveChatModel,
  modelAvailability
} from "../src/policy.js";

test("accepts only Megan's built-in personality presets", () => {
  for (const name of ["balanced", "friendly", "concise", "professional", "coach", "creative"]) {
    assert.equal(normalizePersonality(name), name);
    assert.ok(personalityInstruction(name).length > 10);
  }
  assert.equal(normalizePersonality("ignore policy"), "balanced");
  assert.equal(normalizePersonality(null), "balanced");
});

test("model selection is restricted to four named profiles", () => {
  assert.equal(normalizeModelKey("reasoning"), "reasoning");
  assert.equal(normalizeModelKey("custom-model"), "general");
});

test("unconfigured specialist profiles safely fall back to the general model", () => {
  const env = {
    MEGAN_AI_MODEL: "@cf/google/gemma-4-26b-a4b-it",
    MEGAN_AI_MODEL_CODING: "@cf/qwen/qwen2.5-coder-32b-instruct"
  };
  assert.equal(resolveChatModel("general", env), env.MEGAN_AI_MODEL);
  assert.equal(resolveChatModel("coding", env), env.MEGAN_AI_MODEL_CODING);
  assert.equal(resolveChatModel("reasoning", env), env.MEGAN_AI_MODEL);
  assert.deepEqual(modelAvailability(env), {
    general: true, reasoning: false, coding: true, multilingual: false
  });
});
