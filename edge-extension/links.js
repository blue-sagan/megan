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
