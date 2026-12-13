// Megan execution plan validation and policy gating.
//
// A plan is a list of tool steps produced by a planner (deterministic or model
// authored). Nothing in a plan is trusted: every step is validated against the real
// capability catalogue before it can be executed, and the policy gate decides which
// steps may run without asking the user.
//
// This module is pure so it can be tested without a Worker, a device or a network.

import {
  DEVICE_ACTIONS,
  validateDeviceActionArguments,
  resolveActionRisk,
  isDeviceAction,
  RISK_SENSITIVE
} from "../desktop/catalog.js";
import { approvalPolicy, normalizeExecutionMode } from "./classify.js";

export const MAX_EXECUTION_STEPS = 12;

/** Tools that are never available to a plan, for any mode. */
const FORBIDDEN_ACTION = /^(run_powershell|eval|exec_shell|shell|system_exec)$/i;

/** Tools that touch a destructive primitive even though the catalogue is allow-listed. */
const DESTRUCTIVE_ACTION = /^(delete_file|install_application|change_setting)$/;

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/**
 * Normalise one step into the canonical shape.
 * Returns { ok, step, errors } so a caller can collect every problem at once.
 */
export function normalizeStep(raw, index = 0) {
  const errors = [];
  const source = asObject(raw);
  const action = String(source.action || source.tool || "").trim().toLowerCase();
  if (!action) errors.push("Step " + (index + 1) + " has no action.");
  if (FORBIDDEN_ACTION.test(action)) {
    errors.push("Step " + (index + 1) + " asks for arbitrary shell execution, which Megan never runs remotely.");
  }
  if (action && !isDeviceAction(action)) {
    errors.push("Step " + (index + 1) + " uses an action that is not part of Megan's catalogue.");
  }
  if (action === "run_plan") {
    errors.push("Step " + (index + 1) + " cannot nest another plan.");
  }
  const args = asObject(source.arguments || source.args || source.parameters);
  let risk = RISK_SENSITIVE;
  if (action && isDeviceAction(action) && !FORBIDDEN_ACTION.test(action)) {
    const validation = validateDeviceActionArguments(action, args);
    for (const message of validation.errors) errors.push("Step " + (index + 1) + ": " + message);
    risk = resolveActionRisk(action, args);
  }
  const entry = DEVICE_ACTIONS[action];
  return {
    ok: errors.length === 0,
    errors,
    step: {
      index,
      id: String(source.id || "step-" + (index + 1)).slice(0, 80),
      action,
      label: String(source.label || entry?.label || action).slice(0, 160),
      arguments: args,
      risk,
      destructive: DESTRUCTIVE_ACTION.test(action)
    }
  };
}

/**
 * Validate a whole plan.
 *
 * @param {object[]} rawSteps
 * @param {{ device?: object|null, allowedScopes?: string[]|null, maxSteps?: number }} [options]
 */
export function validatePlan(rawSteps, options = {}) {
  const list = Array.isArray(rawSteps) ? rawSteps : [];
  const maxSteps = Math.min(MAX_EXECUTION_STEPS, Number(options.maxSteps) || MAX_EXECUTION_STEPS);
  const errors = [];
  if (!list.length) errors.push("A plan needs at least one step.");
  if (list.length > maxSteps) errors.push("A plan can contain at most " + maxSteps + " steps.");
  const steps = list.slice(0, maxSteps).map((step, index) => normalizeStep(step, index));
  for (const result of steps) errors.push(...result.errors);
  const valid = steps.filter((result) => result.ok).map((result) => result.step);

  const scopes = Array.isArray(options.allowedScopes)
    ? new Set(options.allowedScopes)
    : options.device && Array.isArray(options.device.permission_scopes) && options.device.permission_scopes.length
      ? new Set(options.device.permission_scopes)
      : null;
  if (scopes) {
    for (const step of valid) {
      const entry = DEVICE_ACTIONS[step.action];
      if (!entry) continue;
      if (!scopes.has(entry.scope)) {
        errors.push("Step " + (step.index + 1) + " (" + step.action + ") needs the " + entry.scope + " permission, which this device has not granted.");
      }
    }
  }
  return {
    ok: errors.length === 0,
    steps: valid,
    errors: [...new Set(errors)].slice(0, 24)
  };
}

/**
 * Apply the approval policy to a validated plan.
 *
 * Returns the gated steps with an explicit decision per step, plus one overall
 * decision: `auto` (run now), `approval` (ask once before starting) or `blocked`.
 *
 * @param {object[]} steps validated steps
 * @param {{ mode?: string, consequential?: boolean, perStep?: boolean }} [options]
 */
export function gatePlan(steps, options = {}) {
  const mode = normalizeExecutionMode(options.mode);
  const list = Array.isArray(steps) ? steps : [];
  const decisions = list.map((step) => {
    const policy = approvalPolicy({
      mode,
      risk: step.risk,
      action: step.action,
      consequential: Boolean(options.consequential) && step.destructive !== true && step.risk !== "routine"
        ? false
        : false,
      readOnly: step.risk !== RISK_SENSITIVE && step.mutating === false
    });
    return {
      action: step.action,
      index: step.index,
      risk: step.risk,
      requiresApproval: policy.required,
      reason: policy.reason
    };
  });
  // Destructive primitives ask even in full-control mode.
  for (const decision of decisions) {
    if (list[decision.index]?.destructive) {
      decision.requiresApproval = true;
      decision.reason = "Deleting, installing or changing a system setting always asks first.";
    }
  }
  const needsApproval = decisions.filter((decision) => decision.requiresApproval);
  // A consequential request always needs confirmation even when the steps look routine.
  const consequential = Boolean(options.consequential);
  return {
    mode,
    decisions,
    requiresApproval: needsApproval.length > 0 || consequential,
    approvalReasons: [
      ...new Set([
        ...needsApproval.map((decision) => decision.reason),
        ...(consequential
          ? ["This request could reach another person, spend money or make an irreversible change, so Megan asks first."]
          : [])
      ])
    ],
    blocked: false
  };
}

/**
 * Build the human-readable approval request shown in the interface. It never exposes
 * function names, JSON payloads or internal identifiers.
 */
export function describeApprovalRequest(steps, gate) {
  const list = Array.isArray(steps) ? steps : [];
  const needing = new Set((gate?.decisions || []).filter((decision) => decision.requiresApproval).map((decision) => decision.index));
  const lines = [];
  lines.push("Megan is ready to run " + list.length + " step" + (list.length === 1 ? "" : "s") + " on your PC.");
  for (const step of list) {
    const marker = needing.has(step.index) ? "•" : "·";
    lines.push(marker + " " + describeStep(step));
  }
  if (gate?.requiresApproval) {
    lines.push("Approve to continue. Nothing has run yet.");
  }
  return lines.join("\n");
}

/** Plain-English description of one step, with sensitive values elided. */
export function describeStep(step) {
  const args = asObject(step?.arguments);
  const label = String(step?.label || step?.action || "Action");
  switch (step?.action) {
    case "write_text_file": return "Save " + String(args.relative_path || "a document") + " (" + String(args.content || "").length + " characters)";
    case "read_text_file": return "Read " + String(args.relative_path || "a file");
    case "search_files": return "Search your files for \"" + String(args.query || "") + "\"";
    case "delete_file": return "Send " + String(args.relative_path || "a file") + " to the Recycle Bin";
    case "launch_app": return "Open " + String(args.application || "an application");
    case "open_app": return "Open " + String(args.application || "an application");
    case "close_app": return "Close " + String(args.process_name || "an application");
    case "type_text_in_window": return "Type into " + String(args.expected_title || "a verified window") + " (" + String(args.text || "").length + " characters)";
    case "keyboard_input": return "Send keystrokes to the active window";
    case "mouse_click": return "Click on screen";
    case "media_control": return "Media: " + String(args.command || "control").replace(/_/g, " ");
    case "screenshot": return "Capture the screen";
    case "clipboard_read": return "Read the clipboard";
    case "clipboard_write": return "Copy text to the clipboard";
    case "open_url": return "Open " + String(args.url || "a web page");
    case "browser_search": return "Search the web for \"" + String(args.query || "") + "\"";
    case "install_application": return "Install " + String(args.package_id || "an application");
    case "change_setting": return "Change " + String(args.setting || "a setting").replace(/_/g, " ") + " to " + String(args.value || "");
    case "organize_folder": return (args.apply === false ? "Preview organizing " : "Organize ") + String(args.relative_path || "a folder");
    default: return label;
  }
}

export { RISK_SENSITIVE, DEVICE_ACTIONS };
