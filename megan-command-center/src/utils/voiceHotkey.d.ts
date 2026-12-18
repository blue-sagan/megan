export const TALK_SHORTCUT_LABEL: string;
export function isTalkShortcut(event: Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey" | "repeat"> | null | undefined): boolean;
export function isEditableTalkTarget(target: EventTarget | null | undefined): boolean;
