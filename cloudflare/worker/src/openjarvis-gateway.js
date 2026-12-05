const PROVIDERS = Object.freeze({
  openai: Object.freeze({ hostname: "api.openai.com", base_url: "https://api.openai.com", api_path: "/v1/chat/completions", default_model: "gpt-4o-mini" }),
  groq: Object.freeze({ hostname: "api.groq.com", base_url: "https://api.groq.com/openai", api_path: "/openai/v1/chat/completions", default_model: "llama-3.3-70b-versatile" }),
  openrouter: Object.freeze({ hostname: "openrouter.ai", base_url: "https://openrouter.ai/api", api_path: "/api/v1/chat/completions", default_model: "openai/gpt-4o-mini" })
});
const MAX_MESSAGES = 15;
const MAX_MESSAGE_CHARS = 12_000;
const MAX_TOTAL_CHARS = 80_000;

export function getOpenJarvisProvider(provider) {
  return typeof provider === "string" ? PROVIDERS[provider] || null : null;
}

export function isOpenJarvisEnabled(env, provider) {
  return env?.MEGAN_OPENJARVIS_ENABLED === "true" &&
    Boolean(env?.OPENJARVIS_RUNTIME?.idFromName && env?.OPENJARVIS_RUNTIME?.get) &&
    Boolean(getOpenJarvisProvider(provider));
}

export async function getOpenJarvisNamespaceName(tenantId) {
  if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 160) {
    throw new TypeError("A valid tenant ID is required.");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tenantId));
  const hex = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  return "tenant-" + hex;
}

export function isAllowedOpenJarvisEgressRequest(provider, requestUrl, method) {
  const config = getOpenJarvisProvider(provider);
  if (!config || method !== "POST" || typeof requestUrl !== "string") return false;
  try {
    const url = new URL(requestUrl);
    return url.protocol === "https:" && url.hostname === config.hostname &&
      !url.port && url.pathname === config.api_path && !url.search && !url.hash;
  } catch {
    return false;
  }
}

export function validateOpenJarvisChatPayload(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { valid: false, reason: "A chat object is required." };
  }
  if (!getOpenJarvisProvider(value.provider)) {
    return { valid: false, reason: "This provider is not enabled for the OpenJarvis runtime." };
  }
  if (Object.hasOwn(value, "tools") || Object.hasOwn(value, "tool_choice") || Object.hasOwn(value, "functions")) {
    return { valid: false, reason: "OpenJarvis is running without external tools." };
  }
  if (typeof value.model !== "string" || !value.model.trim() || value.model.length > 120 ||
      /[\r\n\0]/.test(value.model)) {
    return { valid: false, reason: "A valid model identifier is required." };
  }
  if (!Array.isArray(value.messages) || value.messages.length < 1 || value.messages.length > MAX_MESSAGES) {
    return { valid: false, reason: "The conversation contains an invalid number of messages." };
  }
  let totalChars = 0;
  for (let index = 0; index < value.messages.length; index += 1) {
    const message = value.messages[index];
    if (!message || typeof message !== "object" || Array.isArray(message) ||
        !["system", "user", "assistant"].includes(message.role) ||
        typeof message.content !== "string" ||
        message.content.length > MAX_MESSAGE_CHARS ||
        Object.hasOwn(message, "tool_calls") ||
        Object.hasOwn(message, "tool_call_id")) {
      return { valid: false, reason: "Only bounded system, user and assistant messages are permitted." };
    }
    if (message.role === "system" && index !== 0) {
      return { valid: false, reason: "System instructions must appear first." };
    }
    totalChars += message.content.length;
    if (totalChars > MAX_TOTAL_CHARS) {
      return { valid: false, reason: "The conversation exceeds the runtime size limit." };
    }
  }
  if (value.messages[value.messages.length - 1].role !== "user") {
    return { valid: false, reason: "The final conversation message must be from the user." };
  }
  return { valid: true, reason: null };
}

export async function requestOpenJarvisChat({ binding, tenantId, provider, model, messages }) {
  if (!binding || typeof binding.idFromName !== "function" || typeof binding.get !== "function") {
    throw new Error("The OpenJarvis runtime binding is unavailable.");
  }
  const validation = validateOpenJarvisChatPayload({ provider, model, messages });
  if (!validation.valid) throw new TypeError(validation.reason);
  const namespaceName = await getOpenJarvisNamespaceName(tenantId);
  const stub = binding.get(binding.idFromName(namespaceName));
  const response = await stub.fetch("https://openjarvis.internal/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ tenant_id: tenantId, provider, model, messages })
  });
  if (!response.ok) throw new Error("The OpenJarvis runtime could not complete this request.");
  const result = await response.json().catch(() => ({}));
  if (typeof result.reply !== "string" || !result.reply.trim() || result.reply.length > 8000) {
    throw new Error("The OpenJarvis runtime returned an invalid response.");
  }
  return { output: { response: result.reply.trim() }, model: "openjarvis:" + provider + ":" + model, fallbackUsed: false };
}

export const OPENJARVIS_LIMITS = Object.freeze({
  max_messages: MAX_MESSAGES,
  max_message_chars: MAX_MESSAGE_CHARS,
  max_total_chars: MAX_TOTAL_CHARS
});

export function validateOpenJarvisProviderRequest(provider, payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { valid: false, reason: "A model request object is required." };
  }
  const allowedKeys = new Set(["model", "messages", "temperature", "max_tokens", "stream"]);
  if (Object.keys(payload).some(key => !allowedKeys.has(key))) {
    return { valid: false, reason: "Only bounded, non-streaming chat requests are permitted." };
  }
  const chat = validateOpenJarvisChatPayload({
    provider,
    model: payload.model,
    messages: payload.messages,
    ...(Object.hasOwn(payload, "tools") ? { tools: payload.tools } : {}),
    ...(Object.hasOwn(payload, "tool_choice") ? { tool_choice: payload.tool_choice } : {}),
    ...(Object.hasOwn(payload, "functions") ? { functions: payload.functions } : {})
  });
  if (!chat.valid) return chat;
  if (payload.stream !== false ||
      !Number.isInteger(payload.max_tokens) || payload.max_tokens < 1 || payload.max_tokens > 900 ||
      typeof payload.temperature !== "number" || !Number.isFinite(payload.temperature) ||
      payload.temperature < 0 || payload.temperature > 1) {
    return { valid: false, reason: "Model generation settings are outside the allowed limits." };
  }
  return { valid: true, reason: null };
}
