export const PC_CONTROL_ACTIONS = Object.freeze([
  "launch_app", "open_url", "list_directory", "search_files", "read_file",
  "create_directory", "write_file", "copy_file", "move_file", "delete_file",
  "take_screenshot", "keyboard_type", "keyboard_shortcut", "mouse_click",
  "scroll_window", "focus_window", "close_window", "get_system_info",
  "get_audio_devices", "set_audio_device", "set_volume", "play_audio", "speak_text"
]);
export const PC_CONTROL_RISK_ACTIONS = Object.freeze([
  "delete_file", "overwrite_file", "install_software", "change_system_settings", "shutdown_pc"
]);
const routine = new Set(PC_CONTROL_ACTIONS.filter(kind => !PC_CONTROL_RISK_ACTIONS.includes(kind)));
const risk = new Set(PC_CONTROL_RISK_ACTIONS);

export function normalizeExecutionMode(value) {
  const mode = typeof value === "string" ? value.trim().toLowerCase() : "";
  return mode === "x" || mode === "x-mode" ? "x" : "work";
}
export function classifyPcControlAction(mode, kind) {
  if (typeof kind !== "string") return "blocked";
  if (risk.has(kind)) return "requires_approval";
  if (!routine.has(kind)) return "blocked";
  return normalizeExecutionMode(mode) === "x" ? "auto" : "requires_approval";
}
