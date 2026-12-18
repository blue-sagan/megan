import test from "node:test";
import assert from "node:assert/strict";
import { buildChatMessageRows } from "../src/chat/persistence.js";

test("chat bulk-insert rows have the same keys and a nullable user model", () => {
  const rows = buildChatMessageRows({
    userId: "d8c83d86-e2cb-4f11-a12b-9198b2ed7a50",
    conversationId: "17f3fd0b-2ac6-4096-901e-a2730032350d",
    userContent: "Open Spotify",
    assistantContent: "I can help with that.",
    model: "cloudflare · qwen"
  });

  assert.deepEqual(Object.keys(rows[0]).sort(), Object.keys(rows[1]).sort());
  assert.equal(rows[0].model, null);
  assert.equal(rows[1].model, "cloudflare · qwen");
});
