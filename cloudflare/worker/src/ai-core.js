const AGENT_REGISTRY = Object.freeze([
  {
    id: "general",
    name: "Megan",
    description: "General-purpose assistant for questions, explanations and coordination.",
    capabilities: ["conversation", "coordination", "summarization"],
    instruction: "Answer directly, clarify uncertainty and help the user choose a safe next step.",
    tools: []
  },
  {
    id: "research",
    name: "Research specialist",
    description: "Structures research questions, evidence reviews and source comparisons.",
    capabilities: ["research_planning", "evidence_review", "source_comparison"],
    instruction: "Separate verified evidence from assumptions. In chat, do not claim live web access; use the dedicated research task workflow for current sources.",
    tools: []
  },
  {
    id: "planner",
    name: "Planning specialist",
    description: "Turns goals into practical steps, schedules and reviewable plans.",
    capabilities: ["planning", "prioritization", "workflow_design"],
    instruction: "Break goals into ordered, achievable steps and identify dependencies without claiming to execute them.",
    tools: []
  },
  {
    id: "engineering",
    name: "Engineering specialist",
    description: "Helps design, build, debug and review software systems.",
    capabilities: ["software_design", "debugging", "testing", "architecture"],
    instruction: "Prefer secure, maintainable solutions, explain trade-offs and include tests for behavior changes.",
    tools: []
  },
  {
    id: "analysis",
    name: "Analysis specialist",
    description: "Helps reason about data, options, risks and decisions.",
    capabilities: ["analysis", "comparison", "risk_review"],
    instruction: "Show assumptions, compare options fairly and distinguish facts from estimates.",
    tools: []
  }
]);

const ROUTES = [
  { id: "engineering", pattern: /\b(code|coding|program|programming|debug|bug|software|api|javascript|typescript|python|database|deploy|deployment|github|cloudflare worker)\b/i },
  { id: "research", pattern: /\b(research|investigate|latest|sources|find evidence|look up|compare sources|what changed|news)\b/i },
  { id: "planner", pattern: /\b(plan|planning|schedule|prioriti[sz]e|roadmap|organize|organise|steps|workflow|strategy)\b/i },
  { id: "analysis", pattern: /\b(analy[sz]e|analysis|evaluate|trade.?off|pros and cons|risk|compare|estimate|calculate)\b/i }
];

export function listAgents() {
  return AGENT_REGISTRY.map(agent => ({
    id: agent.id,
    name: agent.name,
    description: agent.description,
    capabilities: [...agent.capabilities],
    tools: [...agent.tools]
  }));
}

export function selectAgent(message) {
  const text = typeof message === "string" ? message.slice(0, 4000) : "";
  const route = ROUTES.find(item => item.pattern.test(text));
  return AGENT_REGISTRY.find(agent => agent.id === (route?.id || "general"));
}

export function extractAssistantText(output) {
  if (typeof output === "string") return output.trim();
  if (!output || typeof output !== "object") return "";

  const candidates = [
    output.response,
    output.output_text,
    output.text,
    output.content,
    output.choices?.[0]?.message?.content,
    output.choices?.[0]?.text,
    output.candidates?.[0]?.content?.parts?.map(part => part?.text || "").join(""),
    output.message?.content,
    output.content?.map?.(part => part?.type === "text" ? part.text : "").join("")
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return "";
}

export async function runWithModelFallback(ai, input, {
  primaryModel,
  fallbackModel
} = {}) {
  const primary = typeof primaryModel === "string" ? primaryModel.trim() : "";
  const fallback = typeof fallbackModel === "string" ? fallbackModel.trim() : "";
  if (!primary) throw new Error("Megan's primary AI model is not configured.");
  if (!ai || typeof ai.run !== "function") throw new Error("Megan's AI inference binding is not configured.");

  const attempt = async model => {
    const output = await ai.run(model, input);
    const text = extractAssistantText(output);
    if (!text) throw new Error("The selected AI model returned no assistant text.");
    return { output, model, fallbackUsed: model !== primary };
  };

  try {
    return await attempt(primary);
  } catch (primaryError) {
    if (!fallback || fallback === primary) {
      throw new Error("Megan's AI inference failed or returned an empty response. Check the configured model and try again.", { cause: primaryError });
    }
    try {
      return await attempt(fallback);
    } catch (fallbackError) {
      throw new Error("Megan's primary and fallback AI models are unavailable or returned empty responses.", { cause: fallbackError });
    }
  }
}


const API_KEY_PROVIDERS = Object.freeze({
  openai: { endpoint: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini", format: "openai" },
  groq: { endpoint: "https://api.groq.com/openai/v1/chat/completions", model: "llama-3.3-70b-versatile", format: "openai" },
  openrouter: { endpoint: "https://openrouter.ai/api/v1/chat/completions", model: "openai/gpt-4o-mini", format: "openai" },
  anthropic: { endpoint: "https://api.anthropic.com/v1/messages", model: "claude-3-5-haiku-latest", format: "anthropic" },
  gemini: { endpoint: "https://generativelanguage.googleapis.com/v1beta/models", model: "gemini-2.0-flash", format: "gemini" }
});

export function listApiKeyProviders() {
  return Object.entries(API_KEY_PROVIDERS).map(([id, config]) => ({
    id,
    default_model: config.model,
    format: config.format
  }));
}

export async function runApiKeyProvider({ provider, apiKey, model, messages, fetchImpl = fetch }) {
  const config = API_KEY_PROVIDERS[provider];
  if (!config) throw new Error("Unsupported AI API provider.");
  if (typeof apiKey !== "string" || !apiKey.trim()) throw new Error("AI provider API key is not configured.");
  const selectedModel = typeof model === "string" && model.trim() ? model.trim() : config.model;
  let endpoint = config.endpoint;
  let headers = { "Content-Type": "application/json", Accept: "application/json" };
  let body;

  if (config.format === "openai") {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
    body = JSON.stringify({ model: selectedModel, messages, max_tokens: 900, temperature: 0.4 });
  } else if (config.format === "anthropic") {
    headers["x-api-key"] = apiKey.trim();
    headers["anthropic-version"] = "2023-06-01";
    const system = messages.find(item => item.role === "system")?.content || "";
    body = JSON.stringify({
      model: selectedModel,
      max_tokens: 900,
      system,
      messages: messages.filter(item => item.role !== "system")
    });
  } else {
    endpoint = `${config.endpoint}/${encodeURIComponent(selectedModel)}:generateContent`;
    headers["x-goog-api-key"] = apiKey.trim();
    body = JSON.stringify({
      systemInstruction: { parts: [{ text: messages.find(item => item.role === "system")?.content || "" }] },
      contents: messages.filter(item => item.role !== "system").map(item => ({
        role: item.role === "assistant" ? "model" : "user",
        parts: [{ text: item.content }]
      })),
      generationConfig: { maxOutputTokens: 900, temperature: 0.4 }
    });
  }

  const response = await fetchImpl(endpoint, { method: "POST", headers, body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const providerMessage = typeof data.error?.message === "string" ? data.error.message : "Provider request failed.";
    throw new Error(`${provider} AI request failed (${response.status}): ${providerMessage.slice(0, 240)}`);
  }
  const text = extractAssistantText(data);
  if (!text) throw new Error(`${provider} AI returned an empty response.`);
  return { text, model: selectedModel, provider };
}
