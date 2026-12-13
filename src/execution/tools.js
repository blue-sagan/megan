// Megan tool registry.
//
// One registry, one source of truth. The chat pipeline, the agent runner and the
// execution API all build their model-facing tool list from here, which removes the
// previous divergence where the desktop tools were advertised by one path and not
// another. A request that cannot reach a tool is a request Megan cannot execute, so
// the registry also reports *why* a tool is unavailable.
//
// The registry holds descriptions and JSON schemas only. It never executes anything.

import { DEVICE_ACTIONS, PERMISSION_SCOPES } from "../desktop/catalog.js";
import { MAX_EXECUTION_STEPS } from "./plan.js";

/** Kind of execution surface a tool belongs to. */
export const TOOL_KINDS = Object.freeze({
  DESKTOP: "desktop",
  ONLINE: "online",
  DOCUMENT: "document",
  STATE: "state",
  APP: "app"
});

const DEVICE_ACTION_ENUM = Object.freeze(
  Object.keys(DEVICE_ACTIONS).filter((name) => name !== "run_plan")
);

/** Tool catalogue. `availability(ctx)` decides whether the tool can be used. */
export const TOOL_REGISTRY = Object.freeze({
  run_desktop_task: {
    kind: TOOL_KINDS.DESKTOP,
    description: "Execute a task directly on the user's enrolled Windows PC. Use this for launching or controlling applications, browser work, files, screenshots, clipboard, media, Windows settings and software installation. Routine actions run immediately; sensitive actions pause for one approval. Never paste a script for the user to run manually when this tool is available.",
    parameters: {
      type: "object",
      properties: {
        instruction: { type: "string", description: "The complete desktop task in plain language, including every specific detail Megan needs (names, paths, query text).", minLength: 4, maxLength: 6000 },
        steps: {
          type: "array",
          description: "Optional explicit plan. Omit to let Megan plan automatically.",
          maxItems: MAX_EXECUTION_STEPS,
          items: {
            type: "object",
            properties: {
              action: { type: "string", enum: DEVICE_ACTION_ENUM },
              label: { type: "string", maxLength: 160 },
              arguments: { type: "object" }
            },
            required: ["action"]
          }
        },
        verify: { type: "string", description: "How Megan should confirm the outcome.", maxLength: 400 }
      },
      required: ["instruction"],
      additionalProperties: false
    },
    risk: "routine",
    mutating: true,
    availability: (ctx) => (ctx?.hasDevice
      ? { available: true }
      : { available: false, reason: "No Windows PC is enrolled. The user must enroll one in Execution Center." })
  },

  get_desktop_capabilities: {
    kind: TOOL_KINDS.DESKTOP,
    description: "List the enrolled Windows devices, whether each is online, and the desktop actions currently permitted. Use this before promising a desktop action the device may not support.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    risk: "routine",
    mutating: false,
    availability: () => ({ available: true })
  },

  check_desktop_task: {
    kind: TOOL_KINDS.STATE,
    description: "Read the live status, current step, verified outcome and result of a desktop or online task Megan started earlier. Use it to report real completion instead of assuming the task finished when it was queued.",
    parameters: {
      type: "object",
      properties: { task_id: { type: "string", minLength: 36, maxLength: 36 } },
      required: ["task_id"],
      additionalProperties: false
    },
    risk: "routine",
    mutating: false,
    availability: () => ({ available: true })
  },

  continue_desktop_task: {
    kind: TOOL_KINDS.STATE,
    description: "Resume an interrupted or failed task from the first unfinished step without repeating completed work.",
    parameters: {
      type: "object",
      properties: { task_id: { type: "string", minLength: 36, maxLength: 36 } },
      required: ["task_id"],
      additionalProperties: false
    },
    risk: "routine",
    mutating: true,
    availability: () => ({ available: true })
  },

  web_research: {
    kind: TOOL_KINDS.ONLINE,
    description: "Research a topic on the public web from Megan's secure server: run a search, read the most relevant pages, extract the facts and produce a cited summary. Use this instead of asking the user to browse. It cannot sign in to sites, submit forms or bypass any access control; use run_desktop_task for signed-in or interactive web work.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "The exact research question or topic.", minLength: 3, maxLength: 600 },
        max_sources: { type: "integer", minimum: 1, maximum: 6 },
        save_report: {
          type: "object",
          description: "Optional: save the finished report as a text/markdown document on the enrolled PC.",
          properties: { relative_path: { type: "string", maxLength: 400 } },
          required: ["relative_path"],
          additionalProperties: false
        }
      },
      required: ["query"],
      additionalProperties: false
    },
    risk: "routine",
    mutating: false,
    availability: () => ({ available: true })
  },

  read_web_page: {
    kind: TOOL_KINDS.ONLINE,
    description: "Read one public HTTPS page and return its readable text with prompt-injection screening. Use it after research when the user names a specific page.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", minLength: 10, maxLength: 2000 },
        max_characters: { type: "integer", minimum: 1000, maximum: 24000 }
      },
      required: ["url"],
      additionalProperties: false
    },
    risk: "routine",
    mutating: false,
    availability: () => ({ available: true })
  },

  create_document: {
    kind: TOOL_KINDS.DOCUMENT,
    description: "Create a real document, report or note on the enrolled Windows PC and verify it by reading it back. Use this for any deliverable the user should be able to open, download or keep.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1, maxLength: 160 },
        content: { type: "string", minLength: 1, maxLength: 60000 },
        folder: { type: "string", enum: ["Documents", "Desktop", "Downloads"] },
        file_name: { type: "string", maxLength: 120 },
        overwrite: { type: "boolean" }
      },
      required: ["title", "content"],
      additionalProperties: false
    },
    risk: "routine",
    mutating: true,
    availability: (ctx) => (ctx?.hasDevice
      ? { available: true }
      : { available: false, reason: "A document can only be saved to the enrolled Windows PC, and none is available." })
  },

  get_execution_status: {
    kind: TOOL_KINDS.STATE,
    description: "List Megan's active and recently finished tasks for this account, including each task's current step and verified outcome.",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1, maximum: 20 } },
      additionalProperties: false
    },
    risk: "routine",
    mutating: false,
    availability: () => ({ available: true })
  },

  set_execution_mode: {
    kind: TOOL_KINDS.STATE,
    description: "Change this account's execution mode between Work, Autonomous and Full-control. Only change it when the user explicitly asks.",
    parameters: {
      type: "object",
      properties: { mode: { type: "string", enum: ["work", "autonomous", "full"] } },
      required: ["mode"],
      additionalProperties: false
    },
    risk: "sensitive",
    mutating: true,
    availability: () => ({ available: true })
  }
});

/** Tools that are always described to the model, even when a surface is missing. */
export const ALWAYS_AVAILABLE = Object.freeze([
  "get_desktop_capabilities",
  "check_desktop_task",
  "continue_desktop_task",
  "web_research",
  "read_web_page",
  "get_execution_status",
  "set_execution_mode"
]);

/**
 * Build the complete model-facing tool list.
 *
 * @param {{ hasDevice?: boolean, connectedAppTools?: object[] }} context
 * @returns {{ tools: object[], unavailable: object[], names: string[] }}
 */
export function buildToolList(context = {}) {
  const tools = [];
  const unavailable = [];
  const connected = Array.isArray(context.connectedAppTools) ? context.connectedAppTools : [];
  for (const [name, entry] of Object.entries(TOOL_REGISTRY)) {
    const verdict = entry.availability(context) || { available: true };
    if (!verdict.available) {
      // Capability discovery and status tools stay visible so the model can explain
      // the limitation truthfully instead of hallucinating a capability.
      unavailable.push({ name, reason: verdict.reason || "Unavailable right now." });
      continue;
    }
    tools.push({
      type: "function",
      function: {
        name,
        description: entry.description,
        parameters: entry.parameters
      }
    });
  }
  return {
    tools: [...tools, ...connected],
    unavailable,
    names: tools.map((tool) => tool.function.name)
  };
}

/** Look up one tool definition. */
export function getTool(name) {
  return TOOL_REGISTRY[String(name || "")] || null;
}

/** Whether a name belongs to Megan's own execution tool set. */
export function isExecutionTool(name) {
  return Object.prototype.hasOwnProperty.call(TOOL_REGISTRY, String(name || ""));
}

/**
 * Validate model-authored arguments against the tool schema before dispatch.
 * Deliberately small: it enforces required fields, primitive types, enums and limits,
 * which is what prevents malformed tool calls from reaching an executor.
 */
export function validateToolArguments(name, args) {
  const entry = getTool(name);
  const errors = [];
  if (!entry) return { ok: false, errors: ["That tool is not available."] };
  const value = args === undefined ? {} : args;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, errors: ["Tool arguments must be an object."] };
  }
  const schema = entry.parameters || {};
  const properties = schema.properties || {};
  for (const required of schema.required || []) {
    const item = value[required];
    if (item === undefined || item === null || (typeof item === "string" && !item.trim())) {
      errors.push(required.replace(/_/g, " ") + " is required.");
    }
  }
  for (const [key, spec] of Object.entries(properties)) {
    const item = value[key];
    if (item === undefined || item === null) continue;
    if (spec.type === "string") {
      if (typeof item !== "string") { errors.push(key + " must be text."); continue; }
      if (spec.minLength && item.trim().length < spec.minLength) errors.push(key + " is too short.");
      if (spec.maxLength && item.length > spec.maxLength) errors.push(key + " is too long.");
    } else if (spec.type === "integer") {
      if (!Number.isInteger(item)) { errors.push(key + " must be a whole number."); continue; }
      if (spec.minimum !== undefined && item < spec.minimum) errors.push(key + " is below the minimum.");
      if (spec.maximum !== undefined && item > spec.maximum) errors.push(key + " is above the maximum.");
    } else if (spec.type === "boolean") {
      if (typeof item !== "boolean") errors.push(key + " must be true or false.");
    } else if (spec.type === "array") {
      if (!Array.isArray(item)) errors.push(key + " must be a list.");
      else if (spec.maxItems && item.length > spec.maxItems) errors.push(key + " has too many items.");
    } else if (spec.type === "object") {
      if (!item || typeof item !== "object" || Array.isArray(item)) errors.push(key + " must be an object.");
    }
    if (Array.isArray(spec.enum) && !spec.enum.includes(item)) {
      errors.push(key + " must be one of: " + spec.enum.slice(0, 12).join(", ") + ".");
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Human-readable tool name for user-facing text. Never expose underscores. */
export function friendlyToolName(name) {
  const map = {
    run_desktop_task: "Desktop task",
    get_desktop_capabilities: "Device check",
    check_desktop_task: "Task status",
    continue_desktop_task: "Continue task",
    web_research: "Web research",
    read_web_page: "Read page",
    create_document: "Document",
    get_execution_status: "Task list",
    set_execution_mode: "Execution mode"
  };
  if (map[name]) return map[name];
  return String(name || "Action").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export { DEVICE_ACTIONS, PERMISSION_SCOPES, MAX_EXECUTION_STEPS };
