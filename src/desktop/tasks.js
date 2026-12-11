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
  if (/(play|resume)\s+(some\s+)?(music|a song|something|spotify|a playlist)/.test(text) || /^play$/.test(text.trim())) {
    if (/spotify/.test(text)) steps.push(step("launch_app", { application: "Spotify.exe" }, "Open Spotify"));
    steps.push(step("media_control", { command: "play" }, "Start playback"));
    return { steps, source: "derived" };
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

  // Launch + type into an app ("open VS Code and ...").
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

  // Explicit PowerShell request.
  const script = firstMatch(String(taskText || ""), [/```(?:powershell|pwsh)\s*\n([\s\S]*?)```/i]);
  if (script) {
    steps.push(step("run_powershell", { script: script[1].trim() }));
    return { steps, source: "derived" };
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

/** Build the plain-language completion report for a task. */
export function buildCompletionReport({ title, steps = [], errors = [], verify = "" } = {}) {
  const completed = steps.filter((item) => item.status === "completed");
  const failed = steps.filter((item) => item.status === "failed");
  const lines = [];
  lines.push(completed.length === steps.length && steps.length
    ? "Done — " + String(title || "the task").replace(/\.$/, "") + "."
    : failed.length ? "Partially completed." : "No steps ran.");
  for (const item of steps) {
    const marker = item.status === "completed" ? "✓" : item.status === "failed" ? "✕" : "•";
    lines.push(marker + " " + (item.label || item.action) +
      (item.status === "failed" && item.error ? " — " + item.error : "") +
      (item.result && item.status === "completed" ? ": " + String(item.result).split("\n")[0].slice(0, 220) : ""));
  }
  if (verify) lines.push("Verification: " + verify);
  if (errors.length) lines.push("Issues: " + errors.slice(0, 3).join("; "));
  return lines.join("\n").slice(0, 12000);
}

export { PERMITTED_SETTINGS, RISK_ROUTINE, RISK_SENSITIVE, suggestDeviceActions };
