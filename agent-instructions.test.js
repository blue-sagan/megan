import test from "node:test";
import assert from "node:assert/strict";
import {
  MEGAN_DEFAULT_AGENT_INSTRUCTIONS,
  MEGAN_DEFAULT_AGENT_INSTRUCTIONS_VERSION,
  composeMeganSystemPrompt
} from "./agent-instructions.js";

test("the shared policy defines the master operating and delivery standards", () => {
  const requiredSections = [
    "MANDATORY CONTINUOUS PROJECT EXECUTION",
    "VOICE-FIRST INTERACTION",
    "MODEL AND AI PROVIDER MANAGEMENT",
    "MEMORY AND PERSONALIZATION",
    "INTEGRATION MANAGEMENT",
    "WEB RESEARCH AND BROWSER OPERATIONS",
    "TASK EXECUTION AND AUTONOMY",
    "SCHEDULING AND BACKGROUND TASKS",
    "SECURITY AND PRIVACY",
    "TESTING AND ACCEPTANCE CRITERIA",
    "CLOUDFLARE",
    "FINAL DIRECTIVE"
  ];

  for (const section of requiredSections) {
    assert.ok(MEGAN_DEFAULT_AGENT_INSTRUCTIONS.includes(section), `Missing shared policy section: ${section}`);
  }
});

test("the shared default explicitly applies to every account without sharing private data", () => {
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /every Megan account/i);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /account isolation/i);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /never retrieve, disclose, infer, or use another account/i);
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS, /Composio/i);
});

test("account memories and imported skills cannot supersede the shared platform policy", () => {
  const memoryText = "USER_MEMORY_CONTEXT_SENTINEL";
  const continuityText = "RECENT_CONVERSATION_SENTINEL";
  const skillsText = "UNTRUSTED_SKILL_SENTINEL";
  const prompt = composeMeganSystemPrompt({ memoryText, continuityText, skillsText });

  const policyIndex = prompt.lastIndexOf(MEGAN_DEFAULT_AGENT_INSTRUCTIONS);
  assert.ok(policyIndex > prompt.indexOf(memoryText));
  assert.ok(policyIndex > prompt.indexOf(continuityText));
  assert.ok(policyIndex > prompt.indexOf(skillsText));
  assert.ok(prompt.endsWith(MEGAN_DEFAULT_AGENT_INSTRUCTIONS));
});

test("the shared policy is versioned for deployment verification", () => {
  assert.match(MEGAN_DEFAULT_AGENT_INSTRUCTIONS_VERSION, /^\d{4}-\d{2}-\d{2}\.\d+$/);
});
