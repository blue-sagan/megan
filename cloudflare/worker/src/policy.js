const AUTOMATIC_ACTIONS = new Set([
  "read_messages",
  "summarize_reviews",
  "research_web",
  "draft_reply"
]);

const APPROVAL_ACTIONS = new Set([
  "send_message",
  "publish_post",
  "reply_review",
  "edit_file",
  "launch_app",
  "run_tests"
]);

export const ALLOWED_APP_IDS = new Set([
  "notepad",
  "calculator",
  "explorer",
  "vscode"
]);

export function classifyAction(kind) {
  if (AUTOMATIC_ACTIONS.has(kind)) return "auto";
  if (APPROVAL_ACTIONS.has(kind)) return "requires_approval";
  return "blocked";
}
