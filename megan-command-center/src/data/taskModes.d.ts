export type ChatTaskModeId = "chat" | "apps" | "pc" | "research" | "coding" | "create";
export const CHAT_TASK_MODES: ReadonlyArray<{ id: ChatTaskModeId; label: string; prefix: string }>;
export function buildTaskPrompt(mode: string, prompt: string): string;
