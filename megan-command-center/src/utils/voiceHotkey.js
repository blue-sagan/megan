export const TALK_SHORTCUT_LABEL = "Ctrl+Alt+Space";

export function isTalkShortcut(event) {
  if (!event || event.code !== "Space" || event.repeat) return false;
  return Boolean(event.ctrlKey && (event.altKey || event.shiftKey));
}

export function isEditableTalkTarget(target) {
  if (!target || typeof target.closest !== "function") return false;
  return Boolean(target.closest(
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]'
  ));
}
