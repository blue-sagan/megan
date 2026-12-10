const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const AUTH_STATUSES = new Set([401, 403]);
const FAILURE_WINDOW_MS = 5 * 60 * 1000;
const COOLDOWN_MS = 3 * 60 * 1000;

export function eligibleProviderCandidates(rows, profile, now = Date.now()) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => {
      if (!row || row.enabled === false || row.is_enabled === false) return false;
      if (row.cooldown_until && Date.parse(row.cooldown_until) > now) return false;
      const modelProfiles = row.model_profiles && typeof row.model_profiles === "object" ? row.model_profiles : {};
      return typeof modelProfiles[profile] === "string" && modelProfiles[profile].trim().length > 0;
    })
    .sort((left, right) => {
      const orderDelta = (Number(left.priority_order) || 100) - (Number(right.priority_order) || 100);
      if (orderDelta) return orderDelta;
      const leftUsed = Date.parse(left.last_used_at || "") || 0;
      const rightUsed = Date.parse(right.last_used_at || "") || 0;
      return leftUsed - rightUsed;
    });
}

export function isRetryableProviderStatus(status) {
  return RETRYABLE_STATUSES.has(Number(status));
}

export function nextProviderFailureState(previous = {}, now = Date.now()) {
  const previousFailure = Date.parse(previous.last_failure_at || "");
  const withinWindow = Number.isFinite(previousFailure) && now - previousFailure >= 0 && now - previousFailure <= FAILURE_WINDOW_MS;
  const failureCount = withinWindow ? Math.min(10, (Number(previous.failure_count) || 0) + 1) : 1;
  return {
    failure_count: failureCount,
    last_failure_at: new Date(now).toISOString(),
    failure_window_started_at: withinWindow && previous.failure_window_started_at
      ? previous.failure_window_started_at
      : new Date(now).toISOString(),
    cooldown_until: failureCount >= 3 ? new Date(now + COOLDOWN_MS).toISOString() : null
  };
}

export async function executeWithProviderFallback(options = {}) {
  const {
    candidates = [],
    executeAttempt,
    recordFailure = async () => {},
    disableProvider = async () => {},
    emitEvent = () => {},
    timeoutMs = 25000,
    signal
  } = options;
  if (typeof executeAttempt !== "function") throw new TypeError("executeAttempt is required.");

  let lastError = null;
  let lastFallbackReason = null;
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (!candidate) continue;
    const controller = new AbortController();
    let timedOut = false;
    const abortFromParent = () => controller.abort(signal?.reason);
    if (signal?.aborted) controller.abort(signal.reason);
    else signal?.addEventListener?.("abort", abortFromParent, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("Provider attempt timed out."));
    }, timeoutMs);

    try {
      const response = await executeAttempt(candidate, { signal: controller.signal, attempt: index + 1 });
      if (response && response.ok) {
        const attemptFallbackReason = lastFallbackReason || null;
        const payload = typeof options.consumeResponse === "function"
          ? await options.consumeResponse(candidate, response, {
              attempt: index + 1,
              signal: controller.signal,
              isFallback: index > 0,
              fallbackReason: attemptFallbackReason
            })
          : undefined;
        return {
          candidate,
          response,
          payload,
          isFallback: index > 0,
          fallbackReason: attemptFallbackReason
        };
      }
      const status = Number(response?.status) || 0;
      if (AUTH_STATUSES.has(status)) {
        const reason = status === 401 ? "provider_returned_401" : "provider_returned_403";
        await disableProvider(candidate, { status, reason });
        emitEvent({ type: "provider_auth_invalid", provider: candidate.provider, status, reason });
        lastError = new Error("Provider authentication was rejected (HTTP " + status + ").");
        lastFallbackReason = reason;
        continue;
      }
      const retryable = isRetryableProviderStatus(status);
      lastError = new Error("Provider request failed (HTTP " + status + ").");
      if (retryable) {
        await recordFailure(candidate, { status, reason: "retryable_http_" + status });
        lastFallbackReason = "provider_http_" + status;
        continue;
      }
      throw lastError;
    } catch (error) {
      if (AUTH_STATUSES.has(Number(error?.status))) {
        const status = Number(error.status);
        const reason = status === 401 ? "provider_returned_401" : "provider_returned_403";
        await disableProvider(candidate, { status, reason });
        emitEvent({ type: "provider_auth_invalid", provider: candidate.provider, status, reason });
        lastError = error;
        lastFallbackReason = reason;
        continue;
      }
      if (error?.name === "AbortError" || timedOut || signal?.aborted) {
        const reason = timedOut ? "provider_timeout" : "request_aborted";
        lastError = new Error(timedOut ? "Provider attempt exceeded the 25-second timeout." : "Provider request was cancelled.");
        if (!signal?.aborted) {
          await recordFailure(candidate, { reason });
          lastFallbackReason = reason;
          continue;
        }
        throw lastError;
      }
      if (error && /Provider request failed \(HTTP \d+\)/.test(String(error.message || ""))) throw error;
      lastError = error instanceof Error ? error : new Error("Provider network request failed.");
      await recordFailure(candidate, { reason: "network_error" });
      lastFallbackReason = "provider_network_error";
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", abortFromParent);
    }
  }
  throw lastError || new Error("No available provider could complete this request.");
}
