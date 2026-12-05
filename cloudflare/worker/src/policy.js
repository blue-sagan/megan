import { classifyPcControlAction, PC_CONTROL_ACTIONS, PC_CONTROL_RISK_ACTIONS } from "./execution-mode.js";

const AUTOMATIC_ACTIONS = new Set([
  "read_messages",
  "summarize_reviews",
  "research_web",
  "compare_prices",
  "prepare_form",
  "prepare_booking",
  "prepare_expense_report",
  "draft_reply",
  "workflow_run"
]);

const APPROVAL_ACTIONS = new Set([
  "send_message",
  "send_whatsapp_message",
  "submit_form",
  "book_travel",
  "submit_expense_report",
  "purchase_item",
  "publish_post",
  "reply_review",
  "launch_app"
]);

const BLOCKED_ACTIONS = new Set([
  "run_command",
  "delete_file",
  "delete_account",
  "change_password",
  "transfer_money",
  "execute_payment",
  "install_software",
  "edit_file",
  "run_tests"
]);

export function classifyAction(kind, executionMode = "work") {
  if (kind === "pc_control") return "blocked";
  if (PC_CONTROL_ACTIONS.includes(kind) || PC_CONTROL_RISK_ACTIONS.includes(kind)) return classifyPcControlAction(executionMode, kind);
  if (typeof kind !== "string" || BLOCKED_ACTIONS.has(kind)) return "blocked";
  if (AUTOMATIC_ACTIONS.has(kind)) return "auto";
  if (APPROVAL_ACTIONS.has(kind)) return "requires_approval";
  return "blocked";
}


const PERSONALITY_PROMPTS = Object.freeze({
  balanced: "Use a balanced, natural tone with enough detail to be useful.",
  friendly: "Use a warm, friendly and encouraging tone without being overly familiar.",
  concise: "Prefer short, direct answers. Keep essential caveats and steps.",
  professional: "Use a polished, professional tone and clear structure.",
  coach: "Act as a practical coach: break goals into achievable steps and encourage progress without being patronising.",
  creative: "Offer imaginative options while clearly separating facts from ideas."
});

export function normalizePersonality(value) {
  return typeof value === "string" && Object.hasOwn(PERSONALITY_PROMPTS, value) ? value : "balanced";
}

export function personalityInstruction(value) {
  return PERSONALITY_PROMPTS[normalizePersonality(value)];
}

export function availablePersonalities() {
  return Object.keys(PERSONALITY_PROMPTS);
}
