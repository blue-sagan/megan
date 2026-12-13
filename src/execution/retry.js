// Megan execution retry, timeout and recovery policy.
//
// One place decides whether a failed step may be tried again, how long to wait, and
// which failures must never be retried automatically. This replaces ad-hoc retry
// behaviour scattered through the pipeline and makes the decision testable.

import { isIdempotentAction } from "../desktop/catalog.js";

/** Failure classes Megan distinguishes. */
export const FAILURE = Object.freeze({
  TIMEOUT: "timeout",
  OFFLINE: "offline",
  NOT_INSTALLED: "not-installed",
  NOT_FOUND: "not-found",
  UNAVAILABLE: "unavailable",
  PERMISSION_DENIED: "permission-denied",
  INVALID_ARGUMENTS: "invalid-arguments",
  RATE_LIMITED: "rate-limited",
  CANCELLED: "cancelled",
  DUPLICATE: "duplicate",
  INTERRUPTED: "interrupted",
  UNKNOWN: "unknown"
});

const PATTERNS = [
  [FAILURE.TIMEOUT, /\b(timed? ?out|timeout|deadline|took too long)\b/i],
  [FAILURE.OFFLINE, /\b(offline|not connected|network (is )?(unreachable|unavailable|down)|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|no internet)\b/i],
  [FAILURE.NOT_INSTALLED, /\b(not installed|not found in the windows start|cannot find the application|no such application|winget is not available)\b/i],
  [FAILURE.NOT_FOUND, /\b(does not exist|not found|no such file|no files matching)\b/i],
  [FAILURE.PERMISSION_DENIED, /\b(permission denied|access is denied|not authorized|forbidden|needs the .* permission|elevation|UAC)\b/i],
  [FAILURE.INVALID_ARGUMENTS, /\b(invalid|must be|is required|cannot contain|unsupported characters|too long|exceeds)\b/i],
  [FAILURE.RATE_LIMITED, /\b(rate limit|too many requests|429)\b/i],
  [FAILURE.CANCELLED, /\b(cancelled|canceled|aborted)\b/i],
  [FAILURE.DUPLICATE, /\b(already exists|duplicate|already running|already completed)\b/i],
  [FAILURE.INTERRUPTED, /\b(interrupted|disconnected|lease expired|agent restarted)\b/i],
  [FAILURE.UNAVAILABLE, /\b(unavailable|temporarily|try again later|503|502|500)\b/i]
];

/** Classify a failure message or structured error. */
export function classifyFailure(error) {
  const message = typeof error === "string"
    ? error
    : String(error?.message || error?.error || error?.reason || "");
  if (!message) return { kind: FAILURE.UNKNOWN, message: "", retryable: false };
  for (const [kind, pattern] of PATTERNS) {
    if (pattern.test(message)) {
      return { kind, message, retryable: RETRYABLE.has(kind) };
    }
  }
  return { kind: FAILURE.UNKNOWN, message, retryable: false };
}

/** Failure classes that are safe to retry automatically. */
export const RETRYABLE = new Set([
  FAILURE.TIMEOUT,
  FAILURE.OFFLINE,
  FAILURE.UNAVAILABLE,
  FAILURE.RATE_LIMITED,
  FAILURE.INTERRUPTED
]);

/**
 * Decide whether a failed step may be retried.
 *
 * Rules:
 *   - never retry invalid arguments, permission denials, cancellation or duplicates;
 *   - only retry mutating actions when they are catalogued as idempotent;
 *   - cap attempts and never retry a step whose partial effect could double up.
 */
export function decideRetry({
  action = "",
  error = "",
  attempts = 0,
  maxAttempts = 2,
  mutating = false,
  idempotent = null
} = {}) {
  const failure = classifyFailure(error);
  const safeToRepeat = idempotent === true || (idempotent === null && isIdempotentAction(action));
  const attempt = Math.max(0, Number(attempts) || 0);
  if (attempt >= maxAttempts) {
    return { retry: false, ...failure, reason: "Megan already tried this " + attempt + " time(s), so it stopped instead of repeating the action." };
  }
  if (failure.kind === FAILURE.CANCELLED) {
    return { retry: false, ...failure, reason: "The task was cancelled, so Megan did not retry." };
  }
  if (failure.kind === FAILURE.PERMISSION_DENIED) {
    return { retry: false, ...failure, reason: "Permission was refused, so retrying would not help." };
  }
  if (failure.kind === FAILURE.INVALID_ARGUMENTS) {
    return { retry: false, ...failure, reason: "The step arguments were invalid, so Megan needs a different plan rather than a retry." };
  }
  if (failure.kind === FAILURE.DUPLICATE) {
    return { retry: false, ...failure, reason: "The action was already completed, so Megan did not repeat it." };
  }
  if (mutating && !safeToRepeat) {
    return { retry: false, ...failure, reason: "This action changes something and cannot be safely repeated, so Megan stopped." };
  }
  if (!failure.retryable) {
    return { retry: false, ...failure, reason: "This failure is not transient, so Megan did not retry it automatically." };
  }
  const backoffMs = Math.min(8000, 500 * Math.pow(2, attempt));
  return { retry: true, ...failure, backoffMs, reason: "Megan will retry once the transient problem clears." };
}

/** Default per-tool timeout budgets in milliseconds. */
export const TOOL_TIMEOUTS = Object.freeze({
  default: 45000,
  cloud: 90000,
  longRunning: 900000,
  planning: 60000,
  research: 120000
});

/** Resolve a timeout for a tool category. */
export function timeoutFor(category = "default", override = null) {
  const value = Number(override);
  if (Number.isFinite(value) && value > 0) return Math.min(1800000, Math.max(1000, value));
  return TOOL_TIMEOUTS[category] || TOOL_TIMEOUTS.default;
}

/**
 * Wrap a promise in a timeout that reports a classified failure instead of hanging.
 * The adapter receives an AbortSignal when the underlying API supports one.
 */
export async function withTimeout(task, { timeoutMs = TOOL_TIMEOUTS.default, label = "The step", onTimeout = null } = {}) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(label + " did not finish within " + Math.round(timeoutMs / 1000) + " seconds.");
      error.code = FAILURE.TIMEOUT;
      controller.abort(error);
      try { onTimeout?.(error); } catch { /* best effort */ }
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([Promise.resolve().then(() => task(controller.signal)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Turn a failure into a safe alternative the planner can consider.
 * Megan never silently swaps a destructive step for another destructive step.
 */
export function recoverySuggestions({ action = "", failure = {}, hasFallbackApp = null } = {}) {
  const suggestions = [];
  switch (failure.kind) {
    case FAILURE.NOT_INSTALLED:
      if (hasFallbackApp) suggestions.push({ action: "fallback-application", detail: "Use " + hasFallbackApp + " instead of the missing application." });
      suggestions.push({ action: "discover", detail: "List installed applications, then ask the user which one to use." });
      break;
    case FAILURE.NOT_FOUND:
      suggestions.push({ action: "search", detail: "Search the user's folders for a close match before giving up." });
      break;
    case FAILURE.OFFLINE:
      suggestions.push({ action: "queue", detail: "Keep the task queued and run it when the device reconnects." });
      break;
    case FAILURE.PERMISSION_DENIED:
      suggestions.push({ action: "ask", detail: "Explain which permission is missing and how to grant it." });
      break;
    case FAILURE.INVALID_ARGUMENTS:
      suggestions.push({ action: "replan", detail: "Rebuild the step with valid arguments." });
      break;
    case FAILURE.TIMEOUT:
    case FAILURE.UNAVAILABLE:
      suggestions.push({ action: "retry", detail: "Try once more after a short delay." });
      break;
    case FAILURE.DUPLICATE:
      suggestions.push({ action: "skip", detail: "Treat the step as already done and continue with the rest of the plan." });
      break;
    default:
      suggestions.push({ action: "report", detail: "Report the exact error instead of claiming success." });
  }
  return suggestions;
}

export { isIdempotentAction };
