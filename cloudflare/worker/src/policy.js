const AUTOMATIC_ACTIONS = new Set([
  "read_messages",
  "summarize_reviews",
  "research_web",
  "compare_prices",
  "prepare_form",
  "prepare_booking",
  "prepare_expense_report",
  "draft_reply"
]);

const APPROVAL_ACTIONS = new Set([
  "send_message",
  "submit_form",
  "book_travel",
  "submit_expense_report",
  "purchase_item",
  "publish_post",
  "reply_review"
]);

const BLOCKED_ACTIONS = new Set([
  "run_command",
  "delete_file",
  "delete_account",
  "change_password",
  "transfer_money",
  "execute_payment",
  "install_software",
  "launch_app",
  "edit_file",
  "run_tests"
]);

export function classifyAction(kind) {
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

const MODEL_ENV_KEYS = Object.freeze({
  general: "MEGAN_AI_MODEL",
  reasoning: "MEGAN_AI_MODEL_REASONING",
  coding: "MEGAN_AI_MODEL_CODING",
  multilingual: "MEGAN_AI_MODEL_MULTILINGUAL"
});

export function normalizePersonality(value) {
  return typeof value === "string" && Object.hasOwn(PERSONALITY_PROMPTS, value)
    ? value
    : "balanced";
}

export function personalityInstruction(value) {
  return PERSONALITY_PROMPTS[normalizePersonality(value)];
}

export function normalizeModelKey(value) {
  return typeof value === "string" && Object.hasOwn(MODEL_ENV_KEYS, value)
    ? value
    : "general";
}

export function resolveChatModel(value, env = {}) {
  const key = normalizeModelKey(value);
  const configured = env[MODEL_ENV_KEYS[key]];
  if (typeof configured === "string" && configured.trim() && configured.trim().length <= 160) {
    return configured.trim();
  }
  const fallback = env.MEGAN_AI_MODEL;
  return typeof fallback === "string" && fallback.trim()
    ? fallback.trim()
    : "@cf/google/gemma-4-26b-a4b-it";
}

export function modelAvailability(env = {}) {
  return Object.fromEntries(Object.entries(MODEL_ENV_KEYS).map(([key, envName]) => [
    key,
    key === "general"
      ? true
      : typeof env[envName] === "string" && env[envName].trim().length > 0
  ]));
}
