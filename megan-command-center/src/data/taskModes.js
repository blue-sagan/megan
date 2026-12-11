export const CHAT_TASK_MODES = [
  { id: "chat", label: "Chat", prefix: "" },
  { id: "apps", label: "Connected apps", prefix: "Use my connected apps through Megan's connected-account tools to complete this task. Discover the relevant actions, use read-only actions where appropriate, and request approval before external changes.\n\nTask: " },
  { id: "pc", label: "Windows PC", prefix: "Perform this task directly on my enrolled Windows PC using your desktop execution tools. Do not return a script for me to run manually. Use routine desktop actions freely; sensitive actions will pause for my approval inside this conversation.\n\nPC task: " },
  { id: "research", label: "Research", prefix: "Research this request carefully. Compare reliable sources, distinguish verified facts from uncertainty, and provide a concise evidence-based result.\n\nResearch request: " },
  { id: "coding", label: "Coding", prefix: "Treat this as a software engineering task. Inspect the relevant context, propose and implement the safest solution where tools are available, and include tests and verification.\n\nTask: " },
  { id: "create", label: "Create", prefix: "Help me create the requested deliverable. Clarify essential missing requirements, then produce a complete, usable result.\n\nCreative brief: " }
];

export function buildTaskPrompt(mode, prompt) {
  const text = String(prompt || "").trim();
  const selected = CHAT_TASK_MODES.find((item) => item.id === mode) || CHAT_TASK_MODES[0];
  return selected.prefix ? selected.prefix + text : text;
}


const WINDOWS_DEVICE_ACTIONS = new Set([
  "discover_applications",
  "list_windows",
  "open_app",
  "type_text_in_window"
]);

export function parseWindowsTaskPlan(response) {
  const source = String(response || "");
  const jsonMatch = source.match(/\x60{3}json\s*\r?\n([\s\S]*?)\x60{3}/i);
  if (jsonMatch) {
    let plan;
    try {
      plan = JSON.parse(jsonMatch[1]);
    } catch {
      return null;
    }
    if (!plan || typeof plan !== "object" || Array.isArray(plan) || !WINDOWS_DEVICE_ACTIONS.has(plan.action)) return null;
    const args = plan.arguments === undefined ? {} : plan.arguments;
    if (!args || typeof args !== "object" || Array.isArray(args)) return null;
    return { action: plan.action, arguments: args };
  }

  const powershellMatch = source.match(/\x60{3}(?:powershell|pwsh)\s*\r?\n([\s\S]*?)\x60{3}/i);
  if (!powershellMatch || !powershellMatch[1].trim()) return null;
  return { action: "run_powershell", arguments: { script: powershellMatch[1].trim() } };
}
