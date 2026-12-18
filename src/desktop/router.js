// Megan universal task router.
//
// Users should never have to choose a tool, execution target, Composio account or
// application. This module inspects the natural-language request together with the
// capabilities that are actually available right now (enrolled devices, connected
// apps, cloud tool queue) and decides:
//
//   1. which execution surface to use (device, cloud, browser-native, none),
//   2. which catalogue actions are the best fit,
//   3. which model profile should reason about the task.
//
// The router is deliberately deterministic and explainable. It is a first-pass
// classifier, not the planner: the model can still change its mind once it sees the
// discovered tool schemas. Its job is to keep Megan from answering "here is a
// script you can run" when direct execution is available.

import {
  DEVICE_ACTIONS,
  PERMISSION_SCOPES,
  resolveActionRisk,
  RISK_SENSITIVE
} from "./catalog.js";

const DEVICE_VERBS = [
  "open", "launch", "start", "run", "play", "pause", "resume", "stop playing",
  "close", "quit", "kill", "screenshot", "screen shot", "capture", "clipboard",
  "copy", "paste", "type", "click", "press the", "select the", "fill the field",
  "inspect controls", "move window", "arrange windows", "snap", "monitors", "displays", "install", "uninstall", "download",
  "organize", "organise", "sort", "move", "rename", "delete", "remove file",
  "create a document", "create a file", "create a folder", "make a folder",
  "save to", "save it", "save a", "write a file", "read the file", "find the file",
  "find a file", "search my", "look for the file", "summarize the file",
  "summarise the file", "vs code", "notepad", "excel", "word", "spotify",
  "chrome", "edge", "browser", "powershell", "terminal", "command prompt",
  "desktop", "downloads folder", "documents folder", "my pc", "my computer",
  "on my windows", "windows pc", "my laptop", "this laptop", "taskbar",
  "volume", "brightness", "wallpaper", "dark mode", "settings"
];

const DEVICE_NOUNS = [
  "spotify", "chrome", "vscode", "vs code", "notepad", "explorer", "file explorer",
  "excel", "outlook", "word", "teams", "slack app", "task manager",
  "downloads", "desktop folder", "documents", "screenshots folder",
  "recycle bin", "control panel", "windows settings"
];

const CLOUD_HINTS = [
  "email", "gmail", "outlook inbox", "calendar", "meeting", "slack", "notion",
  "google drive", "dropbox", "github", "jira", "linear", "send a message",
  "post to", "tweet", "sheet", "spreadsheet", "airtable", "hubspot", "salesforce"
];

const BROWSER_HINTS = [
  "search the web", "google", "look up online", "latest news", "browse to",
  "website", "url", "http://", "https://"
];

const CODING_HINTS = [
  "code", "function", "bug", "compile", "typescript", "javascript", "python",
  "react", "sql", "api", "refactor", "test", "repository", "git", "pull request",
  "class", "stack trace", "build error"
];

const VISION_HINTS = ["image", "screenshot", "photo", "picture", "diagram", "chart", "look at this"];

/** Score how strongly a phrase indicates a given surface. */
function countMatches(text, phrases) {
  let score = 0;
  for (const phrase of phrases) {
    if (text.includes(phrase)) score += phrase.includes(" ") ? 2 : 1;
  }
  return score;
}

export function scoreTaskSurfaces(taskText = "", { hasImage = false } = {}) {
  const text = String(taskText || "").toLowerCase();
  const deviceScore =
    countMatches(text, DEVICE_VERBS) * 2 +
    countMatches(text, DEVICE_NOUNS) * 3 +
    (/on my (pc|computer|laptop|windows)/.test(text) ? 6 : 0) +
    (/(downloads|documents|desktop)\s*(folder|directory)/.test(text) ? 4 : 0);
  const cloudScore = countMatches(text, CLOUD_HINTS) * 2;
  const browserScore = countMatches(text, BROWSER_HINTS) * 2;
  return {
    device: deviceScore,
    cloud: cloudScore,
    browser: browserScore,
    vision: hasImage ? 6 : countMatches(text, VISION_HINTS),
    coding: countMatches(text, CODING_HINTS)
  };
}

/**
 * Choose the best model profile for the request.
 * The existing chat pipeline uses fast/reasoning/coding/vision.
 */
export function chooseModelProfileForTask(taskText = "", { hasImage = false, isDesktopTask = false } = {}) {
  if (hasImage) return "vision";
  const scores = scoreTaskSurfaces(taskText, { hasImage });
  if (scores.coding >= 2) return "coding";
  if (isDesktopTask && String(taskText).length > 220) return "reasoning";
  if (scores.coding >= 1 && /(fix|debug|implement|write|refactor)/.test(String(taskText).toLowerCase())) return "coding";
  if (scores.vision >= 2) return "vision";
  if (/(plan|analy[sz]e|compare|research|explain why|strategy|design|multi-step|workflow|orchestrat)/.test(String(taskText).toLowerCase())) return "reasoning";
  return isDesktopTask ? "reasoning" : "fast";
}

const PERMISSION_BY_SCOPE = new Map([
  ["system.info", "system.info"],
  ["process.list", "process.list"],
  ["process.control", "process.control"],
  ["files.read", "files.read"],
  ["files.create", "files.create"],
  ["files.modify", "files.modify"],
  ["files.delete", "files.delete"],
  ["desktop.launch", "desktop.launch"],
  ["desktop.input", "desktop.input"],
  ["desktop.capture", "desktop.capture"],
  ["desktop.clipboard", "desktop.clipboard"],
  ["desktop.windows", "desktop.windows"],
  ["desktop.media", "desktop.media"],
  ["browser.open", "browser.open"],
  ["browser.automate", "browser.automate"],
  ["shell.powershell", "shell.powershell"],
  ["software.install", "software.install"],
  ["settings.system", "settings.system"]
]);

/** Normalise a device row from the database into the router's capability model. */
export function describeDeviceCapability(device = {}) {
  const scopes = Array.isArray(device.permission_scopes)
    ? device.permission_scopes.filter((scope) => PERMISSION_BY_SCOPE.has(scope))
    : [];
  const heartbeat = device.last_heartbeat_at || device.last_seen_at;
  const lastSeen = heartbeat ? Date.parse(heartbeat) : null;
  return {
    id: device.id || null,
    name: device.name || "Windows PC",
    status: device.status || "active",
    online: device.status === "active" && (lastSeen === null ? false : Date.now() - lastSeen < 3 * 60 * 1000),
    scopes: new Set(scopes),
    agent_version: device.agent_version || null
  };
}

/** Find catalogue actions whose permission scope the device has not granted. */
export function missingScopesForAction(action, capability) {
  const entry = DEVICE_ACTIONS[String(action || "").toLowerCase()];
  if (!entry) return ["unknown.action"];
  if (!capability?.scopes) return [];
  if (entry.scope === "desktop.launch" && capability.scopes.has("desktop.launch")) return [];
  return capability.scopes.has(entry.scope) ? [] : [entry.scope];
}

/**
 * Pick the most capable available device.
 * Preference: online and active > recently seen > any active.
 */
export function selectBestDevice(devices = []) {
  const described = (Array.isArray(devices) ? devices : [])
    .map(describeDeviceCapability)
    .filter((device) => device.status === "active" && device.online);
  if (!described.length) return null;
  return described.sort((left, right) => Number(right.online) - Number(left.online))[0];
}

/**
 * Route a task. Returns an explainable decision plus everything the caller needs
 * to persist a job, build a plan prompt, or explain an honest limitation.
 *
 * @param {string} taskText Natural-language request
 * @param {{ devices?: object[], connectedApps?: object[], composioConfigured?: boolean, hasImage?: boolean, requestedTarget?: string }} context
 */
export function routeTask(taskText, context = {}) {
  const text = String(taskText || "").trim();
  const devices = Array.isArray(context.devices) ? context.devices : [];
  const connectedApps = Array.isArray(context.connectedApps) ? context.connectedApps : [];
  const scores = scoreTaskSurfaces(text, { hasImage: Boolean(context.hasImage) });
  const device = selectBestDevice(devices);
  const needsDesktop = scores.device >= 3 && scores.device >= scores.cloud;
  const needsCloud = scores.cloud >= 3 && scores.cloud > scores.device;
  const needsBrowser = scores.browser >= 2 && !needsDesktop && !needsCloud;
  const modelProfile = chooseModelProfileForTask(text, {
    hasImage: Boolean(context.hasImage),
    isDesktopTask: needsDesktop || needsBrowser
  });

  const reasons = [];
  const suggestedActions = needsDesktop || needsBrowser ? suggestDeviceActions(text) : [];
  if (needsDesktop) reasons.push("The request names a desktop operation.");
  if (needsCloud) reasons.push("The request targets a connected cloud application.");
  if (needsBrowser) reasons.push("The request needs a browser page or live web content.");

  // A requested surface can only be honoured when it is actually available.
  let surface = "answer";
  if (needsDesktop || needsBrowser) {
    if (device) {
      surface = "device";
      reasons.push("An enrolled Windows device is available for direct execution.");
    } else if (needsBrowser) {
      surface = "browser";
      reasons.push("No enrolled device is online, so Megan will use browser-native tools.");
    } else {
      surface = "device-offline";
      reasons.push("The task needs a Windows device but no device is enrolled or online.");
    }
  } else if (needsCloud) {
    if (connectedApps.some((app) => String(app.status || "").toUpperCase() === "ACTIVE")) {
      surface = "cloud";
      reasons.push("A connected app can perform this task.");
    } else {
      surface = "cloud-unavailable";
      reasons.push("The request targets a connected app, but no app connection is active.");
    }
  } else {
    reasons.push("The request can be answered without tool execution.");
  }

  return {
    surface,
    modelProfile,
    scores,
    deviceId: device?.id || null,
    deviceName: device?.name || null,
    suggestedActions,
    requiresApproval: suggestedActions.some((item) => item.risk === RISK_SENSITIVE),
    reasons,
    limitation: surface === "device-offline"
      ? "No enrolled Windows PC is online. Enroll a device from Execution Center or run the device agent on the target PC."
      : surface === "cloud-unavailable"
        ? "No connected app is active for this request. Connect the required app under App connections."
        : null
  };
}

// Order matters: more specific intents are matched first.
const INTENT_RULES = [
  { action: "screenshot", patterns: [/screenshot/, /screen ?shot/, /capture (the )?screen/, /grab the screen/] },
  { action: "get_system_info", patterns: [/system info/, /specs/, /what windows/, /uptime/, /computer name/] },
  { action: "get_disk_usage", patterns: [/disk (usage|space)/, /free space/, /storage (left|space)/] },
  { action: "get_processes", patterns: [/running (apps|applications|processes)/, /what('s| is) running/, /task manager/] },
  { action: "organize_folder", patterns: [/organi[sz]e (my )?(downloads|desktop|documents)/, /tidy (my )?downloads/, /sort (my )?(downloads|files)/, /clean up (my )?downloads/] },
  { action: "search_files", patterns: [/find (a |the )?file/, /search (my )?(files|computer|pc)/, /locate (the |a )?file/, /where is (the |my )?file/] },
  { action: "read_text_file", patterns: [/read (the |my )?file/, /open and read/, /summar(y|ise|ize) (the |my )?file/] },
  { action: "write_text_file", patterns: [/create (a )?(document|file|note)/, /write (a )?(document|file|note)/, /save (it|this|that) to (my )?(desktop|documents|downloads)/, /make a (document|note)/] },
  { action: "install_application", patterns: [/install (an |the )?(app|application|software|program)/, /set up (an |the )?app/] },
  { action: "launch_app", patterns: [/open (chrome|edge|notepad|vscode|vs code|spotify|excel|word|outlook|teams|explorer|media player)/, /launch (the )?app/, /start (chrome|edge|notepad|vscode|spotify)/, /play (music|something|a song|.+?) (on|in) (spotify|youtube music|media player)/] },
  { action: "media_control", patterns: [/play (music|a song|something)/, /play .* on (spotify|youtube music|media player)/, /pause (the )?(music|song|playback)/, /skip (the )?(song|track)/, /volume (up|down)/, /mute/] },
  { action: "browser_search", patterns: [/search (the web|online|google)/, /google (for )?/, /look up /] },
  { action: "open_url", patterns: [/open (the )?(website|page|url|link)/, /go to https?:\/\//, /navigate to/] },

  { action: "ui_automation", patterns: [/click (the )?.{1,80} button/, /press (the )?.{1,80} button/, /select (the )?.{1,80} (menu|tab|option)/, /fill (the )?.{1,80} field/, /inspect (the )?(controls|buttons|fields) in/] },
  { action: "move_window", patterns: [/move .{1,80} (to|onto) (the )?(left|right|center|second|third|first) (side|monitor|screen)/, /snap .{1,80} (left|right|center)/, /arrange (my )?windows/] },
  { action: "list_displays", patterns: [/list (my )?(monitors|displays|screens)/, /show (my )?(monitors|displays)/, /what (monitors|displays|screens) (do i have|are connected)/] },
  { action: "list_windows", patterns: [/open windows/, /what('s| is) open/] },
  { action: "close_app", patterns: [/close (the )?(app|window|chrome|edge|notepad|vscode|spotify)/, /quit (the )?app/] },
  { action: "clipboard_write", patterns: [/copy (this|that) to (the )?clipboard/, /put .* on (the )?clipboard/] },
  { action: "clipboard_read", patterns: [/what('s| is) on (the )?clipboard/, /read (the )?clipboard/] },
  { action: "run_powershell", patterns: [/run (a )?(powershell|terminal) (command|script)/, /execute (a )?command/] },
  { action: "change_setting", patterns: [/change (my )?(windows )?(settings|volume|brightness|wallpaper)/, /turn on dark mode/, /set (the )?volume/, /change wallpaper/] }
];

/** Deterministic first-pass action suggestions. The planner may refine these. */
export function suggestDeviceActions(taskText = "") {
  const text = String(taskText || "").toLowerCase();
  const matches = [];
  for (const rule of INTENT_RULES) {
    if (!rule.patterns.some((pattern) => pattern.test(text))) continue;
    const entry = DEVICE_ACTIONS[rule.action];
    if (!entry) continue;
    matches.push({ action: rule.action, risk: entry.risk, label: entry.label, category: entry.category });
  }
  if (!matches.length && /open|launch|start/.test(text)) {
    const entry = DEVICE_ACTIONS.launch_app;
    matches.push({ action: "launch_app", risk: entry.risk, label: entry.label, category: entry.category });
  }
  return matches.slice(0, 4);
}

/**
 * Build the tool availability block for the system prompt.
 * This is how Megan discovers capabilities dynamically instead of relying on a
 * hardcoded list of tool slugs.
 */
export function buildCapabilityBrief({ devices = [], connectedApps = [], cloudQueueAvailable = false, webSearchAvailable = true } = {}) {
  const lines = [];
  if (webSearchAvailable) {
    lines.push("WEB RESEARCH: available. Use MEGAN_WEB_SEARCH for live web queries and MEGAN_FETCH_WEBPAGE to read public HTTPS URLs.");
  }
  const online = devices.filter((device) => describeDeviceCapability(device).online);
  if (online.length) {
    lines.push(
      "WINDOWS DESKTOP EXECUTION: available. " + online.length + " enrolled device(s) online now (" +
      online.map((d) => d.name).join(", ") + "). Routine desktop actions run automatically; sensitive actions need one approval."
    );
    lines.push(
      "Device action catalogue: " +
      Object.entries(DEVICE_ACTIONS)
        .filter(([name]) => name !== "run_plan")
        .map(([name, entry]) => name + (entry.risk === RISK_SENSITIVE ? " [approval]" : ""))
        .join(", ") + "."
    );
  } else {
    lines.push(
      "WINDOWS DESKTOP EXECUTION: unavailable right now. " +
      (devices.length
        ? "The enrolled Windows device has not sent a recent heartbeat, so no enrolled Windows PC is online."
        : "No enrolled Windows PC is online. Enroll a device from Execution Center to enable desktop actions.") +
      " Do not claim desktop actions are available. Explain the limitation in plain English and continue with any cloud or browser work that is possible."
    );
  }
  if (connectedApps.length) {
    lines.push(
      "CONNECTED APPS: " + connectedApps.length + " active connection(s) (" +
      [...new Set(connectedApps.map((app) => app.toolkit || app.app || "app"))].join(", ") + "). Discover their tools dynamically."
    );
  } else {
    lines.push("CONNECTED APPS: none active. Do not claim any connected-app action ran.");
  }
  if (cloudQueueAvailable) lines.push("DURABLE CLOUD QUEUE: available for scheduled or long-running tool work.");
  return lines.join("\n");
}

/**
 * Plan-time guard: reject a device plan that asks for a capability the device has
 * not granted, or that bundles a sensitive step into a routine-only plan.
 */
export function validatePlanAgainstDevice(steps = [], capability = null) {
  const problems = [];
  const list = Array.isArray(steps) ? steps : [];
  if (!list.length) problems.push("A desktop plan needs at least one step.");
  if (list.length > 12) problems.push("A desktop plan may contain at most 12 steps.");
  list.forEach((step, index) => {
    const action = String(step?.action || "");
    const entry = DEVICE_ACTIONS[action];
    if (!entry) { problems.push("Step " + (index + 1) + " uses an unsupported action."); return; }
    const missing = missingScopesForAction(action, capability);
    if (missing.length) {
      problems.push("Step " + (index + 1) + " (" + action + ") needs the " + missing.join(", ") + " permission, which this device has not granted.");
    }
    const risk = resolveActionRisk(action, step.arguments || {});
    if (risk === RISK_SENSITIVE && step.approved !== true) {
      // Not an error: the executor must pause for approval instead.
      problems.push("Step " + (index + 1) + " (" + action + ") is sensitive and must be approved before execution.");
    }
  });
  return { ok: problems.length === 0, problems };
}

export { PERMISSION_SCOPES };
