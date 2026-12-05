export const PC_CONTROL_ACTIONS = Object.freeze([
  "launch_app",
  "open_url",
  "list_directory",
  "search_files",
  "read_file",
  "create_directory",
  "write_file",
  "move_file",
  "copy_file",
  "set_volume",
  "take_screenshot",
  "keyboard_type",
  "keyboard_shortcut",
  "mouse_click",
  "scroll_window",
  "focus_window",
  "close_window",
  "get_system_info",
  "get_audio_devices",
  "set_audio_device",
  "play_audio",
  "speak_text"
]);

const ROUTINE_ACTIONS = new Set(PC_CONTROL_ACTIONS);
export const PC_CONTROL_RISK_ACTIONS = Object.freeze([
  "delete_file",
  "overwrite_file",
  "install_software",
  "change_system_settings",
  "shutdown_pc"
]);
const ALWAYS_APPROVAL_ACTIONS = new Set(PC_CONTROL_RISK_ACTIONS);

export function normalizeExecutionMode(value) {
  const mode = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (mode === "x" || mode === "x-mode") return "x";
  return "work";
}

export function classifyPcControlAction(mode, kind) {
  if (typeof kind !== "string") return "blocked";
  if (ALWAYS_APPROVAL_ACTIONS.has(kind)) return "requires_approval";
  if (!ROUTINE_ACTIONS.has(kind)) return "blocked";
  return normalizeExecutionMode(mode) === "x" ? "auto" : "requires_approval";
}
