import assert from "node:assert/strict";
import { test } from "node:test";

import { ALLOWED_APP_IDS, classifyAction } from "../src/policy.js";

test("classifies only the explicitly listed read and draft actions as automatic", () => {
  for (const kind of ["read_messages", "summarize_reviews", "research_web", "draft_reply"]) {
    assert.equal(classifyAction(kind), "auto", kind);
  }
});

test("requires approval for consequential supported actions", () => {
  for (const kind of ["send_message", "publish_post", "reply_review", "edit_file", "launch_app", "run_tests"]) {
    assert.equal(classifyAction(kind), "requires_approval", kind);
  }
});

test("blocks unknown and high-risk actions by default", () => {
  for (const kind of ["run_command", "delete_file", "delete_account", "change_password", "transfer_money", "install_software", "unknown"]) {
    assert.equal(classifyAction(kind), "blocked", kind);
  }
});

test("the desktop application allowlist contains only the four reviewed app IDs", () => {
  assert.deepEqual([...ALLOWED_APP_IDS].sort(), ["calculator", "explorer", "notepad", "vscode"]);
});
