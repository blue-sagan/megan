export type ChatTaskModeId = "chat" | "apps" | "pc" | "research" | "coding" | "create";
export const CHAT_TASK_MODES: ReadonlyArray<{ id: ChatTaskModeId; label: string; prefix: string }>;
export function buildTaskPrompt(mode: string, prompt: string): string;

export type WindowsDeviceAction = "discover_applications" | "list_windows" | "get_network_status" | "get_audio_status" | "test_speaker" | "media_control" | "open_app" | "type_text_in_window" | "capture_screen" | "click_screen" | "press_key" | "scroll_screen" | "set_window_state" | "close_window" | "get_clipboard" | "set_clipboard" | "desktop_sequence" | "wait";
export type WindowsTaskPlan =
  | { action: WindowsDeviceAction; arguments: Record<string, unknown> }
  | { action: "run_powershell"; arguments: { script: string } };
export function parseWindowsTaskPlan(response: string): WindowsTaskPlan | null;
