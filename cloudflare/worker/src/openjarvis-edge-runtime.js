import { extractAssistantText, runWithModelFallback } from "./ai-core.js";

const MAX_MESSAGES = 15;
const MAX_MESSAGE_CHARS = 12_000;
const MAX_TOTAL_CHARS = 80_000;

/**
 * OpenJarvis-compatible, Cloudflare-native agent execution.
 *
 * The upstream Python runtime currently requires a container. This adapter
 * preserves the useful SimpleAgent-style conversation boundary while using
 * Megan's existing Workers AI and tenant-scoped provider adapters directly.
 * It deliberately has no shell, MCP, arbitrary URL, or tool-execution surface.
 */
export function validateOpenJarvisConversation(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) {
    return { valid: false, reason: "The agent conversation contains an invalid number of messages." };
  }

  let total = 0;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return { valid: false, reason: `Agent message ${index} must be an object.` };
    }
    if (!["system", "user", "assistant"].includes(message.role) || typeof message.content !== "string" || message.content.length > MAX_MESSAGE_CHARS) {
      return { valid: false, reason: `Agent message ${index} has an unsupported role or content shape.` };
    }
    if (["tool_calls", "tool_call_id", "function_call", "functions", "tools", "tool_choice"].some(key => Object.hasOwn(message, key))) {
      return { valid: false, reason: "Tool execution is disabled in the edge agent runtime." };
    }
    if (message.role === "system" && index !== 0) {
      return { valid: false, reason: "Agent system instructions must appear first." };
    }
    total += message.content.length;
    if (total > MAX_TOTAL_CHARS) {
      return { valid: false, reason: "The agent conversation exceeds its size limit." };
    }
  }

  if (messages[messages.length - 1].role !== "user") {
    return { valid: false, reason: "The final agent message must be from the user." };
  }
  return { valid: true, reason: null };
}

export async function runOpenJarvisEdgeAgent({
  messages,
  provider,
  model,
  infer,
  ai,
  primaryModel,
  fallbackModel
}) {
  const validation = validateOpenJarvisConversation(messages);
  if (!validation.valid) throw new TypeError(validation.reason);

  const safeMessages = messages.map(({ role, content }) => ({ role, content }));
  let inference;
  if (provider !== "workers_ai" && typeof infer === "function") {
    inference = await infer({ messages: safeMessages, max_tokens: 900, temperature: 0.4 });
  } else if (provider === "workers_ai") {
    inference = await runWithModelFallback(ai, {
      messages: safeMessages,
      max_tokens: 900,
      temperature: 0.4
    }, { primaryModel, fallbackModel });
  } else {
    throw new Error("The selected workspace provider is not available to the edge agent.");
  }

  const text = extractAssistantText(inference?.output ?? inference?.text ?? inference);
  if (!text) throw new Error("The edge agent provider returned an empty assistant response.");

  return {
    ...inference,
    output: { response: text },
    model: typeof inference.model === "string" && inference.model ? inference.model : model || provider,
    fallbackUsed: inference.fallbackUsed === true
  };
}

export const OPENJARVIS_EDGE_LIMITS = Object.freeze({
  max_messages: MAX_MESSAGES,
  max_message_chars: MAX_MESSAGE_CHARS,
  max_total_chars: MAX_TOTAL_CHARS,
  external_tools: false,
  containers_required: false
});
