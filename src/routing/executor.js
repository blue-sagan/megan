const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const AUTH_STATUSES = new Set([401, 403]);
const FAILURE_WINDOW_MS = 5 * 60 * 1000;
const COOLDOWN_MS = 3 * 60 * 1000;

function timestamp(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isRetryableProviderStatus(status) {
  return RETRYABLE_STATUSES.has(Number(status));
}

export function resolveProviderCandidates(rows, taskProfile, options = {}) {
  const now = options.now instanceof Date ? options.now.getTime() : Number(options.now ?? Date.now());
  const preferred = Array.isArray(options.preferred) ? options.preferred : [];
  const preferredRank = new Map(preferred.map((entry, index) => {
    const value = typeof entry === "string" ? entry.split(":")[0] : entry?.provider;
    return [value, index];
  }));
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row && row.enabled !== false && row.is_enabled !== false)
    .filter((row) => {
      const until = timestamp(row.cooldown_until);
      return until === null || until <= now;
    })
    .map((row) => {
      const modelProfiles = row.model_profiles && typeof row.model_profiles === "object" ? row.model_profiles : {};
      const preferredModel = preferred.find((entry) =>
        (typeof entry === "string" ? entry.startsWith(String(row.provider) + ":") : entry?.provider === row.provider)
      );
      const preferredModelId = typeof preferredModel === "string"
        ? preferredModel.slice(String(row.provider).length + 1)
        : preferredModel?.model;
      const model = preferredModelId || modelProfiles[taskProfile];
      if (!model) return null;
      return {
        provider: String(row.provider),
        model: String(model),
        profile: taskProfile,
        protocol: row.protocol || "openai",
        base_url: row.base_url,
        display_name: row.display_name || row.provider,
        priority_order: Number.isFinite(Number(row.priority_order)) ? Number(row.priority_order) : 100,
        _preferredRank: preferredRank.has(row.provider) ? preferredRank.get(row.provider) : Number.MAX_SAFE_INTEGER,
        _createdAt: timestamp(row.created_at) ?? 0,
        failure_count: row.failure_count,
        failure_window_started_at: row.failure_window_started_at
      };
    })
    .filter(Boolean)
    .sort((left, right) =>
      left._preferredRank - right._preferredRank ||
      left.priority_order - right.priority_order ||
      left._createdAt - right._createdAt
    )
    .map(({ _preferredRank, _createdAt, ...candidate }) => candidate);
}

export function nextCircuitBreakerState({ failureCount = 0, failureWindowStartedAt = null, now = Date.now() } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const windowStart = timestamp(failureWindowStartedAt);
  const inWindow = windowStart !== null && nowMs >= windowStart && nowMs - windowStart <= FAILURE_WINDOW_MS;
  const nextCount = inWindow ? Math.min(10, Math.max(0, Number(failureCount) || 0) + 1) : 1;
  const nextStart = inWindow ? new Date(windowStart).toISOString() : new Date(nowMs).toISOString();
  return {
    failure_count: nextCount,
    failure_window_started_at: nextStart,
    cooldown_until: nextCount >= 3 ? new Date(nowMs + COOLDOWN_MS).toISOString() : null
  };
}

export function providerSuccessState(now = Date.now()) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  return {
    failure_count: 0,
    failure_window_started_at: null,
    cooldown_until: null,
    last_used_at: new Date(nowMs).toISOString()
  };
}

export async function executeWithFallback({
  candidates,
  attempt,
  consumeResponse,
  updateProviderState = async () => {},
  emit = () => {},
  now = () => new Date(),
  timeoutMs = 25_000,
  parentSignal
}) {
  if (!Array.isArray(candidates) || !candidates.length) {
    throw new Error("No eligible provider candidates are available for this task profile.");
  }
  if (typeof attempt !== "function") throw new TypeError("Provider attempt adapter is required.");
  if (parentSignal?.aborted) throw new Error("Provider attempt was cancelled by the caller.");

  let lastError;
  let fallbackReason = null;
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const controller = new AbortController();
    let timedOut = false;
    const abortFromParent = () => controller.abort(parentSignal?.reason);
    const cleanup = () => {
      clearTimeout(timeout);
      parentSignal?.removeEventListener("abort", abortFromParent);
    };
    if (parentSignal?.aborted) controller.abort(parentSignal.reason);
    else parentSignal?.addEventListener("abort", abortFromParent, { once: true });
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("Provider attempt exceeded the 25-second timeout."));
    }, timeoutMs);

    let response;
    try {
      response = await attempt(candidate, controller.signal);
    } catch (error) {
      cleanup();
      lastError = error instanceof Error ? error : new Error("Provider request failed.");
      const state = nextCircuitBreakerState({
        failureCount: candidate.failure_count,
        failureWindowStartedAt: candidate.failure_window_started_at,
        now: now()
      });
      await updateProviderState(candidate.provider, state).catch(() => {});
      if (parentSignal?.aborted) throw lastError;
      fallbackReason = timedOut || controller.signal.aborted ? "timeout" : "network_error";
      if (index === candidates.length - 1) break;
      continue;
    }

    const status = Number(response?.status ?? 0);
    if (status >= 200 && status < 300) {
      const isFallback = index > 0;
      emit({
        type: "routing_meta",
        provider: candidate.provider,
        modelId: candidate.model,
        taskProfile: candidate.profile,
        isFallback,
        fallbackReason: isFallback ? fallbackReason : null
      });
      let consumed;
      try {
        // Keep the 25-second deadline active while consuming a streamed body,
        // not merely until the provider sends response headers.
        if (typeof consumeResponse === "function") {
          consumed = await consumeResponse(response, candidate, controller.signal);
        }
      } catch (error) {
        cleanup();
        try { await response.body?.cancel("Provider stream failed or timed out."); } catch {}
        lastError = error instanceof Error ? error : new Error("Provider response stream failed.");
        const state = nextCircuitBreakerState({
          failureCount: candidate.failure_count,
          failureWindowStartedAt: candidate.failure_window_started_at,
          now: now()
        });
        await updateProviderState(candidate.provider, state).catch(() => {});
        if (parentSignal?.aborted) throw lastError;
        fallbackReason = timedOut || controller.signal.aborted ? "timeout" : "stream_error";
        if (index === candidates.length - 1) break;
        continue;
      }
      cleanup();
      await updateProviderState(candidate.provider, providerSuccessState(now())).catch(() => {});
      return {
        response,
        data: consumed,
        provider: candidate.provider,
        modelId: candidate.model,
        taskProfile: candidate.profile,
        isFallback,
        fallbackReason: isFallback ? fallbackReason : null
      };
    }

    cleanup();
    lastError = new Error("Provider request failed with HTTP " + status + ".");
    if (AUTH_STATUSES.has(status)) {
      await updateProviderState(candidate.provider, { is_enabled: false, enabled: false }).catch(() => {});
      emit({ type: "provider_auth_invalid", provider: candidate.provider, status });
      fallbackReason = "provider_auth_invalid";
      if (index < candidates.length - 1) continue;
      break;
    }

    if (isRetryableProviderStatus(status)) {
      const state = nextCircuitBreakerState({
        failureCount: candidate.failure_count,
        failureWindowStartedAt: candidate.failure_window_started_at,
        now: now()
      });
      await updateProviderState(candidate.provider, state).catch(() => {});
      fallbackReason = "http_" + status;
      if (index < candidates.length - 1) continue;
    }
    break;
  }

  throw lastError || new Error("No configured provider could complete this request.");
}

export function scheduleUsageLog(ctx, logUsage, payload) {
  if (!ctx || typeof ctx.waitUntil !== "function" || typeof logUsage !== "function") return false;
  ctx.waitUntil(Promise.resolve().then(() => logUsage(payload)).catch(() => {}));
  return true;
}
