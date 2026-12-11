export const CHAT_TASK_MODES = [
  { id: "chat", label: "Chat", prefix: "" },
  { id: "apps", label: "Connected apps", prefix: "Use my connected apps through Megan's connected-account tools to complete this task. Discover the relevant actions, use read-only actions where appropriate, and request approval before external changes.\n\nTask: " },
  { id: "pc", label: "Windows PC", prefix: "Prepare a safe PowerShell script for my enrolled Windows PC to complete the task below. Return exactly one fenced powershell code block and no execution claims. Do not request administrator elevation, disable security controls, access credentials or secret stores, delete user data, format disks, or download and execute remote code. Keep the script focused, reversible where possible, and suitable for running as my signed-in Windows user. I will review and explicitly approve it before execution.\n\nPC task: " },
  { id: "research", label: "Research", prefix: "Research this request carefully. Compare reliable sources, distinguish verified facts from uncertainty, and provide a concise evidence-based result.\n\nResearch request: " },
  { id: "coding", label: "Coding", prefix: "Treat this as a software engineering task. Inspect the relevant context, propose and implement the safest solution where tools are available, and include tests and verification.\n\nTask: " },
  { id: "create", label: "Create", prefix: "Help me create the requested deliverable. Clarify essential missing requirements, then produce a complete, usable result.\n\nCreative brief: " }
];

export function buildTaskPrompt(mode, prompt) {
  const text = String(prompt || "").trim();
  const selected = CHAT_TASK_MODES.find((item) => item.id === mode) || CHAT_TASK_MODES[0];
  return selected.prefix ? selected.prefix + text : text;
}
