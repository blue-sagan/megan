import { runWithModelFallback } from "./ai-core.js";
const PROVIDERS = Object.freeze({
  openai: { name: "OpenAI", origin: "https://api.openai.com", modelsPath: "/v1/models", chatPath: "/v1/chat/completions", auth: "bearer", defaultModel: "gpt-4o-mini" },
  groq: { name: "Groq", origin: "https://api.groq.com", modelsPath: "/openai/v1/models", chatPath: "/openai/v1/chat/completions", auth: "bearer", defaultModel: "llama-3.3-70b-versatile" },
  openrouter: { name: "OpenRouter", origin: "https://openrouter.ai", modelsPath: "/api/v1/models", chatPath: "/api/v1/chat/completions", auth: "bearer", defaultModel: "openai/gpt-4o-mini" },
  anthropic: { name: "Anthropic", origin: "https://api.anthropic.com", modelsPath: "/v1/models", auth: "anthropic", defaultModel: "claude-3-5-haiku-latest" },
  gemini: { name: "Google Gemini", origin: "https://generativelanguage.googleapis.com", modelsPath: "/v1beta/models", auth: "google", defaultModel: "gemini-2.0-flash" },
  mistral: { name: "Mistral AI", origin: "https://api.mistral.ai", modelsPath: "/v1/models", chatPath: "/v1/chat/completions", auth: "bearer", defaultModel: "mistral-small-latest" },
  deepseek: { name: "DeepSeek", origin: "https://api.deepseek.com", modelsPath: "/v1/models", chatPath: "/v1/chat/completions", auth: "bearer", defaultModel: "deepseek-chat" },
  xai: { name: "xAI", origin: "https://api.x.ai", modelsPath: "/v1/models", chatPath: "/v1/chat/completions", auth: "bearer", defaultModel: "grok-3-mini" },
  together: { name: "Together AI", origin: "https://api.together.xyz", modelsPath: "/v1/models", chatPath: "/v1/chat/completions", auth: "bearer", defaultModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo" },
  fireworks: { name: "Fireworks AI", origin: "https://api.fireworks.ai", modelsPath: "/inference/v1/models", chatPath: "/inference/v1/chat/completions", auth: "bearer", defaultModel: "accounts/fireworks/models/llama-v3p3-70b-instruct" },
  cerebras: { name: "Cerebras", origin: "https://api.cerebras.ai", modelsPath: "/v1/models", chatPath: "/v1/chat/completions", auth: "bearer", defaultModel: "llama-3.3-70b" },
  perplexity: { name: "Perplexity", origin: "https://api.perplexity.ai", modelsPath: "/models", chatPath: "/chat/completions", auth: "bearer", defaultModel: "sonar" },
  nvidia: { name: "NVIDIA NIM", origin: "https://integrate.api.nvidia.com", modelsPath: "/v1/models", chatPath: "/v1/chat/completions", auth: "bearer", defaultModel: "meta/llama-3.3-70b-instruct" },
  sambanova: { name: "SambaNova", origin: "https://api.sambanova.ai", modelsPath: "/v1/models", chatPath: "/v1/chat/completions", auth: "bearer", defaultModel: "Meta-Llama-3.3-70B-Instruct" },
  huggingface: { name: "Hugging Face", origin: "https://router.huggingface.co", modelsPath: "/v1/models", chatPath: "/v1/chat/completions", auth: "bearer", defaultModel: "meta-llama/Llama-3.3-70B-Instruct" },
  cohere: { name: "Cohere", origin: "https://api.cohere.ai", modelsPath: "/v1/models", chatPath: "/compatibility/v1/chat/completions", auth: "bearer", defaultModel: "command-a-plus-05-2026" },
  nebius: { name: "Nebius AI Studio", origin: "https://api.studio.nebius.ai", modelsPath: "/v1/models", chatPath: "/v1/chat/completions", auth: "bearer", defaultModel: "meta-llama/Meta-Llama-3.1-70B-Instruct" },
  deepinfra: { name: "DeepInfra", origin: "https://api.deepinfra.com", modelsPath: "/v1/openai/models", chatPath: "/v1/openai/chat/completions", auth: "bearer", defaultModel: "meta-llama/Meta-Llama-3.1-70B-Instruct" }
});
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
function normalizeKey(key) {
  if (!(key instanceof Uint8Array) || key.byteLength !== 32) throw new TypeError("A 256-bit encryption key is required.");
  return key;
}
export function decodeProviderEncryptionKey(value) {
  if (typeof value !== "string" || !value.trim()) throw new Error("The provider credential encryption key is not configured.");
  const key = fromBase64Url(value.trim());
  return normalizeKey(key);
}
export async function encryptProviderSecret(secret, encryptionKey) {
  if (typeof secret !== "string" || !secret.trim()) throw new TypeError("A non-empty provider API key is required.");
  const key = await crypto.subtle.importKey("raw", normalizeKey(encryptionKey), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(secret.trim()));
  return toBase64Url(new Uint8Array([...iv, ...new Uint8Array(ciphertext)]));
}
export async function decryptProviderSecret(value, encryptionKey) {
  if (typeof value !== "string" || value.length < 24) throw new TypeError("Encrypted provider credential is invalid.");
  const bytes = fromBase64Url(value);
  const iv = bytes.slice(0, 12);
  const ciphertext = bytes.slice(12);
  const key = await crypto.subtle.importKey("raw", normalizeKey(encryptionKey), "AES-GCM", false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return decoder.decode(plaintext);
}
export function listModelProviders() {
  return Object.entries(PROVIDERS).map(([id, provider]) => ({
    id, name: provider.name, default_model: provider.defaultModel,
    credential_mode: "bring_your_own_key", connected: false
  }));
}
function providerHeaders(provider, apiKey) {
  if (provider.auth === "anthropic") return { "x-api-key": apiKey, "anthropic-version": "2023-06-01" };
  if (provider.auth === "google") return { "x-goog-api-key": apiKey };
  return { Authorization: "Bearer " + apiKey };
}
function sanitizeProviderError(status) {
  if (status === 401 || status === 403) return "Provider rejected the API credentials. Check the key and its account permissions.";
  if (status === 429) return "Provider rate limit or billing quota reached. Check the provider account.";
  return "Provider could not be reached or rejected the connection test.";
}
export function normalizeProviderModels(provider, payload) {
  let rows = [];
  if (provider === "gemini") {
    rows = (Array.isArray(payload?.models) ? payload.models : [])
      .filter(item => Array.isArray(item.supportedGenerationMethods) && item.supportedGenerationMethods.includes("generateContent"))
      .map(item => ({ id: String(item.name || "").replace("models/", ""), name: String(item.displayName || item.name || "") }));
  } else {
    const source = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : [];
    rows = source.map(item => ({ id: String(item.id || item.name || ""), name: String(item.name || item.display_name || item.id || item.name || "") }));
  }
  const excluded = /embedding|whisper|tts|dall-e|moderation|text-ada|text-babbage|text-davinci/i;
  return rows.filter(item => item.id && item.id.length <= 120 && !excluded.test(item.id))
    .map(item => ({ id: item.id, name: item.name || item.id }))
    .sort((a, b) => a.id.localeCompare(b.id)).slice(0, 250);
}
export async function listProviderModels({ provider, apiKey, fetchImpl = fetch }) {
  const config = PROVIDERS[provider];
  if (!config) throw new Error("Unsupported AI model provider.");
  const response = await fetchImpl(config.origin + config.modelsPath, {
    method: "GET",
    headers: { Accept: "application/json", ...providerHeaders(config, apiKey) },
    signal: AbortSignal.timeout(10000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(sanitizeProviderError(response.status));
  return normalizeProviderModels(provider, payload);
}
export async function testProviderConnection({ provider, apiKey, model, fetchImpl = fetch }) {
  const config = PROVIDERS[provider];
  if (!config) throw new Error("Unsupported AI model provider.");
  if (typeof apiKey !== "string" || !apiKey.trim()) throw new Error("An AI provider API key is required.");
  const url = config.origin + config.modelsPath;
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json", ...providerHeaders(config, apiKey.trim()) },
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    return { provider, model: model || config.defaultModel, connected: false, message: "Could not reach the provider. Try again shortly." };
  }
  if (!response.ok) return { provider, model: model || config.defaultModel, connected: false, message: sanitizeProviderError(response.status) };
  return { provider, model: typeof model === "string" && model.trim() ? model.trim().slice(0,120) : config.defaultModel, connected: true, message: "Provider credentials verified." };
}
export async function runTenantModel({ provider, apiKey, model, messages, fetchImpl = fetch }) {
  const config = PROVIDERS[provider];
  if (!config) throw new Error("Unsupported AI model provider.");
  const selectedModel = typeof model === "string" && model.trim() ? model.trim().slice(0,120) : config.defaultModel;
  const headers = { "Content-Type": "application/json", ...providerHeaders(config, apiKey) };
  let url = config.origin;
  let body;
  if (provider === "anthropic") {
    url += "/v1/messages";
    body = { model: selectedModel, max_tokens: 900, system: messages.find(m => m.role === "system")?.content || "", messages: messages.filter(m => m.role !== "system") };
  } else if (provider === "gemini") {
    url += "/v1beta/models/" + encodeURIComponent(selectedModel) + ":generateContent";
    body = {
      systemInstruction: { parts: [{ text: messages.find(m => m.role === "system")?.content || "" }] },
      contents: messages.filter(m => m.role !== "system").map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: 900, temperature: 0.4 }
    };
  } else {
    url += config.chatPath;
    body = { model: selectedModel, messages, max_tokens: 900, temperature: 0.4 };
  }
  const response = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(sanitizeProviderError(response.status));
  let text = "";
  if (typeof data.response === "string") text = data.response;
  else if (typeof data.content === "string") text = data.content;
  else if (Array.isArray(data.content)) text = data.content.map(x => x?.text || "").join("");
  else if (typeof data.choices?.[0]?.message?.content === "string") text = data.choices[0].message.content;
  else if (Array.isArray(data.candidates?.[0]?.content?.parts)) text = data.candidates[0].content.parts.map(x => x?.text || "").join("");
  if (!text.trim()) throw new Error("The selected AI model returned an empty response.");
  return { text: text.trim(), model: selectedModel, provider };
}


export async function resolveTenantProvider({ db, tenantId, env, fetchImpl = fetch }) {
  const settings = await db.prepare(
    "SELECT provider,model FROM tenant_ai_settings WHERE tenant_id=?"
  ).bind(tenantId).first();
  const provider = settings?.provider || "workers_ai";
  if (provider === "workers_ai") {
    const model = settings?.model || env.MEGAN_AI_MODEL || "@cf/google/gemma-4-26b-a4b-it";
    return { provider, model, connected: Boolean(env.AI && typeof env.AI.run === "function"), infer: null };
  }
  const providerConfig = PROVIDERS[provider];
  if (!providerConfig) return { provider, model: settings?.model || "", connected: false, infer: null };
  const model = settings?.model || providerConfig.defaultModel;
  const credential = await db.prepare(
    "SELECT encrypted_api_key FROM tenant_provider_credentials WHERE tenant_id=? AND provider=?"
  ).bind(tenantId, provider).first();
  if (!credential?.encrypted_api_key) return { provider, model, connected: false, infer: null };
  const encryptionKey = decodeProviderEncryptionKey(env.MEGAN_PROVIDER_ENCRYPTION_KEY || env.GOOGLE_TOKEN_ENCRYPTION_KEY);
  const apiKey = await decryptProviderSecret(credential.encrypted_api_key, encryptionKey);
  const infer = async options => {
    try {
      const result = await runTenantModel({ provider, apiKey, model, messages: options.messages, fetchImpl });
      return {
        output: { response: result.text },
        model: provider + ":" + result.model,
        fallbackUsed: false
      };
    } catch {
      if (env.AI && typeof env.AI.run === "function") {
        return runWithModelFallback(env.AI, options, {
          primaryModel: env.MEGAN_AI_MODEL || "@cf/google/gemma-4-26b-a4b-it",
          fallbackModel: env.MEGAN_AI_FALLBACK_MODEL
        });
      }
      throw new Error("The workspace AI provider failed and no platform fallback is available.");
    }
  };
  return { provider, model, connected: true, infer };
}
