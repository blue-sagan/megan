// Megan desktop capability catalogue.
//
// Every action the enrolled Windows agent can perform is described here with an
// explicit risk tier, permission scope and argument contract. The catalogue is the
// single source of truth used by:
//   - the universal task router (what can be done, and how risky it is),
//   - the Worker API (input validation before a job is persisted),
//   - the Windows agent (allow-list guard before an action runs),
//   - the dashboard (human-readable capability discovery).
//
// Nothing in this file executes anything. It is pure data plus validation helpers
// so it can be unit tested outside Cloudflare.

export const RISK_ROUTINE = "routine";
export const RISK_SENSITIVE = "sensitive";

/** Permission scopes a device reports as part of its registration handshake. */
export const PERMISSION_SCOPES = Object.freeze([
  "system.info",
  "process.list",
  "process.control",
  "files.read",
  "files.create",
  "files.modify",
  "files.delete",
  "desktop.launch",
  "desktop.input",
  "desktop.capture",
  "desktop.clipboard",
  "desktop.windows",
  "desktop.media",
  "browser.open",
  "browser.automate",
  "software.install",
  "settings.system"
]);

const STRING = (max = 512) => ({ type: "string", max });
const BOOLEAN = { type: "boolean" };
const INTEGER = (min, max) => ({ type: "integer", min, max });
const RELATIVE_PATH = STRING(400);

function normalizeActionName(value) {
  return String(value || "").trim().toLowerCase();
}

/**
 * Resolve whether a specific invocation is routine or sensitive.
 * A single action can escalate based on its arguments (for example creating a new
 * document is routine, overwriting an existing one is sensitive).
 */
export function resolveActionRisk(action, args = {}) {
  const entry = DEVICE_ACTIONS[normalizeActionName(action)];
  if (!entry) return RISK_SENSITIVE;
  const override = typeof entry.riskWhen === "function" ? entry.riskWhen(args || {}) : null;
  return override || entry.risk;
}

export function actionRequiresApproval(action, args = {}, { mode = "supervised" } = {}) {
  if (mode === "supervised" || mode === "x") return true;
  if (resolveActionRisk(action, args) === RISK_SENSITIVE) return true;
  return resolveActionRisk(action, args) === RISK_SENSITIVE;
}

function validateField(name, spec, value, errors) {
  if (value === undefined || value === null) return;
  if (spec.type === "string") {
    if (typeof value !== "string") { errors.push(name + " must be text."); return; }
    if (value.length > spec.max) errors.push(name + " exceeds " + spec.max + " characters.");
  } else if (spec.type === "boolean") {
    if (typeof value !== "boolean") errors.push(name + " must be true or false.");
  } else if (spec.type === "integer") {
    if (!Number.isInteger(value)) { errors.push(name + " must be a whole number."); return; }
    if (spec.min !== undefined && value < spec.min) errors.push(name + " must be at least " + spec.min + ".");
    if (spec.max !== undefined && value > spec.max) errors.push(name + " must be at most " + spec.max + ".");
  }
}

/**
 * Validate device action arguments against the catalogue contract.
 * Returns { ok, errors } instead of throwing so callers can format their own error.
 */
export function validateDeviceActionArguments(action, args = {}) {
  const name = normalizeActionName(action);
  const entry = DEVICE_ACTIONS[name];
  if (!entry) return { ok: false, errors: ["This action is not part of Megan's device catalogue."] };
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { ok: false, errors: ["Device action arguments must be a JSON object."] };
  }
  const errors = [];
  const fields = entry.args || {};
  for (const [field, spec] of Object.entries(fields)) validateField(field, spec, args[field], errors);
  for (const field of entry.required || []) {
    const value = args[field];
    if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
      errors.push(field.replace(/_/g, " ") + " is required.");
    }
  }
  if (typeof entry.validate === "function") {
    const extra = entry.validate(args);
    if (Array.isArray(extra)) errors.push(...extra);
  }
  return { ok: errors.length === 0, errors };
}

/**
 * The device action catalogue.
 *
 * `timeoutMs` is the per-action budget used by the Windows agent. `longRunning`
 * actions are allowed a larger budget and stream progress between steps.
 */
export const DEVICE_ACTIONS = Object.freeze({
  // === System information (read-only, routine) =================================
  get_system_info: {
    category: "system", risk: RISK_ROUTINE, scope: "system.info", mutating: false,
    label: "Read system information",
    description: "Computer name, Windows edition, uptime and signed-in user.",
    args: {}, idempotent: true, timeoutMs: 30000
  },
  get_disk_usage: {
    category: "system", risk: RISK_ROUTINE, scope: "system.info", mutating: false,
    label: "Read disk usage",
    description: "Capacity and free space for fixed drives.",
    args: {}, idempotent: true, timeoutMs: 30000
  },
  get_processes: {
    category: "system", risk: RISK_ROUTINE, scope: "process.list", mutating: false,
    label: "List running applications",
    description: "Top processes by CPU and memory.",
    args: { limit: INTEGER(1, 250) }, idempotent: true, timeoutMs: 30000
  },
  get_device_health: {
    category: "system", risk: RISK_ROUTINE, scope: "system.info", mutating: false,
    label: "Report device health",
    description: "Battery, network, session and permission status for the agent.",
    args: {}, idempotent: true, timeoutMs: 30000
  },

  // === Files ==================================================================
  list_user_files: {
    category: "files", risk: RISK_ROUTINE, scope: "files.read", mutating: false,
    label: "List a folder",
    description: "List files inside the signed-in user's profile.",
    args: { relative_path: RELATIVE_PATH }, idempotent: true, timeoutMs: 30000
  },
  search_files: {
    category: "files", risk: RISK_ROUTINE, scope: "files.read", mutating: false,
    label: "Find files",
    description: "Search the user profile by name pattern and return matching paths.",
    required: ["query"],
    args: { query: STRING(120), relative_path: RELATIVE_PATH, limit: INTEGER(1, 200) },
    validate: (args) => (String(args.query || "").includes("..") ? ["The search pattern cannot contain parent-directory segments."] : []),
    idempotent: true, timeoutMs: 60000
  },
  read_text_file: {
    category: "files", risk: RISK_ROUTINE, scope: "files.read", mutating: false,
    label: "Read a text file",
    description: "Read an approved text file from the user profile.",
    required: ["relative_path"], args: { relative_path: RELATIVE_PATH },
    idempotent: true, timeoutMs: 30000
  },
  verify_download: {
    category: "files", risk: RISK_ROUTINE, scope: "files.read", mutating: false,
    label: "Verify a downloaded file",
    description: "Check the user's Downloads (or relative folder) for a matching non-empty file.",
    args: { relative_path: RELATIVE_PATH, filename_pattern: STRING(120), max_age_minutes: INTEGER(1, 10080) },
    validate: (args) => (String(args.filename_pattern || "").includes("..") ? ["The filename pattern cannot contain parent-directory segments."] : []),
    idempotent: true, timeoutMs: 30000
  },
  write_text_file: {
    category: "files", risk: RISK_ROUTINE, scope: "files.create", mutating: true,
    label: "Create or edit a document",
    description: "Write a UTF-8 text document. Overwriting an existing file is treated as sensitive.",
    required: ["relative_path", "content"],
    args: { relative_path: RELATIVE_PATH, content: STRING(65536), overwrite: BOOLEAN, append: BOOLEAN },
    // Creating a document is routine. Replacing an existing one is sensitive, and
    // the agent additionally refuses to replace anything without `overwrite: true`.
    riskWhen: (args) => (args.overwrite === true ? RISK_SENSITIVE : RISK_ROUTINE),
    idempotent: false, timeoutMs: 30000
  },
  create_folder: {
    category: "files", risk: RISK_ROUTINE, scope: "files.create", mutating: true,
    label: "Create a folder",
    description: "Create a folder inside the user profile.",
    required: ["relative_path"], args: { relative_path: RELATIVE_PATH },
    idempotent: true, timeoutMs: 30000
  },
  copy_user_file: {
    category: "files", risk: RISK_SENSITIVE, scope: "files.modify", mutating: true,
    label: "Copy a file",
    description: "Copy a file inside the user profile.",
    required: ["source_relative_path", "destination_relative_path"],
    args: { source_relative_path: RELATIVE_PATH, destination_relative_path: RELATIVE_PATH, overwrite: BOOLEAN },
    idempotent: true, timeoutMs: 60000
  },
  move_user_file: {
    category: "files", risk: RISK_SENSITIVE, scope: "files.modify", mutating: true,
    label: "Move a file",
    description: "Move a file inside the user profile.",
    required: ["source_relative_path", "destination_relative_path"],
    args: { source_relative_path: RELATIVE_PATH, destination_relative_path: RELATIVE_PATH, overwrite: BOOLEAN },
    idempotent: false, timeoutMs: 60000
  },
  organize_folder: {
    category: "files", risk: RISK_ROUTINE, scope: "files.modify", mutating: true,
    label: "Organize a folder",
    description: "Group loose files into category subfolders (Images, Documents, Audio, Video, Archives, Installers) without deleting anything.",
    args: { relative_path: RELATIVE_PATH, apply: BOOLEAN, categories: { type: "string", max: 200 } },
    riskWhen: (args) => (args.apply === false ? RISK_ROUTINE : RISK_SENSITIVE),
    idempotent: false, timeoutMs: 120000, longRunning: true
  },
  delete_file: {
    category: "files", risk: RISK_SENSITIVE, scope: "files.delete", mutating: true,
    label: "Delete a file",
    description: "Send one file to the Recycle Bin. Permanent deletion is not supported.",
    required: ["relative_path"], args: { relative_path: RELATIVE_PATH },
    idempotent: false, timeoutMs: 30000
  },

  // === Desktop / application control ==========================================
  discover_applications: {
    category: "apps", risk: RISK_ROUTINE, scope: "desktop.launch", mutating: false,
    label: "Discover installed applications",
    description: "List installed Start-menu applications with their exact launch names.",
    args: { query: STRING(120) }, idempotent: true, timeoutMs: 45000
  },
  launch_app: {
    category: "apps", risk: RISK_ROUTINE, scope: "desktop.launch", mutating: true,
    label: "Open an application",
    description: "Launch an installed application by its known name or executable.",
    required: ["application"], args: { application: STRING(200), arguments_text: STRING(2000) },
    validate: (args) => {
      const value = String(args.application || "");
      if (/[;&|`$]/.test(value)) return ["The application name contains unsupported characters."];
      // Playback surfaces may legitimately be a URL (YouTube Music in a browser).
      if (/^https?:\/\//i.test(value) && !/^https:\/\//i.test(value)) return ["Only HTTPS application URLs can be launched."];
      return [];
    },
    idempotent: true, timeoutMs: 45000
  },
  open_app: {
    category: "apps", risk: RISK_SENSITIVE, scope: "desktop.launch", mutating: true,
    label: "Open an installed application by name",
    description: "Launch an application resolved from the Windows Start-menu catalogue by its exact display name.",
    required: ["application"], args: { application: STRING(120) },
    validate: (args) => {
      const value = String(args.application || "").trim();
      if (!value) return ["Enter an installed Windows application name."];
      if (value.length > 120) return ["Enter an installed Windows application name (1 to 120 characters)."];
      return [];
    },
    idempotent: true, timeoutMs: 45000
  },
  close_app: {
    category: "apps", risk: RISK_SENSITIVE, scope: "process.control", mutating: true,
    label: "Close an application",
    description: "Close a running application by process name.",
    required: ["process_name"], args: { process_name: STRING(200) },
    idempotent: true, timeoutMs: 30000
  },
  list_windows: {
    category: "apps", risk: RISK_ROUTINE, scope: "desktop.windows", mutating: false,
    label: "List open windows",
    description: "Enumerate visible top-level windows and their titles.",
    args: {}, idempotent: true, timeoutMs: 30000
  },
  focus_window: {
    category: "apps", risk: RISK_SENSITIVE, scope: "desktop.windows", mutating: true,
    label: "Focus a window",
    description: "Bring a matching window to the foreground.",
    required: ["title"], args: { title: STRING(200) },
    idempotent: true, timeoutMs: 30000
  },
  list_displays: {
    category: "apps", risk: RISK_ROUTINE, scope: "desktop.windows", mutating: false,
    label: "List connected displays",
    description: "Return monitor names, primary status, resolution and work areas without changing the desktop.",
    required: [], args: {},
    idempotent: true, timeoutMs: 15000
  },
  move_window: {
    category: "apps", risk: RISK_SENSITIVE, scope: "desktop.windows", mutating: true,
    label: "Move a window between displays",
    description: "Place one uniquely matched application window on a selected monitor using a safe preset layout.",
    required: ["title", "placement"],
    args: { title: STRING(200), placement: STRING(20), display_index: INTEGER(0, 15) },
    validate: (args) => ["left", "right", "center", "maximize", "restore"].includes(String(args.placement || "").toLowerCase())
      ? [] : ["Window placement must be left, right, center, maximize, or restore."],
    idempotent: true, timeoutMs: 30000
  },
  ui_automation: {
    category: "desktop", risk: RISK_SENSITIVE, scope: "desktop.input", mutating: true,
    label: "Inspect or operate an application control",
    description: "Inspect visible Windows UI Automation controls, invoke one uniquely matched control, toggle a checkbox, or set one non-credential field in a uniquely matched window.",
    required: ["title", "operation"],
    args: {
      title: STRING(200), operation: STRING(20), element_name: STRING(200),
      automation_id: STRING(200), control_type: STRING(40), value: STRING(2000),
      process_id: INTEGER(1, 2147483647), limit: INTEGER(1, 80)
    },
    validate: (args) => {
      const errors = [];
      const operation = String(args.operation || "").toLowerCase();
      if (!["inspect", "click", "set_value", "toggle"].includes(operation)) errors.push("UI Automation operation must be inspect, click, set_value, or toggle.");
      if (operation !== "inspect" && !String(args.element_name || "").trim() && !String(args.automation_id || "").trim()) {
        errors.push("click, set_value, and toggle require an exact element_name or automation_id selector.");
      }
      if (operation === "set_value" && typeof args.value !== "string") errors.push("set_value requires a text value.");
      if (operation === "toggle" && args.value !== undefined && !["on", "off"].includes(String(args.value).toLowerCase())) {
        errors.push("toggle value must be on or off when supplied.");
      }
      if (operation === "set_value" && /(password|passcode|secret|token|api[_ -]?key|one[- ]?time|otp|pin|credential)/i.test(`${args.element_name || ""} ${args.automation_id || ""}`)) {
        errors.push("UI Automation cannot write credential or one-time-code fields; use secure sign-in or browser autofill.");
      }
      const controlTypes = ["Button", "Edit", "Text", "CheckBox", "ComboBox", "ListItem", "MenuItem", "TabItem", "RadioButton", "Hyperlink"];
      if (args.control_type && !controlTypes.some(type => type.toLowerCase() === String(args.control_type).toLowerCase())) errors.push("Unsupported UI Automation control_type.");
      return errors;
    },
    idempotent: false, timeoutMs: 60000
  },
  open_url: {
    category: "browser", risk: RISK_ROUTINE, scope: "browser.open", mutating: true,
    label: "Open a web page",
    description: "Open a public HTTPS URL in the default browser.",
    required: ["url"], args: { url: STRING(2000) },
    validate: (args) => {
      const value = String(args.url || "");
      if (!/^https:\/\//i.test(value)) return ["Only public HTTPS URLs can be opened."];
      return [];
    },
    idempotent: true, timeoutMs: 45000
  },
  browser_search: {
    category: "browser", risk: RISK_ROUTINE, scope: "browser.open", mutating: true,
    label: "Search the web in a browser",
    description: "Open a search engine query in Chrome, Edge or the default browser.",
    required: ["query"], args: { query: STRING(500), browser: STRING(40), engine: STRING(30) },
    validate: (args) => {
      if (args.engine && !["google", "duckduckgo", "bing"].includes(String(args.engine).toLowerCase())) {
        return ["Search engine must be google, duckduckgo, or bing."];
      }
      return [];
    },
    idempotent: true, timeoutMs: 45000
  },
  browser_automate: {
    category: "browser", risk: RISK_SENSITIVE, scope: "browser.automate", mutating: true,
    label: "Drive the browser",
    description: "Automate a browser page via CDP/Playwright (navigate, read DOM, fill/click selector) or verified window keystrokes.",
    args: {
      keys: STRING(2000), title: STRING(200), wait_ms: INTEGER(0, 30000),
      url: STRING(2000), action: STRING(40), selector: STRING(300), value: STRING(2000),
      cdp_port: INTEGER(1024, 65535)
    },
    validate: (args) => {
      const errors = [];
      const hasKeys = typeof args.keys === "string" && args.keys.length > 0;
      const hasStructured = Boolean(args.action || args.url);
      if (!hasKeys && !hasStructured) errors.push("keys or a structured browser action/url is required.");
      if (args.url && !/^https:\/\//i.test(String(args.url))) errors.push("Only public HTTPS URLs can be automated.");
      if (args.action && !["keys", "navigate", "read_dom", "fill_selector", "click_selector", "submit"].includes(String(args.action))) {
        errors.push("Unsupported browser_automate action.");
      }
      if ((args.action === "fill_selector" || args.action === "click_selector") && !String(args.selector || "").trim()) {
        errors.push("A CSS selector is required for selector-based browser automation.");
      }
      return errors;
    },
    idempotent: false, timeoutMs: 90000
  },
  keyboard_input: {
    category: "desktop", risk: RISK_SENSITIVE, scope: "desktop.input", mutating: true,
    label: "Type into the active window",
    description: "Send keystrokes or a text string to the foreground application.",
    required: ["text"], args: { text: STRING(4000), title: STRING(200), submit: BOOLEAN },
    idempotent: false, timeoutMs: 60000
  },
  type_text_in_window: {
    category: "desktop", risk: RISK_SENSITIVE, scope: "desktop.input", mutating: true,
    label: "Type into a verified application window",
    description: "Focus the window matching an expected title (and optional process ID), confirm it really has focus, then type.",
    required: ["expected_title", "text"],
    args: { expected_title: STRING(200), text: STRING(6000), process_id: INTEGER(1, 2147483647), shortcut_before: STRING(20), submit: BOOLEAN },
    validate: (args) => {
      const errors = [];
      const text = String(args.text || "");
      if (!text.trim()) errors.push("Typing text must contain at least one printable character.");
      if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) errors.push("Typing text must contain only printable characters.");
      if (!String(args.expected_title || "").trim()) errors.push("The expected visible window title is required.");
      if (args.shortcut_before !== undefined && args.shortcut_before !== null && args.shortcut_before !== "") {
        const allowedShortcuts = new Set(["^k", "^l", "^f", "^a", "^n", "^s", "^t"]);
        if (!allowedShortcuts.has(String(args.shortcut_before))) {
          errors.push("Unsupported shortcut_before key sequence.");
        }
      }
      // A process ID must be a real number the agent can match against list_windows.
      if (args.process_id !== undefined && args.process_id !== null) {
        const id = args.process_id;
        if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
          errors.push("Typing requires a valid numeric process ID when one is supplied.");
        }
      }
      return errors;
    },
    idempotent: false, timeoutMs: 60000
  },
  mouse_click: {
    category: "desktop", risk: RISK_SENSITIVE, scope: "desktop.input", mutating: true,
    label: "Click",
    description: "Move the pointer and click at screen coordinates, or click a named window.",
    args: { x: INTEGER(0, 20000), y: INTEGER(0, 20000), button: STRING(10), title: STRING(200) },
    idempotent: false, timeoutMs: 30000
  },
  media_control: {
    category: "desktop", risk: RISK_ROUTINE, scope: "desktop.media", mutating: true,
    label: "Control media playback",
    description: "Play, pause, skip, or change volume for the current media session.",
    required: ["command"],
    args: { command: STRING(24), level: INTEGER(0, 100) },
    validate: (args) => {
      const allowed = ["play_pause", "play", "pause", "next", "previous", "stop", "volume_up", "volume_down", "mute", "set_volume"];
      return allowed.includes(String(args.command || "")) ? [] : ["Unsupported media command."];
    },
    idempotent: false, timeoutMs: 30000
  },
  screenshot: {
    category: "desktop", risk: RISK_SENSITIVE, scope: "desktop.capture", mutating: false,
    label: "Take a screenshot",
    description: "Capture the primary display and return a compressed image preview after explicit approval.",
    args: { maximize_width: INTEGER(320, 1920) },
    idempotent: true, timeoutMs: 45000
  },
  clipboard_read: {
    category: "desktop", risk: RISK_SENSITIVE, scope: "desktop.clipboard", mutating: false,
    label: "Read the clipboard",
    description: "Read short text from the Windows clipboard.",
    args: { max_characters: INTEGER(1, 4000) }, idempotent: true, timeoutMs: 30000
  },
  clipboard_write: {
    category: "desktop", risk: RISK_ROUTINE, scope: "desktop.clipboard", mutating: true,
    label: "Copy text to the clipboard",
    description: "Place text on the Windows clipboard.",
    required: ["text"], args: { text: STRING(8000) }, idempotent: true, timeoutMs: 30000
  },

  install_application: {
    category: "software", risk: RISK_SENSITIVE, scope: "software.install", mutating: true,
    label: "Install an application",
    description: "Install an application from a trusted package manager (winget).",
    required: ["package_id"], args: { package_id: STRING(200), source: STRING(40), silent: BOOLEAN },
    validate: (args) => (/[;&|`$]/.test(String(args.package_id || "")) ? ["The package identifier contains unsupported characters."] : []),
    idempotent: false, timeoutMs: 900000, longRunning: true
  },
  change_setting: {
    category: "settings", risk: RISK_SENSITIVE, scope: "settings.system", mutating: true,
    label: "Change a Windows setting",
    description: "Apply one explicitly permitted user-level Windows setting.",
    required: ["setting", "value"],
    args: { setting: STRING(60), value: STRING(200) },
    validate: (args) => (PERMITTED_SETTINGS.includes(String(args.setting || "")) ? [] : ["That Windows setting is not in Megan's permitted list."]),
    idempotent: true, timeoutMs: 45000
  },

  // === Orchestration =========================================================
  run_plan: {
    category: "orchestration", risk: RISK_ROUTINE, scope: "desktop.launch", mutating: true,
    label: "Run a coordinated desktop plan",
    description: "Execute an ordered list of catalogue actions on the device and report each step.",
    required: ["steps"],
    args: {},
    validate: (args) => {
      const steps = Array.isArray(args.steps) ? args.steps : [];
      const errors = [];
      if (!steps.length) errors.push("A plan needs at least one step.");
      if (steps.length > 12) errors.push("A plan can contain at most 12 steps.");
      steps.forEach((step, index) => {
        const name = String(step?.action || "");
        if (name === "run_plan") { errors.push("Plans cannot nest another plan."); return; }
        if (!DEVICE_ACTIONS[name]) { errors.push("Step " + (index + 1) + " uses an unknown action."); return; }
        const result = validateDeviceActionArguments(name, step.arguments || {});
        for (const message of result.errors) errors.push("Step " + (index + 1) + ": " + message);
      });
      return errors;
    },
    idempotent: false, timeoutMs: 900000, longRunning: true
  }
});

/** User-level Windows settings Megan may change, and nothing else. */
export const PERMITTED_SETTINGS = Object.freeze([
  "volume",
  "mute",
  "brightness",
  "dark_mode",
  "night_light",
  "wallpaper_mode",
  "default_browser_hint",
  "taskbar_autohide"
]);

export const DEVICE_ACTION_NAMES = Object.freeze(Object.keys(DEVICE_ACTIONS));

export function isDeviceAction(action) {
  return Boolean(DEVICE_ACTIONS[normalizeActionName(action)]);
}

export function describeDeviceCapabilities() {
  return DEVICE_ACTION_NAMES.map((name) => {
    const entry = DEVICE_ACTIONS[name];
    return {
      action: name,
      label: entry.label,
      category: entry.category,
      risk: entry.risk,
      scope: entry.scope,
      description: entry.description,
      long_running: Boolean(entry.longRunning)
    };
  });
}

/** Actions that can safely be retried by the agent after a transient failure. */
export function isIdempotentAction(action) {
  return DEVICE_ACTIONS[normalizeActionName(action)]?.idempotent === true;
}

export function isLongRunningAction(action) {
  return DEVICE_ACTIONS[normalizeActionName(action)]?.longRunning === true;
}

export function actionTimeoutMs(action) {
  return DEVICE_ACTIONS[normalizeActionName(action)]?.timeoutMs || 120000;
}
