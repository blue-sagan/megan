const APPS = Object.freeze({
  "notepad": "notepad", "calculator": "calculator", "file explorer": "explorer",
  "explorer": "explorer", "visual studio code": "vscode", "vscode": "vscode",
  "microsoft edge": "edge", "edge": "edge", "google chrome": "chrome", "chrome": "chrome",
  "microsoft word": "word", "word": "word", "microsoft excel": "excel", "excel": "excel",
  "powerpoint": "powerpoint", "power point": "powerpoint", "outlook": "outlook"
});
function clean(value, max = 2048) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) : "";
}
function pathValue(value) {
  return clean(value).replace(/^["']|["']$/g, "").replace(/[.,;]+$/, "").trim();
}
function action(kind, summary, payload, details = "Requested from Megan chat.") {
  return { kind, summary, details, payload };
}

export function parsePcControlIntent(message) {
  const value = typeof message === "string" ? message.trim() : "";
  if (!value || value.length > 4000) return null;
  if (/\b(?:don't|do not|never|avoid|shouldn't|wouldn't)\b/i.test(value)) return null;
  if (/^(?:how do i|how can i|what is|what are|why|explain|teach me how to|show me how to)\b/i.test(value)) return null;
  let match = value.match(/\b(?:open|launch|start)\s+(?:the\s+)?(notepad|calculator|file explorer|explorer|visual studio code|vscode|microsoft edge|edge|google chrome|chrome|microsoft word|word|microsoft excel|excel|powerpoint|power point|outlook)\b/i);
  if (match) return action("launch_app", "Launch " + match[1] + " on Windows", { app_id: APPS[match[1].toLowerCase()] });
  match = value.match(/\b(?:open|browse|list|show)\s+(?:my\s+)?(Desktop|Documents|Downloads|Pictures|Music|Videos)(?:\s+folder)?\b/i);
  if (match) return action("list_directory", "List Windows folder " + match[1], { path: match[1] });
  match = value.match(/\b(?:open|visit|go to|navigate to)\s+(https?:\/\/[^\s"'<>]+|www\.[^\s"'<>]+|[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s"'<>]*)?)(?:\s|$)/i);
  if (match) {
    let url = match[1].replace(/[),.;]+$/, "");
    if (url.startsWith("www.")) url = "https://" + url;
    else if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    return action("open_url", "Open " + url + " on Windows", { url });
  }
  if (/\b(?:take|capture|make)\s+(?:a\s+)?(?:screenshot|screen capture)\b/i.test(value)) return action("take_screenshot", "Capture the Windows screen", {});
  if (/\b(?:get|show|check)\s+(?:my\s+)?(?:pc|computer|system)\s+(?:info|information|status|specs)\b/i.test(value)) return action("get_system_info", "Get Windows system information", {});
  if (/\b(?:list|show|check)\s+(?:my\s+)?(?:audio|sound)\s+(?:devices?|inputs?|outputs?)\b/i.test(value)) return action("get_audio_devices", "Inspect Windows audio devices", {});
  match = value.match(/\b(?:set|turn)\s+(?:the\s+)?(?:speaker\s+)?volume\s+(?:to\s+)?(\d{1,3})\s*%?\b/i);
  if (match) return action("set_volume", "Set Windows speaker volume", { level: Number(match[1]) });

  match = value.match(/\b(?:search|find)\s+(?:for\s+)?(.+?)\s+in\s+((?:[A-Za-z]:\\|~\\|Desktop|Documents|Downloads|Pictures|Music|Videos)[^\r\n]+)$/i);
  if (match) return action("search_files", "Search Windows files for " + match[1].slice(0, 80), { path: pathValue(match[2]), query: clean(match[1], 120) });
  match = value.match(/\b(?:list|show|browse|open)\s+(?:the\s+)?(?:files|contents|folder|directory)\s+(?:in|at|of)?\s*((?:[A-Za-z]:\\|~\\|Desktop|Documents|Downloads|Pictures|Music|Videos)[^\r\n]*)$/i);
  if (match) return action("list_directory", "List Windows folder " + pathValue(match[1]).slice(0, 100), { path: pathValue(match[1]) });
  match = value.match(/\b(?:read|show me)\s+(?:the\s+)?file\s+(.+)$/i);
  if (match) return action("read_file", "Read Windows file " + pathValue(match[1]).slice(0, 100), { path: pathValue(match[1]) });
  match = value.match(/\bcreate\s+(?:a\s+)?(?:folder|directory)\s+(.+)$/i);
  if (match) return action("create_directory", "Create Windows folder " + pathValue(match[1]).slice(0, 100), { path: pathValue(match[1]) });
  match = value.match(/\bcreate\s+(?:a\s+)?file\s+(.+?)\s+with\s+(?:the\s+)?content\s*:\s*([\s\S]+)$/i);
  if (match) return action("write_file", "Create Windows text file " + pathValue(match[1]).slice(0, 100), { path: pathValue(match[1]), content: clean(match[2], 1_000_000) });
  match = value.match(/\b(copy|move)\s+(?:the\s+)?file\s+(.+?)\s+to\s+(.+)$/i);
  if (match) return action(match[1].toLowerCase() + "_file", (match[1].toLowerCase() === "copy" ? "Copy " : "Move ") + pathValue(match[2]).slice(0, 80), { source: pathValue(match[2]), destination: pathValue(match[3]) });
  match = value.match(/\bdelete\s+(?:the\s+)?file\s+(.+)$/i);
  if (match) return action("delete_file", "Delete Windows file " + pathValue(match[1]).slice(0, 100), { path: pathValue(match[1]) }, "Deletion always requires explicit approval, including in X-Mode.");

  match = value.match(/\btype\s+into\s+(?:the\s+)?(?:active|focused)\s+window\s*[:\-]\s*([\s\S]+)$/i);
  if (match) return action("keyboard_type", "Type text into the active Windows window", { text: clean(match[1], 2000) });
  match = value.match(/\bpress\s+(?:the\s+)?(?:shortcut\s+)?((?:(?:ctrl|control|alt|shift|win)\s*(?:\+\s*|\s+))+(?:[a-z]|tab|enter|esc|space))\b/i);
  if (match) {
    const keys = match[1].toLowerCase().split(/\s*\+\s*|\s+/).filter(Boolean).map(key => key === "control" ? "ctrl" : key);
    return action("keyboard_shortcut", "Send Windows keyboard shortcut " + keys.join("+"), { keys });
  }
  match = value.match(/\bclick\s+(?:at\s+)?(\d{1,5})\s*[, ]\s*(\d{1,5})(?:\s+(left|right|middle))?\b/i);
  if (match) return action("mouse_click", "Click the Windows desktop", { x: Number(match[1]), y: Number(match[2]), button: match[3] || "left" });
  match = value.match(/\bscroll\s+(up|down)\b/i);
  if (match) return action("scroll_window", "Scroll the active Windows window " + match[1], { delta: match[1].toLowerCase() === "up" ? 480 : -480 });
  match = value.match(/\bfocus\s+(?:the\s+)?window\s+["']?(.+?)["']?$/i);
  if (match) return action("focus_window", "Focus Windows window " + clean(match[1], 100), { title: clean(match[1], 120) });
  match = value.match(/\bclose\s+(?:the\s+)?window\s+["']?(.+?)["']?$/i);
  if (match) return action("close_window", "Close Windows window " + clean(match[1], 100), { title: clean(match[1], 120) }, "Closing a window always requires explicit approval, including in X-Mode.");
  match = value.match(/\bplay\s+(?:the\s+)?audio\s+file\s+(.+)$/i);
  if (match) return action("play_audio", "Play local audio file " + pathValue(match[1]).slice(0, 100), { path: pathValue(match[1]) });
  return null;
}
