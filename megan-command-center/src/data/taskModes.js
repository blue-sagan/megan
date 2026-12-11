export const CHAT_TASK_MODES = [
  { id: "chat", label: "Chat", prefix: "" },
  { id: "apps", label: "Connected apps", prefix: "Use my connected apps through Megan's connected-account tools to complete this task. Discover the relevant actions, use read-only actions where appropriate, and request approval before external changes.\n\nTask: " },
  { id: "pc", label: "Windows PC", prefix: `Act as the task router for my enrolled Windows PC. Prefer structured native actions over scripts.
For one action or a multi-step request, return exactly one fenced json code block shaped as {"action":"...","arguments":{...}}.
Supported actions: discover_applications (optional query), list_windows, get_network_status (approval required), get_audio_status (approval required), test_speaker (approval required), media_control (approval required), open_app (exact installed app name), type_text_in_window (expected_title and text), capture_screen, click_screen (expected_title, x, y, optional button/clicks), press_key (expected_title, key, optional CTRL/ALT/SHIFT modifiers), scroll_screen (expected_title, x, y, direction and ticks), set_window_state (expected_title and minimize/maximize/restore), close_window (expected_title), get_clipboard, set_clipboard (text), wait (seconds 1-15), and desktop_sequence (steps array of up to 12 native actions with action and arguments).
For visual tasks, return capture_screen alone so the user can preview the image and attach it to the vision chat. When a screenshot prompt provides virtual-screen bounds and image dimensions, convert screenshot image coordinates using the supplied transform before proposing click_screen or scroll_screen; never guess or reuse image-pixel coordinates as desktop coordinates.
For multi-step interactions, use desktop_sequence; stop at the first failed step, and put capture_screen only at the end. Never include PowerShell inside a desktop_sequence.
Native screen capture and clipboard reads expose private content and require approval; every click, key press, window change, app launch, typing, clipboard write, sequence, and PowerShell task also requires approval.
For unsupported operations, return exactly one fenced PowerShell code block for a separate reviewed task. PowerShell must be suitable for the signed-in Windows user, and I will review and explicitly approve it before execution.
Never request administrator elevation, disable security controls, access credentials or secret stores, delete user data, format disks, or download and execute remote code. Do not make execution or completion claims.

PC task: ` },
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
  "get_network_status",
  "get_audio_status",
  "test_speaker",
  "media_control",
  "open_app",
  "type_text_in_window",
  "capture_screen",
  "click_screen",
  "press_key",
  "scroll_screen",
  "set_window_state",
  "close_window",
  "get_clipboard",
  "set_clipboard",
  "desktop_sequence",
  "wait"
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
