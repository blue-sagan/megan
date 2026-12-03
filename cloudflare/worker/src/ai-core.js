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

export async function runWithModelFallback(ai, input, {
  primaryModel,
  fallbackModel
} = {}) {
  const primary = typeof primaryModel === "string" ? primaryModel.trim() : "";
  const fallback = typeof fallbackModel === "string" ? fallbackModel.trim() : "";
  if (!primary) throw new Error("Megan's primary AI model is not configured.");
  if (!ai || typeof ai.run !== "function") throw new Error("Megan's AI inference binding is not configured.");

  try {
    return { output: await ai.run(primary, input), model: primary, fallbackUsed: false };
  } catch (primaryError) {
    if (!fallback || fallback === primary) {
      throw new Error("Megan's AI inference failed. Check the configured model and try again.", { cause: primaryError });
    }
    try {
      return { output: await ai.run(fallback, input), model: fallback, fallbackUsed: true };
    } catch (fallbackError) {
      throw new Error("Megan's primary and fallback AI models are unavailable.", { cause: fallbackError });
    }
  }
}
