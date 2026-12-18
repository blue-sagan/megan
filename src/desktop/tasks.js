// Megan desktop task orchestration.
//
// This module turns a natural-language instruction into a concrete, ordered plan of
// catalogue actions, gates sensitive steps behind approvals, and maps device
// telemetry onto task state. It contains no network calls so it can be fully unit
// tested; the Worker supplies persistence adapters.

import {
  DEVICE_ACTIONS,
  PERMITTED_SETTINGS,
  resolveActionRisk,
  validateDeviceActionArguments,
  isDeviceAction,
  RISK_ROUTINE,
  RISK_SENSITIVE
} from "./catalog.js";
import { describeDeviceCapability, routeTask, suggestDeviceActions } from "./router.js";

export const MAX_PLAN_STEPS = 12;

const KNOWN_APPS = Object.freeze({
  chrome: "chrome.exe",
  "google chrome": "chrome.exe",
  edge: "msedge.exe",
  "microsoft edge": "msedge.exe",
  notepad: "notepad.exe",
  calculator: "calc.exe",
  calc: "calc.exe",
  "file explorer": "explorer.exe",
  explorer: "explorer.exe",
  vscode: "code.exe",
  "vs code": "code.exe",
  "visual studio code": "code.exe",
  spotify: "Spotify.exe",
  word: "WINWORD.EXE",
  excel: "EXCEL.EXE",
  outlook: "OUTLOOK.EXE",
  teams: "ms-teams.exe",
  "task manager": "taskmgr.exe",
  "snipping tool": "SnippingTool.exe",
  "control panel": "control.exe"
});

/**
 * Applications that register a Windows media session. Adding one here is all it takes for
 * "play X on <player>" to route without any player-specific code path.
 */
export const PLAYBACK_APPS = Object.freeze([
  { name: "Spotify", executable: "Spotify.exe", windowHint: "Spotify", processes: ["spotify"], selectionPrompt: "What would you like me to play on Spotify — an artist, album, playlist or track?" },
  { name: "YouTube Music", executable: "https://music.youtube.com", windowHint: "YouTube Music", processes: ["chrome", "msedge"], selectionPrompt: "What should I play on YouTube Music?" },
  { name: "Media Player", executable: "Microsoft.Media.Player", windowHint: "Media Player", processes: ["Microsoft.Media.Player", "wmplayer"], selectionPrompt: "What should I play in Media Player?" }
]);

/** Pick the playback application named in the request, or none when it is ambiguous. */
export function detectPlaybackApp(text = "") {
  const lower = String(text || "").toLowerCase();
  if (/spotify/.test(lower)) return PLAYBACK_APPS[0];
  if (/youtube music/.test(lower)) return PLAYBACK_APPS[1];
  if (/\bmedia player\b/.test(lower)) return PLAYBACK_APPS[2];
  return null;
}

/**
 * Extract an explicit title to play ("play Bohemian Rhapsody on Spotify" -> the title).
 * Returns null when the user only said "play music" and did not name anything.
 */
export function detectPlaybackSelection(taskText = "") {
  const text = String(taskText || "");
  const patterns = [
    /(?:play|put on|start)\s+(?:the\s+)?(?:song\s+|track\s+)?["\u201c']([^"\u201d']{2,120})["\u201d']/i,
    /(?:play|put on)\s+(?:the\s+)?(?:song|track|album|playlist)\s+["\u201c']?([^"\u201d'.,]{2,120})/i,
    /(?:play|put on)\s+(.+?)\s+(?:on|in|via|using)\s+(?:spotify|youtube music|media player)\b/i,
    /(?:play|put on)\s+(?:some\s+)?(.+?)\s+(?:on|in)\s+(?:spotify|youtube music|media player)\b/i
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const value = String(match[1] || "").trim().replace(/[.?!]+$/, "");
    if (!value || /^(music|some music|something|a song|songs|a playlist|the music)$/i.test(value)) continue;
    return value.slice(0, 120);
  }
  return null;
}

const EXTENSION_CATEGORIES = Object.freeze({
  images: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".heic", ".tiff"],
  documents: [".pdf", ".doc", ".docx", ".txt", ".md", ".rtf", ".odt", ".xls", ".xlsx", ".csv", ".ppt", ".pptx"],
  audio: [".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".wma"],
  video: [".mp4", ".mkv", ".avi", ".mov", ".wmv", ".webm"],
  archives: [".zip", ".rar", ".7z", ".tar", ".gz", ".iso"],
  installers: [".exe", ".msi", ".msix", ".appx"]
});

export function categoryForFileName(name = "") {
  const lower = String(name || "").toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = lower.slice(dot);
  for (const [category, extensions] of Object.entries(EXTENSION_CATEGORIES)) {
    if (extensions.includes(extension)) return category;
  }
  return null;
}

/** Parse an application name from free text into a launchable executable. */
export function resolveApplicationName(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  for (const [name, executable] of Object.entries(KNOWN_APPS)) {
    if (lower === name || lower.includes(name)) return executable;
  }
  if (/^[a-z0-9 ._+-]+\.exe$/i.test(raw)) return raw;
  return null;
}

function firstMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match;
  }
  return null;
}

function step(action, args = {}, label = "") {
  return {
    action,
    arguments: args,
    label: label || DEVICE_ACTIONS[action]?.label || action,
    risk: resolveActionRisk(action, args)
  };
}

/**
 * Deterministically translate a request into plan steps when the intent is
 * unambiguous. Returns null when the request needs model planning instead.
 * The model may extend or replace this plan; this is the fast path that removes the
 * "write me a script" round trip for everyday desktop work.
 */
export function derivePlan(taskText = "", context = {}) {
  const text = String(taskText || "").toLowerCase();
  const steps = [];

  // "Open Chrome and search for X" — launch then search.
  const searchInApp = firstMatch(text, [
    /(?:open|launch|start)\s+(?:chrome|edge|browser|google)\s+(?:and\s+)?(?:search|google|look up)\s+(?:for\s+)?(.+)$/,
    /(?:search|google|look up)\s+(?:for\s+)?(.+?)\s+(?:in|on|using)\s+(?:chrome|edge|the browser)/
  ]);
  if (searchInApp) {
    const browser = /edge/.test(text) ? "edge" : /chrome/.test(text) ? "chrome" : "default";
    const query = searchInApp[1].replace(/[.?!]+$/, "").trim().slice(0, 400);
    steps.push(step("browser_search", { query, browser }, "Search for " + query));
    return { steps, source: "derived" };
  }

  // Browser-only search.
  const bareSearch = firstMatch(text, [
    /^(?:please\s+)?(?:search|google|look up)\s+(?:the web\s+|online\s+)?(?:for\s+)?(.+)$/,
    /^(?:find out about)\s+(.+)$/
  ]);
  if (bareSearch && context.allowBrowserSearch !== false) {
    steps.push(step("browser_search", { query: bareSearch[1].replace(/[.?!]+$/, "").trim().slice(0, 400) }));
    return { steps, source: "derived" };
  }

  // Media playback.
  //
  // The general shape is: make sure a player is running, select what to play, start it,
  // then verify through the Windows media session. Nothing here is Spotify-specific: any
  // player that registers a media session works the same way, and Spotify is only one
  // member of PLAYBACK_APPS.
  const playbackRequest = /(play|resume)\s+(some\s+)?(music|a song|something|spotify|a playlist|the track|the album)|^play$|\bplay\s+.+\s+on\s+(spotify|youtube|music)\b|\b(start|resume)\s+(the\s+)?(music|playback)\b/.test(text);
  if (playbackRequest) {
    const player = detectPlaybackApp(text);
    if (player) {
      steps.push(step("launch_app", { application: player.executable }, "Open " + player.name));
    }
    const selection = detectPlaybackSelection(String(taskText || ""));
    if (selection) {
      // Selecting a title means typing it into the player's search box, which the agent
      // only does against a window it can verify, and only after approval.
      const typeArgs = {
        expected_title: player ? player.windowHint : "Spotify",
        text: selection,
        submit: true
      };
      if (!player || player.name === "Spotify") typeArgs.shortcut_before = "^k";
      steps.push(step("type_text_in_window", typeArgs, "Search for " + selection));
    }
    steps.push(step("media_control", { command: "play" }, "Start playback"));
    return {
      steps, source: "derived",
      needsSelection: !selection && player ? player.selectionPrompt : null,
      verifyWith: "media_session"
    };
  }
  if (/(pause|stop)\s+(the\s+)?(music|song|playback)/.test(text)) {
    steps.push(step("media_control", { command: "pause" }));
    return { steps, source: "derived" };
  }
  if (/(next|skip)\s+(the\s+)?(song|track)/.test(text)) {
    steps.push(step("media_control", { command: "next" }));
    return { steps, source: "derived" };
  }

  // Screenshot (optionally then summarize with the vision model).
  if (/screenshot|screen ?shot|capture (the )?screen/.test(text)) {
    steps.push(step("screenshot", {}, "Capture the screen"));
    return { steps, source: "derived", wantsVision: true };
  }

  // System information.
  if (/disk (usage|space)|free space|storage (left|space)/.test(text)) {
    steps.push(step("get_disk_usage"));
    return { steps, source: "derived" };
  }
  if (/system info|specs|what windows|uptime|computer name|device health/.test(text)) {
    steps.push(step("get_device_health"), step("get_system_info"));
    return { steps, source: "derived" };
  }
  if (/running (apps|applications|processes)|what('s| is) running/.test(text)) {
    steps.push(step("get_processes", { limit: 25 }));
    return { steps, source: "derived" };
  }

  // Organize a folder.
  const organize = firstMatch(text, [
    /organi[sz]e\s+(?:my\s+)?(downloads|desktop|documents)(?:\s+folder)?/,
    /(?:tidy|sort|clean up)\s+(?:my\s+)?(downloads|desktop|documents)(?:\s+folder)?/
  ]);
  if (organize) {
    const folder = organize[1] === "desktop" ? "Desktop" : organize[1] === "documents" ? "Documents" : "Downloads";
    const apply = !/\b(preview|plan|dry run|show me|what would)\b/.test(text);
    steps.push(step("organize_folder", { relative_path: folder, apply }, (apply ? "Organize " : "Preview organizing ") + folder));
    return { steps, source: "derived" };
  }

  // Create a document and save it somewhere specific.
  if (/(?:create|write|make|draft)\s+(?:a|an|the)?\s*(?:new\s+)?(?:text\s+)?(?:document|file|note)\b/.test(text)) {
    const folderMatch = text.match(/\b(desktop|documents|downloads)\b/);
    const nameMatch = text.match(/(?:called|named|titled)\s+["'\u201c]?([^"'\u201d.,;]+?)["'\u201d]?(?:\s+(?:and|then)\s+|\s+(?:on|in|to)\b|\s*[.,;!?]|$)/);
    const folder = !folderMatch ? null : folderMatch[1] === "desktop" ? "Desktop"
      : folderMatch[1] === "documents" ? "Documents" : "Downloads";
    if (folder) {
      const rawName = String(nameMatch?.[1] || "Megan note").trim()
        .replace(/\b(?:on|in|to|at)\b.*$/, "").replace(/[<>:"/\\|?*]/g, "").trim().slice(0, 80) || "Megan note";
      const fileName = /\.\w{1,5}$/.test(rawName) ? rawName : rawName + ".md";
      const body = firstMatch(String(taskText || ""), [
        /(?:with|containing)\s+(?:the\s+)?(?:text|content|note|body)?\s*[:"\u201c]\s*([\s\S]+)$/i
      ]);
      const content = body ? String(body[1]).trim().slice(0, 60000) : "";
      steps.push(step("write_text_file", {
        relative_path: folder + "/" + fileName,
        content,
        overwrite: false
      }, "Create " + folder + "/" + fileName));
      return {
        steps, source: "derived", needsContent: !content,
        needsInput: content ? null : "What should the document say? Tell me the content and I will create " + fileName + " in your " + folder + " folder."
      };
    }
  }

  // Find a file and summarize it.
  const findFile = firstMatch(text, [
    /(?:find|locate|look for|search for)\s+(?:a|the|my)?\s*file\s+(?:called|named)?\s*["'“]?([^"'”]+?)["'”]?(?:\s+(?:and|then)\s+|$)/,
    /(?:look for|locate|where is)\s+(?:the|my)?\s*file\s+["'“]?([^"'”]+)/,
    /(?:find|locate|look for|search for)\s+(?:the|my)\s+([\w .-]+\.(?:pdf|docx?|txt|md|csv|xlsx?|pptx?))/
  ]);
  if (findFile) {
    const query = String(findFile[1] || "").trim().replace(/[.?!]+$/, "").slice(0, 100);
    if (query) {
      steps.push(step("search_files", { query, limit: 10 }, "Find " + query));
      if (/summar|read|show|open/.test(text)) {
        steps.push(step("read_text_file", { relative_path: "" }, "Read the match"));
      }
      return { steps, source: "derived", needsPathResolution: true };
    }
  }

  // Launch + type into an app ("open Notepad and type ...", "open VS Code and ...").
  const launchAndType = firstMatch(String(taskText || ""), [
    /^(?:please\s+)?(?:open|launch|start)\s+(?:the\s+)?(notepad|vscode|vs code|visual studio code)\s+(?:and\s+)?(?:type|write|enter)\s+["'\u201c]?([\s\S]{1,4000}?)["'\u201d]?$/i
  ]);
  if (launchAndType) {
    const appName = launchAndType[1].toLowerCase();
    const executable = resolveApplicationName(appName);
    const textToType = String(launchAndType[2] || "").trim();
    if (executable && textToType) {
      const expectedTitle = appName === "notepad" ? "Notepad" : "Visual Studio Code";
      steps.push(step("launch_app", { application: executable }, "Open " + launchAndType[1]));
      steps.push(step("type_text_in_window", { expected_title: expectedTitle, text: textToType }, "Type into " + expectedTitle));
      return { steps, source: "derived" };
    }
  }

  // Launch an app ("open Notepad", "open VS Code").
  const launchApp = firstMatch(text, [
    /(?:open|launch|start)\s+(?:up\s+)?(?:the\s+)?(chrome|edge|notepad|calculator|file explorer|vscode|vs code|visual studio code|spotify|word|excel|outlook|teams|task manager)/,
    /^(?:open|launch|start)\s+(?:the\s+)?([a-z0-9 ._-]{2,40})$/
  ]);
  if (launchApp) {
    const executable = resolveApplicationName(launchApp[1]);
    if (executable) {
      steps.push(step("launch_app", { application: executable }, "Open " + launchApp[1]));
      return { steps, source: "derived" };
    }
  }

  // Open a URL.
  const url = text.match(/https?:\/\/[^\s"'<>]+/);
  if (url) {
    const candidate = url[0].replace(/^http:/, "https:").replace(/[.,;]+$/, "");
    if (/^https:\/\//i.test(candidate)) {
      steps.push(step("open_url", { url: candidate }));
      return { steps, source: "derived" };
    }
  }

  // Install an application.
  const install = firstMatch(text, [
    /install\s+(?:the\s+)?(?:(?:app|application|software|program|package)(?:\s+(?:called|named))?\s+)?["'“]?([a-z0-9][a-z0-9 .+_-]{1,60})["'”]?/
  ]);
  if (install && /install/.test(text)) {
    const packageName = install[1]
      .replace(/\s+(for|on|with|from)\s+.*$/, "")
      .replace(/\s*[.?!]+$/, "")
      .trim();
    if (packageName && !["a", "an", "the", "app", "application"].includes(packageName)) {
      steps.push(step("install_application", { package_id: packageName, silent: true }, "Install " + packageName));
      return { steps, source: "derived" };
    }
  }

  // Permitted Windows settings.
  const setting = matchSetting(text);
  if (setting) {
    steps.push(step("change_setting", setting, "Set " + setting.setting + " to " + setting.value));
    return { steps, source: "derived" };
  }

  return null;
}

const PERMITTED_SETTING_ALIASES = Object.freeze({
  volume: ["volume", "sound level"],
  brightness: ["brightness", "screen brightness"],
  dark_mode: ["dark mode", "dark theme"],
  night_light: ["night light", "blue light"],
  wallpaper_mode: ["wallpaper"],
  taskbar_autohide: ["auto-hide taskbar", "autohide taskbar", "hide taskbar"],
  mute: ["mute", "unmute"]
});

function matchSetting(text) {
  const value = String(text || "").toLowerCase();
  for (const [setting, aliases] of Object.entries(PERMITTED_SETTING_ALIASES)) {
    if (!aliases.some((alias) => value.includes(alias))) continue;
    if (setting === "mute") {
      if (/unmute|turn sound on|sound on/.test(value)) return { setting, value: "off" };
      if (/mute|turn sound off|silence/.test(value)) return { setting, value: "on" };
      continue;
    }
    if (setting === "dark_mode") {
      if (/light mode|turn off dark/.test(value)) return { setting, value: "off" };
      if (/dark mode|dark theme|turn on dark/.test(value)) return { setting, value: "on" };
      continue;
    }
    if (setting === "night_light") {
      if (/off|disable/.test(value)) return { setting, value: "off" };
      return { setting, value: "on" };
    }
    const match = value.match(/(\d{1,3})\s*%?/);
    if (setting === "volume" || setting === "brightness") {
      const level = match ? Math.max(0, Math.min(100, Number(match[1]))) : (/up|raise|increase/.test(value) ? 60 : /down|lower|decrease/.test(value) ? 30 : 50);
      return { setting, value: String(level) };
    }
    if (setting === "wallpaper_mode") return { setting, value: /solid|color|black/.test(value) ? "solid" : "slideshow" };
    if (setting === "taskbar_autohide") return { setting, value: /off|show|disable/.test(value) ? "off" : "on" };
    return { setting, value: "on" };
  }
  return null;
}

/** Build the plan prompt handed to the reasoning model when derivation is ambiguous. */
export function buildPlanPrompt(taskText, context = {}) {
  const device = context.device ? describeDeviceCapability(context.device) : null;
  const catalogue = Object.entries(DEVICE_ACTIONS)
    .filter(([name]) => name !== "run_plan")
    .map(([name, entry]) => "- " + name + " (" + entry.risk + ", " + entry.category + "): " + entry.description +
      (entry.required ? " Required: " + entry.required.join(", ") + "." : ""))
    .join("\n");
  return [
    "You are Megan's desktop planner. Convert the user's request into the smallest number of concrete Windows actions that achieve it.",
    "Return JSON only, with this shape: {\"summary\": string, \"steps\": [{\"action\": string, \"label\": string, \"arguments\": object}], \"verify\": string, \"needs_input\": string|null}.",
    "Rules:",
    "- Use only actions from the catalogue below.",
    "- Prefer 1–4 steps. Never exceed " + MAX_PLAN_STEPS + ".",
    "- Never invent file contents, credentials or paths outside the user's profile.",
    "- Paths are relative to the user's Windows profile (for example Downloads/report.pdf).",
    "- Approval for sensitive actions is handled by Megan, so do not refuse a step for that reason.",
    "- If a required detail is genuinely missing (for example a document body), set needs_input instead of inventing it.",
    "- 'verify' must describe how Megan will confirm the outcome.",
    "",
    "Available actions:",
    catalogue,
    device ? "\nTarget device: " + device.name + " (online: " + device.online + ", permissions: " + [...device.scopes].join(", ") + ")" : "\nTarget device: none enrolled.",
    "\nUser request:\n" + String(taskText || "").slice(0, 8000)
  ].join("\n");
}

/** Parse and validate a model-authored plan. Returns null when unusable. */
export function parsePlannedSteps(raw, { device = null } = {}) {
  let parsed = raw;
  if (typeof raw === "string") {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    const candidate = fenced ? fenced[1] : raw;
    try { parsed = JSON.parse(candidate.trim()); }
    catch {
      const start = candidate.indexOf("{");
      const end = candidate.lastIndexOf("}");
      if (start < 0 || end <= start) return null;
      try { parsed = JSON.parse(candidate.slice(start, end + 1)); }
      catch { return null; }
    }
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.steps)) return null;
  const capability = device ? describeDeviceCapability(device) : null;
  const steps = [];
  for (const [index, item] of parsed.steps.slice(0, MAX_PLAN_STEPS).entries()) {
    const action = String(item?.action || "").trim();
    if (!isDeviceAction(action) || action === "run_plan") return null;
    const args = item?.arguments && typeof item.arguments === "object" && !Array.isArray(item.arguments) ? item.arguments : {};
    const validation = validateDeviceActionArguments(action, args);
    if (!validation.ok) return null;
    if (capability && !capability.scopes.has(DEVICE_ACTIONS[action].scope)) return null;
    steps.push({
      action,
      arguments: args,
      label: String(item?.label || DEVICE_ACTIONS[action].label).slice(0, 160),
      risk: resolveActionRisk(action, args)
    });
  }
  if (!steps.length) return null;
  return {
    summary: String(parsed.summary || "").slice(0, 600),
    steps,
    verify: String(parsed.verify || "").slice(0, 600),
    needsInput: parsed.needs_input ? String(parsed.needs_input).slice(0, 600) : null,
    source: "model"
  };
}

/**
 * Prepare a task for execution: route it, derive or plan steps, and decide whether
 * the whole task can start automatically under the account's autonomy mode.
 *
 * Routine-only plans run immediately in autonomous mode. Any sensitive step forces
 * a single approval before the plan starts, so the user is never asked twice.
 */
export function prepareTask(taskText, { device = null, mode = "autonomous", autonomy = "copilot" } = {}) {
  const route = routeTask(taskText, { devices: device ? [device] : [] });
  if (mode === "supervised" || autonomy === "advisor") {
    return { route, plan: null, requiresApproval: true, reason: "Supervised mode requires approval before any device action runs." };
  }
  const derived = derivePlan(taskText, {});
  if (!derived) {
    return { route, plan: null, requiresApproval: true, reason: "Megan needs to plan this task before it can run." };
  }
  const invalid = derived.steps.filter((item) => !validateDeviceActionArguments(item.action, item.arguments).ok);
  if (invalid.length) {
    return { route, plan: null, requiresApproval: true, reason: "The derived plan did not pass validation." };
  }
  const sensitive = derived.steps.filter((item) => item.risk === RISK_SENSITIVE);
  return {
    route,
    plan: derived,
    requiresApproval: sensitive.length > 0,
    reason: sensitive.length
      ? "This task includes " + sensitive.length + " sensitive step(s) that need approval."
      : "All steps are routine and can run automatically under autonomous mode."
  };
}

/** Human-readable approval summary for a sensitive step. */
export function describeSensitiveStep(action, args = {}) {
  const entry = DEVICE_ACTIONS[action];
  const label = entry?.label || action;
  const details = [];
  if (args.relative_path) details.push("target: " + args.relative_path);
  if (args.source_relative_path) details.push("from: " + args.source_relative_path);
  if (args.destination_relative_path) details.push("to: " + args.destination_relative_path);
  if (args.package_id) details.push("package: " + args.package_id);
  if (args.setting) details.push("setting: " + args.setting + " = " + args.value);
  if (args.application) details.push("application: " + args.application);
  if (args.process_name) details.push("process: " + args.process_name);
  if (args.command) details.push("command: " + args.command);
  if (args.script) details.push("script length: " + String(args.script).length + " characters");
  if (args.query) details.push("query: " + args.query);
  return label + (details.length ? " (" + details.join(", ") + ")" : "");
}

/** Redact secrets and trim argument payloads before showing them to a human. */
export function previewArguments(action, args = {}) {
  const preview = {};
  for (const [key, value] of Object.entries(args || {})) {
    if (/secret|password|token|key/i.test(key)) { preview[key] = "[redacted]"; continue; }
    if (action === "ui_automation" && String(args.operation || "").toLowerCase() === "set_value" && key === "value") {
      preview[key] = typeof value === "string" ? `[hidden field value; ${value.length} characters]` : "[hidden field value]";
      continue;
    }
    if (typeof value === "string" && value.length > 400) { preview[key] = value.slice(0, 400) + "…"; continue; }
    preview[key] = value;
  }
  return preview;
}

/**
 * Interpret a device result payload. The Windows agent returns
 * { status, output, evidence, artifacts } and this normalises it for storage.
 */
export function interpretStepResult(payload = {}) {
  const status = ["completed", "failed", "skipped", "cancelled"].includes(payload.status)
    ? payload.status
    : payload.ok === false ? "failed" : "completed";
  const output = typeof payload.output === "string" ? payload.output
    : typeof payload.result === "string" ? payload.result
      : payload.output === undefined ? "" : JSON.stringify(payload.output).slice(0, 20000);
  return {
    status,
    output: String(output || "").slice(0, 20000),
    error: payload.error ? String(payload.error).slice(0, 2000) : null,
    evidence: payload.evidence && typeof payload.evidence === "object" ? payload.evidence : {},
    artifacts: Array.isArray(payload.artifacts) ? payload.artifacts.slice(0, 8) : []
  };
}

/**
 * Verification receipts.
 *
 * A plan step reporting "completed" only proves the agent sent the action. This module
 * decides whether the *outcome* was actually observed, so Megan never reports success
 * because an application opened. Each rule returns:
 *   { required, satisfied, evidence, detail }
 *
 * Rules are keyed by the action that produced the observation. They are intentionally
 * conservative: when the application exposes no reliable state, the receipt says
 * "unverified" and the report says so instead of claiming the outcome.
 */
export const VERIFIERS = Object.freeze({
  /**
   * Media playback. The Windows agent reports `media_session` evidence from the system
   * transport controls when one exists; without it we can only confirm that the player
   * was opened, never that audio is playing.
   */
  media_playback({ steps = [], evidence = {} }) {
    const played = steps.filter((item) => item.action === "media_control" &&
      ["play", "play_pause"].includes(String(item.arguments?.command || "")));
    if (!played.length) return { required: false, satisfied: true, evidence: {}, detail: "No playback step was requested." };
    const session = evidence.media_session && typeof evidence.media_session === "object" ? evidence.media_session : null;
    if (session && (session.playing === true || session.status === "playing")) {
      return {
        required: true, satisfied: true,
        evidence: { playing: true, title: session.title || null, artist: session.artist || null, source_app: session.source_app || null },
        detail: "Playback state confirmed by the Windows media session" +
          (session.title ? " (" + session.title + (session.artist ? " — " + session.artist : "") + ")" : "") + "."
      };
    }
    const launched = steps.find((item) => item.action === "launch_app" || item.action === "open_app");
    return {
      required: true, satisfied: false,
      evidence: { playing: false, session_available: Boolean(session), launched: Boolean(launched) },
      detail: launched
        ? "The player was opened, but Windows exposed no playback state, so Megan cannot confirm audio is playing."
        : "The playback command was sent, but Windows exposed no playback state, so Megan cannot confirm audio is playing."
    };
  },

  /** A saved document is verified by reading it back, not by the write succeeding. */
  file_created({ steps = [], evidence = {} }) {
    const written = steps.filter((item) => item.action === "write_text_file");
    if (!written.length) return { required: false, satisfied: true, evidence: {}, detail: "No document step was requested." };
    const path = evidence.path || written[written.length - 1].arguments?.relative_path || null;
    if (evidence.verified === false) {
      return {
        required: true, satisfied: false, evidence: { path },
        detail: "The write could not be confirmed by reading back " + (path || "the document") + "."
      };
    }
    if (evidence.exists === true || Number(evidence.bytes) > 0 || Number(evidence.characters) > 0) {
      return {
        required: true, satisfied: true,
        evidence: { path, bytes: evidence.bytes ?? null, characters: evidence.characters ?? null, verified: evidence.verified ?? true },
        detail: "Saved and re-read " + (path || "the document") + "."
      };
    }
    return {
      required: true, satisfied: false, evidence: { path },
      detail: "The write reported no bytes for " + (path || "the document") + ", so the file could not be confirmed."
    };
  },

  /** Downloaded file verification checks real non-empty presence on disk. */
  download_verified({ steps = [], evidence = {} }) {
    const checks = steps.filter((item) => item.action === "verify_download");
    if (!checks.length) return { required: false, satisfied: true, evidence: {}, detail: "No download check was requested." };
    const dl = evidence.download && typeof evidence.download === "object" ? evidence.download : evidence;
    if (dl.exists === true && Number(dl.bytes) > 0) {
      return {
        required: true, satisfied: true,
        evidence: { path: dl.path || null, bytes: Number(dl.bytes) },
        detail: "Confirmed downloaded file " + (dl.path || "") + " (" + Number(dl.bytes) + " bytes)."
      };
    }
    return {
      required: true, satisfied: false,
      evidence: { path: dl.path || null },
      detail: "No matching non-empty downloaded file was confirmed."
    };
  },

  /**
   * Applications are verified by observing the process, not by Start-Process returning.
   * `launch_app`/`open_app` report the resolved process and a post-launch probe, so this
   * checks that specific observation rather than a generic window count.
   */
  application_running({ steps = [], evidence = {} }) {
    const launched = steps.filter((item) => item.action === "launch_app" || item.action === "open_app");
    if (!launched.length) return { required: false, satisfied: true, evidence: {}, detail: "No application launch was requested." };
    const probe = evidence.launch && typeof evidence.launch === "object" ? evidence.launch : null;
    if (probe && probe.process_running === true) {
      return {
        required: true, satisfied: true,
        evidence: {
          process_name: probe.process_name || null,
          process_id: probe.process_id || null,
          window_title: probe.window_title || null
        },
        detail: "Confirmed " + (probe.process_name || "the application") + " is running" +
          (probe.window_title ? " with its window open (" + probe.window_title + ")" : "") + "."
      };
    }
    if (probe && probe.process_running === false) {
      return {
        required: true, satisfied: false,
        evidence: { process_name: probe.process_name || null },
        detail: "The launch command was accepted, but " + (probe.process_name || "the application") +
          " was not running when checked, so the app did not open."
      };
    }
    if (evidence.window_title || evidence.process_id || Number(evidence.window_count) > 0) {
      return {
        required: true, satisfied: true,
        evidence: { window_title: evidence.window_title || null, process_id: evidence.process_id || null },
        detail: "Confirmed the application window" + (evidence.window_title ? " (" + evidence.window_title + ")" : "") + "."
      };
    }
    return { required: false, satisfied: true, evidence: {}, detail: "The agent reported no launch observation to check." };
  },

  /** A screenshot is verified by the returned image bytes. */
  screenshot_captured({ steps = [], evidence = {}, artifacts = [] }) {
    const captured = steps.filter((item) => item.action === "screenshot");
    if (!captured.length) return { required: false, satisfied: true, evidence: {}, detail: "No screenshot was requested." };
    if (captured.length !== 1) {
      return {
        required: true,
        satisfied: false,
        evidence: {},
        detail: "Only one screenshot can be stored per task; use separate approved tasks for multiple captures."
      };
    }
    const image = (Array.isArray(artifacts) ? artifacts : []).find((item) =>
      item?.stored === true &&
      item?.artifact_type === "screenshot" &&
      item?.mime_type === "image/jpeg" &&
      Number.isSafeInteger(Number(item?.byte_size)) &&
      Number(item.byte_size) > 0
    );
    if (image) {
      return {
        required: true, satisfied: true,
        evidence: {
          width: Number(image.width) || null,
          height: Number(image.height) || null,
          bytes: Number(image.byte_size)
        },
        detail: "Captured and saved a " + (image.width ? image.width + "x" + image.height + " " : "") + "primary-display screenshot."
      };
    }
    return { required: true, satisfied: false, evidence: {}, detail: "Screenshot capture returned no stored screenshot artifact." };
  }
});

/**
 * Build the verification receipt for a finished plan.
 * `stepResults` is the normalised step list, `evidence` the merged agent evidence and
 * `artifacts` any returned image/document payloads.
 */
export function buildVerificationReceipt({ stepResults = [], evidence = {}, artifacts = [] } = {}) {
  const steps = (Array.isArray(stepResults) ? stepResults : []).map((item) => ({
    action: String(item.action || ""),
    label: item.label,
    status: item.status,
    arguments: item.arguments && typeof item.arguments === "object" ? item.arguments : {}
  }));
  const merged = evidence && typeof evidence === "object" ? evidence : {};
  const receipts = [];
  for (const verify of Object.values(VERIFIERS)) {
    const receipt = verify({ steps, evidence: merged, artifacts });
    if (receipt.required) receipts.push(receipt);
  }
  const unverified = receipts.filter((item) => !item.satisfied);
  return {
    receipts,
    verified: receipts.length > 0 && unverified.length === 0,
    unverified: unverified.map((item) => item.detail),
    summary: receipts.length
      ? receipts.map((item) => (item.satisfied ? "✓ " : "⚠ ") + item.detail).join("\n")
      : ""
  };
}

/** Build the plain-language completion report for a task. */
export function buildCompletionReport({ title, steps = [], errors = [], verify = "", verification = null } = {}) {
  const completed = steps.filter((item) => item.status === "completed");
  const failed = steps.filter((item) => item.status === "failed");
  const unverified = Array.isArray(verification?.unverified) ? verification.unverified : [];
  const lines = [];
  // A plan whose steps all ran but whose outcome was not observed is not "done".
  if (completed.length === steps.length && steps.length && unverified.length) {
    lines.push("Steps ran, but the outcome is unconfirmed for " + String(title || "the task").replace(/\.$/, "") + ".");
  } else {
    lines.push(completed.length === steps.length && steps.length
      ? "Done — " + String(title || "the task").replace(/\.$/, "") + "."
      : failed.length ? "Partially completed." : "No steps ran.");
  }
  for (const item of steps) {
    const marker = item.status === "completed" ? "✓" : item.status === "failed" ? "✕" : "•";
    lines.push(marker + " " + (item.label || item.action) +
      (item.status === "failed" && item.error ? " — " + item.error : "") +
      (item.result && item.status === "completed" ? ": " + String(item.result).split("\n")[0].slice(0, 220) : ""));
  }
  if (verification && verification.summary) lines.push(verification.summary);
  else if (verify) lines.push("Verification: " + verify);
  if (errors.length) lines.push("Issues: " + errors.slice(0, 3).join("; "));
  return lines.join("\n").slice(0, 12000);
}

export { PERMITTED_SETTINGS, RISK_ROUTINE, RISK_SENSITIVE, suggestDeviceActions };
