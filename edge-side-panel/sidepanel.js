export const MEGAN_ORIGIN = "https://megan.melyqratech.site";

const ACTION_PATHS = Object.freeze({
  workspace: "/app",
  "new-chat": "/app?megan_action=new_chat",
  notes: "/app?megan_action=notes",
  "sign-in": "/login"
});

export function createMeganUrl(action) {
  const path = ACTION_PATHS[action];
  if (!path) throw new TypeError("Unsupported Megan action.");
  return new URL(path, MEGAN_ORIGIN).href;
}

if (typeof document !== "undefined" && typeof chrome !== "undefined") {
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest("[data-megan-action]");
    if (!button) return;
    try {
      const url = createMeganUrl(button.dataset.meganAction);
      chrome.tabs.create({ url });
    } catch {
      const status = document.getElementById("status");
      if (status) status.textContent = "That Megan shortcut is unavailable.";
    }
  });
}
