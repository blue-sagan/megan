export type ChatTaskModeId = "chat" | "apps" | "pc" | "research" | "coding" | "create";
export const CHAT_TASK_MODES: ReadonlyArray<{ id: ChatTaskModeId; label: string; prefix: string }>;
export function buildTaskPrompt(mode: string, prompt: string): string;

export type WindowsDeviceAction = "discover_applications" | "list_windows" | "open_app" | "type_text_in_window";
export type WindowsTaskPlan =
  | { action: WindowsDeviceAction; arguments: Record<string, unknown> }
  | { action: "run_powershell"; arguments: { script: string } };
export function parseWindowsTaskPlan(response: string): WindowsTaskPlan | null;
