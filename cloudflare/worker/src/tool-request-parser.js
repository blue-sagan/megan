const TOOL_IDS = new Set([
  "image_generation",
  "code_execution",
  "file_access",
  "apply_patch",
  "view_images",
  "video_creation",
  "browser_automation"
]);

function parseJsonEnvelope(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  try {
    const parsed = JSON.parse(fenced ? fenced[1] : text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeCall(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const tool = typeof value.tool === "string" ? value.tool : typeof value.name === "string" ? value.name : "";
  const args = value.arguments ?? value.input ?? {};
  if (!TOOL_IDS.has(tool) || !args || typeof args !== "object" || Array.isArray(args)) return null;
  return { tool, arguments: args };
}

export function parseAgentToolRequest(reply) {
  const parsed = parseJsonEnvelope(reply);
  if (!parsed) return null;
  const rawCalls = Array.isArray(parsed.tool_calls)
    ? parsed.tool_calls
    : Array.isArray(parsed.tool_request?.calls)
      ? parsed.tool_request.calls
      : null;
  if (rawCalls) {
    if (!rawCalls.length || rawCalls.length > 5) return null;
    const calls = rawCalls.map(normalizeCall);
    if (calls.some(call => !call)) return null;
    return { tool: "programmatic_tool_calling", arguments: { calls } };
  }
  const single = normalizeCall(parsed.tool_call || parsed.tool_request || parsed);
  return single;
}
