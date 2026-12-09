import test from "node:test";
import assert from "node:assert/strict";
import { buildMemoryContext, shouldAutoRemember, normalizeMemory } from "../web/memory-utils.js";

test("normalizes and validates memory text", () => {
  assert.equal(normalizeMemory("  I prefer concise answers.  "), "I prefer concise answers.");
  assert.throws(() => normalizeMemory("   "), /Memory cannot be empty/);
  assert.throws(() => normalizeMemory("My password is hidden"), /Do not store passwords/);
  assert.throws(() => normalizeMemory("x".repeat(4001)), /4000 characters/);
});

test("builds a bounded context from retrieved memories", () => {
  const result = buildMemoryContext([
    { content: "Prefers concise answers", memory_type: "preference" },
    { content: "Works on Megan", memory_type: "project" }
  ]);
  assert.match(result, /Prefers concise answers/);
  assert.match(result, /Works on Megan/);
  assert.match(result, /user-owned memories/i);
});

test("only explicit remember requests trigger automatic memory capture", () => {
  assert.equal(shouldAutoRemember("Remember that I prefer dark mode"), true);
  assert.equal(shouldAutoRemember("I prefer dark mode"), false);
  assert.equal(shouldAutoRemember("My password is abc123"), false);
});
