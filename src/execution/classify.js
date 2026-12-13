// Megan execution intent classifier.
//
// The pipeline starts here: before any tool is offered to a model, Megan decides
// whether a request is ordinary conversation or an actionable assignment. This
// module is deliberately deterministic and dependency-free so it can be unit tested
// and so the same decision is reachable from text, voice and the API.
//
// The failure this removes is the "recognised the command but only explained it"
// behaviour: if a request is classified as actionable, the chat pipeline is told to
// act with its tools instead of answering with prose or a script.

/** Kinds of actionable work Megan can recognise. */
export const INTENT_KINDS = Object.freeze([
  "conversation",
  "desktop",
  "online",
  "connected-app",
  "research",
  "document",
  "mixed"
]);

/**
 * Phrase families. Each entry scores a surface. A phrase that contains a space is
 * weighted higher because it is more specific ("organise my downloads" beats "open").
 */
const ACTION_PHRASES = {
  desktop: [
    "open ", "launch ", "start ", "close ", "quit ", "switch to ", "focus ",
    "on my pc", "on my computer", "on my laptop", "on my windows", "my pc", "my computer",
    "notepad", "spotify", "vs code", "vscode", "visual studio code", "excel", "word ",
    "chrome", "edge", "file explorer", "windows settings", "task manager", "control panel",
    "play music", "play a song", "play the song", "pause the music", "next song", "skip track",
    "screenshot", "screen shot", "capture the screen", "clipboard", "type into", "click ",
    "volume", "brightness", "dark mode", "wallpaper", "install ", "uninstall ",
    "downloads folder", "documents folder", "desktop folder", "recycle bin",
    "organize my", "organise my", "tidy my", "sort my", "clean up my",
    "rename ", "move the file", "copy the file", "delete the file",
    "find the file", "find a file", "where is the file", "search my files", "search my computer",
    "read the file", "open the file", "save it to", "save this to", "create a document",
    "create a file", "create a folder", "make a folder", "write a file", "write a note",
    "take a screenshot", "system info", "disk space", "free space", "running apps",
    "running applications", "what's running", "shut down", "restart the pc", "lock the screen"
  ],
  online: [
    "search the web", "search online", "google ", "look up ", "browse to", "open the website",
    "navigate to", "go to http", "search for http", "visit ", "fill in the form", "fill out the form",
    "upload the file", "download the file", "open https://", "in the browser", "web page", "webpage"
  ],
  research: [
    "research ", "compare ", "find out about", "summarise ", "summarize ", "gather information",
    "latest news", "what is the current", "what's the current", "how much does", "who is ",
    "investigate ", "look into ", "fact check", "cite sources", "multiple sources"
  ],
  document: [
    "write a report", "create a report", "prepare a report", "make a report", "draft a report",
    "create a document", "write a document", "prepare a document", "make a document",
    "write an email", "draft an email", "create a summary", "write a summary",
    "save it as a pdf", "downloadable report", "create a spreadsheet", "write a plan"
  ],
  "connected-app": [
    "my email", "my inbox", "gmail", "outlook", "send an email", "send an email to",
    "calendar", "schedule a meeting", "create an event", "google drive", "dropbox",
    "google docs", "google sheet", "google sheets", "notion", "slack", "github",
    "jira", "linear", "airtable", "hubspot", "salesforce", "share the document"
  ]
};

/** Words that indicate the user wants an outcome, not an explanation. */
const EXECUTION_VERBS = /\b(open|launch|start|close|quit|play|pause|resume|skip|stop|type|click|press|find|search|locate|read|write|create|make|save|download|upload|install|uninstall|move|copy|rename|delete|organi[sz]e|tidy|sort|clean up|set|change|switch|focus|take|capture|send|draft|prepare|schedule|add|remove|update|check|compare|gather|research|fill|submit|book|order|run|execute)\b/i;

/** Wording that asks *how* rather than asking Megan to do it. */
const EXPLANATION_PATTERNS = [
  /^\s*how (do|can|would|should) (i|we|you|one)\b/i,
  /^\s*how (does|do) .+ work\b/i,
  /^\s*(what|which) (is|are) the (best|easiest) way\b/i,
  /^\s*why (does|do|is|are)\b/i,
  /^\s*what (is|are|does|do)\b(?! you (do|know) about)/i,
  /^\s*(explain|describe|define|tell me about)\b/i,
  /^\s*can you (explain|describe|tell me|show me how)\b/i,
  /^\s*(is|are) (there|it|this|that)\b/i,
  /^\s*(should|would|could) (i|we)\b/i
];

/** Requests that explicitly ask for steps instead of execution. */
const INSTRUCTION_REQUEST = /\b(give me|show me|walk me through|what are) (the )?(steps|instructions|commands|code|script|snippet)\b/i;

/** Sensitive outcome words that always demand confirmation before execution. */
const CONSEQUENTIAL = [
  /\b(send|post|publish|tweet|email|message|invite|share)\b.*\b(to|on|with)\b/i,
  /\b(delete|erase|wipe|format|destroy|uninstall)\b/i,
  /\b(pay|purchase|buy|checkout|transfer|refund|subscribe|book|order)\b/i,
  /\b(install|remove) (the )?(software|application|app|driver)\b/i,
  /\b(change|reset) .*(password|pin|credential|api key)\b/i,
  /\b(shut ?down|reboot|restart|sleep|hibernate|lock) (the )?(pc|computer|laptop|windows|system)\b/i
];

function scorePhrases(text, phrases) {
  let score = 0;
  for (const phrase of phrases) {
    if (!text.includes(phrase)) continue;
    score += phrase.includes(" ") ? 2 : 1;
  }
  return score;
}

/**
 * Classify a natural-language request.
 *
 * @param {string} taskText
 * @param {{ hasImage?: boolean, hasAttachment?: boolean, voice?: boolean }} [options]
 * @returns {{ kind: string, actionable: boolean, consequential: boolean, surface: string|null,
 *             confidence: number, requiresVerification: boolean, scores: object, reasons: string[] }}
 */
export function classifyIntent(taskText, options = {}) {
  const raw = String(taskText || "").trim();
  const text = " " + raw.toLowerCase() + " ";
  const reasons = [];
  const scores = {
    desktop: scorePhrases(text, ACTION_PHRASES.desktop),
    online: scorePhrases(text, ACTION_PHRASES.online),
    research: scorePhrases(text, ACTION_PHRASES.research),
    document: scorePhrases(text, ACTION_PHRASES.document),
    "connected-app": scorePhrases(text, ACTION_PHRASES["connected-app"])
  };

  const verb = EXECUTION_VERBS.test(text);
  if (verb) reasons.push("The request contains an execution verb.");
  const explanation = EXPLANATION_PATTERNS.some((pattern) => pattern.test(raw));
  const wantsInstructions = INSTRUCTION_REQUEST.test(text);
  if (explanation) reasons.push("The request asks how something works, so an answer may be enough.");
  if (wantsInstructions) reasons.push("The request explicitly asks for steps rather than execution.");

  // Explicit desktop location language is decisive: the user is talking about their PC.
  if (/on my (pc|computer|laptop|windows machine)|my (pc|computer|laptop)\b/.test(text)) {
    scores.desktop += 6;
    reasons.push("The request names the user's own computer.");
  }
  // Explicit first-person ownership of an execution surface implies execution.
  if (/\b(on|in) my (spotify|chrome|edge|notepad|vscode|vs code|excel|word|outlook|teams)\b/.test(text)) {
    scores.desktop += 4;
  }
  if (/^\s*(please\s+)?(megan[,\s]+)?(open|launch|start|play|close|quit|take|find|search|create|write|save|move|copy|delete|organi[sz]e|set|change|install|download|run)\b/.test(text)) {
    scores.desktop += 3;
    reasons.push("The request opens with a direct imperative.");
  }
  if (options.hasImage) scores.visionAwareness = 1;

  const ranked = Object.entries(scores)
    .filter(([, value]) => value > 0)
    .sort((left, right) => right[1] - left[1]);
  const total = ranked.reduce((sum, [, value]) => sum + value, 0);
  const winner = ranked[0]?.[0] || null;

  // Combination rules: research that must be written and saved is a document task too.
  let kind = "conversation";
  let surface = null;
  if (winner) {
    if (winner === "desktop") { kind = "desktop"; surface = "device"; }
    else if (winner === "connected-app") { kind = "connected-app"; surface = "cloud"; }
    else if (winner === "online") { kind = "online"; surface = "browser"; }
    else if (winner === "research" || winner === "document") {
      // Research alone is answerable from the model; research plus a save/report is a task.
      const needsArtifact = scores.document >= 2 || /\b(save|download|report|document|file|spreadsheet)\b/.test(text);
      kind = needsArtifact ? "mixed" : "conversation";
      surface = needsArtifact ? "browser" : null;
    }
  }

  // A strong single-surface signal with a leading verb is actionable even when the
  // phrase table only matched once (for example "open notepad").
  if (kind === "conversation" && verb && ranked.length && ranked[0][1] >= 3 && !explanation && !wantsInstructions) {
    kind = ranked[0][0] === "research" ? "research" : ranked[0][0] === "document" ? "mixed" : ranked[0][0];
    surface = kind === "desktop" ? "device" : kind === "connected-app" ? "cloud" : "browser";
    reasons.push("A strong surface signal combined with an action verb makes this actionable.");
  }

  // "How do I open notepad?" and "give me the steps" are knowledge requests unless the
  // user also makes it personal ("...on my PC", "do it for me"). Answering an explanation
  // request is correct; silently executing it would be wrong.
  const personal = /on my (pc|computer|laptop|windows)|for me\b|\bdo it\b|\bgo ahead\b|\bplease (open|run|do|start|play|create|save|send)\b/.test(text);
  if ((explanation || wantsInstructions) && !personal) {
    kind = "conversation";
    surface = null;
    reasons.push("The user asked for an explanation or steps, so Megan answers instead of executing.");
  }

  // Search-and-save is one workflow across two surfaces. It stays actionable and is
  // reported as mixed so the interface can show both the web step and the file step.
  if (scores.desktop >= 2 && scores.online + scores.research >= 2 &&
      /\b(save|write|create|download|report|document)\b/.test(text)) {
    kind = "mixed";
    surface = "device";
    reasons.push("The request combines web research with a deliverable saved on the computer.");
  }
  const actionable = kind !== "conversation";
  const consequential = actionable && CONSEQUENTIAL.some((pattern) => pattern.test(raw));
  if (consequential) reasons.push("The request could change something irreversibly or reach another person, so it needs confirmation.");

  const confidence = total === 0 ? 0 : Math.max(0, Math.min(1, ranked[0][1] / Math.max(6, total)));

  return {
    kind,
    actionable,
    consequential,
    surface,
    confidence: Number(confidence.toFixed(2)),
    requiresVerification: kind === "desktop" || kind === "online" || kind === "mixed",
    scores,
    reasons
  };
}

/**
 * Decide the execution mode for a request under the account's configured mode.
 *
 * The three modes are deliberately explicit:
 *   work       — executes approved work; every sensitive action asks first
 *   autonomous — completes permitted work; sensitive actions still ask once
 *   full       — broader PC automation after explicit enablement; OS security is never bypassed
 *
 * A consequential request always asks, in every mode. Full-control mode lowers the
 * routine/sensitive threshold for catalogued desktop actions only; it never grants new
 * permissions and never covers financial, external-communication or destructive work.
 */
export const EXECUTION_MODES = Object.freeze({
  work: { id: "work", label: "Work", description: "Executes approved work and asks before any sensitive action." },
  autonomous: { id: "autonomous", label: "Autonomous", description: "Completes routine work independently and asks once before sensitive actions." },
  full: { id: "full", label: "Full-control", description: "Broader authorized PC automation. Requires explicit enablement and still asks before consequential actions." }
});

export const EXECUTION_MODE_IDS = Object.freeze(Object.keys(EXECUTION_MODES));

export function normalizeExecutionMode(value, fallback = "autonomous") {
  const mode = String(value || "").toLowerCase().replace(/[^a-z]/g, "");
  // Accept the historical names so existing accounts keep working.
  const aliases = {
    supervised: "work", work: "work", manual: "work", advisor: "work",
    autonomous: "autonomous", copilot: "autonomous", auto: "autonomous",
    full: "full", fullcontrol: "full", fullcontrolmode: "full", x: "full", autopilot: "full"
  };
  return aliases[mode] || (EXECUTION_MODE_IDS.includes(mode) ? mode : fallback);
}

/**
 * Resolve whether one invocation needs approval before it runs.
 *
 * @param {{ mode?: string, risk?: string, action?: string, consequential?: boolean, readOnly?: boolean }} input
 */
export function approvalPolicy({
  mode = "autonomous",
  risk = "routine",
  action = "",
  consequential = false,
  readOnly = false
} = {}) {
  const resolved = normalizeExecutionMode(mode);
  if (consequential) return { required: true, reason: "This action is consequential and always needs your confirmation." };
  if (resolved === "work") {
    return { required: true, reason: "Work mode asks for approval before every action." };
  }
  if (readOnly) return { required: false, reason: "Read-only actions run without approval." };
  if (risk === "sensitive") {
    return {
      required: true,
      reason: resolved === "full"
        ? "Full-control mode still asks before sensitive actions."
        : "Sensitive actions need one approval before they run."
    };
  }
  // Routine, catalogued device actions may run automatically. Shell-like actions never do
  // in work mode, and unknown actions are treated as sensitive by the catalogue.
  if (/\b(shell|powershell|cmd|command)\b/i.test(String(action))) {
    return {
      required: resolved !== "full",
      reason: "Shell-style execution is only automatic in full-control mode."
    };
  }
  return { required: false, reason: "Routine actions run inside the configured permissions." };
}

export { EXPLANATION_PATTERNS, CONSEQUENTIAL };
