// Megan model intelligence.
//
// Model selection is deliberately separate from execution. Choosing which model
// reasons about a task never chooses what *does* the task: an enrolled Windows device,
// a connected app session or a browser surface performs the work, while the model only
// plans, narrates and summarises. Keeping these two decisions in different modules is
// how Megan avoids mistaking a model for the device executor.
//
// This module is pure: it receives the models that are actually usable for the
// signed-in account (credential present, provider enabled, not cooling down) and picks
// the best one, or explains why nothing can be picked.

export const MODEL_PROFILES = Object.freeze(["fast", "reasoning", "coding", "vision", "image", "video"]);

/** Profiles that operate on pixel output rather than conversation. */
export const MEDIA_PROFILES = Object.freeze(["image", "video"]);

/**
 * Task classes. `profile` is the affinity, `weight` is how strongly a single hint
 * commits to that profile. Hints are matched against the user's request.
 */
const CLASSIFIERS = [
  {
    profile: "video", weight: 6, label: "video generation",
    hints: [/generate (a|an)? ?video/, /create (a|an)? ?video/, /video (of|showing|clip)/, /make (a|an)? ?(video|clip|animation)/,
      /text[- ]to[- ]video/, /animate (this|the|an?) image/]
  },
  {
    profile: "image", weight: 6, label: "image generation",
    hints: [/generate (a|an)? ?(image|picture|illustration|logo|icon)/, /create (a|an)? ?(image|picture|illustration|logo|icon|poster|banner)/,
      /draw (me|a|an)/, /design (a|an)? ?(logo|poster|banner|icon)/, /text[- ]to[- ]image/, /make (a|an)? ?(image|picture|logo|icon|poster)/]
  },
  {
    profile: "vision", weight: 5, label: "image understanding",
    hints: [/what('s| is) (in|wrong with) (this|the) (image|screenshot|photo|picture)/, /describe (this|the) (image|screenshot|photo|picture)/,
      /read (the|this) (image|screenshot|photo|picture)/, /(screenshot|image|photo|picture|diagram|chart|ui) (and|then)/,
      /\bocr\b/, /look at (this|the) (image|screenshot|photo)/]
  },
  {
    profile: "coding", weight: 4, label: "software engineering",
    // Strong signals: an unambiguously software-engineering ask.
    hints: [/\b(typescript|javascript|python|rust|golang|java|c\+\+|c#|html|css|react|node|sql)\b/,
      /\b(repository|pull request|commit|database schema|api endpoint|database query|stack trace|build error|linter)\b/,
      /\bfix (this|the|my) (code|file|bug|error|test)\b/, /\bimplement\b/,
      /write (a|the) (function|class|component|endpoint)/, /\brefactor\b/, /\bdebug\b/,
      /\b(test suite|unit test|compile error|syntax error)\b/]
  },
  {
    profile: "reasoning", weight: 3, label: "analysis and planning",
    hints: [/\b(analy[sz]e|analysis|compare|trade-?off|architecture|strategy|reason|research|evaluate|design doc)\b/,
      /\b(investigate|audit|security review|troubleshoot|estimate|forecast|assess|due diligence|root cause)\b/,
      /\b(plan|step[- ]by[- ]step|multi[- ]step|workflow|orchestrate)\b/, /\bexplain why\b/, /\bsummari[sz]e (the|this|all)\b/]
  }
];

const FAST_EXCLUDE = /(vision|reason|thinking|r1|coder|codex|o[1-4]|embed|tts|whisper|audio|image|video|dall|flux|rerank)/i;
const REASONING_MATCH = /(^|[-_/])(o1|o3|o4|r1|reason|reasoner|thinking|opus|deepseek-r1|qwq|sonnet-4\.5-thinking)([-_/]|$)|(^|[-_/])o[134](-|$)/;
const CODING_MATCH = /(coder|codex|code-|codestral|devstral|deepseek-coder|qwen.*coder|gpt-5-codex)/;
const VISION_MATCH = /(vision|vl|pixtral|llava|gpt-4o|gpt-4\.1|gemini|claude-3|claude-4|claude-sonnet-4|claude-opus-4|llama-4|qwen2?\.?5?-vl)/i;
const IMAGE_MATCH = /(dall-?e|gpt-image|image-?1|flux|stable-diffusion|sdxl|imagen|midjourney|recraft|ideogram)/i;
const VIDEO_MATCH = /(sora|veo|runway|kling|pika|hailuo|luma|minimax-video|video)/i;
const NON_CHAT_MATCH = /(embed|whisper|tts|moderation|rerank|guard|similarity|transcribe)/i;

/** Normalise a raw usage count/time for the latency + cost score. */
function numberOr(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Score a single model for a profile. Higher is better.
 * The score combines capability match, observed reliability, latency bias and cost.
 */
export function scoreModelForProfile(model, profile, options = {}) {
  const id = String(model?.id || "").toLowerCase();
  if (!id) return -Infinity;
  // Never route to a non-conversational model for plan/narration work.
  if (!MEDIA_PROFILES.includes(profile) && NON_CHAT_MATCH.test(id)) return -Infinity;

  let score = 0;
  // Pixel models are only ever selected when they actually are pixel models. Guessing
  // that a text model can render an image is the failure this rule prevents.
  if (MEDIA_PROFILES.includes(profile)) {
    const pattern = profile === "image" ? IMAGE_MATCH : VIDEO_MATCH;
    if (!pattern.test(id) && model.assignedProfile !== profile) return -Infinity;
    score += pattern.test(id) ? 80 : 0;
  }
  if (profile === "coding") score += CODING_MATCH.test(id) ? 60 : 0;
  if (profile === "reasoning") score += REASONING_MATCH.test(id) ? 60 : 0;
  if (profile === "vision") score += VISION_MATCH.test(id) ? 60 : 0;
  if (profile === "image") score += IMAGE_MATCH.test(id) ? 80 : 0;
  if (profile === "video") score += VIDEO_MATCH.test(id) ? 80 : 0;
  if (profile === "fast") {
    score += /(mini|flash|haiku|small|instant|fast|lite|nano|8b|turbo)/.test(id) ? 50 : 0;
    if (FAST_EXCLUDE.test(id)) score -= 60;
    // Unremarkable models are weak general-purpose fallbacks; a model that is
    // comfortably capable is a better choice than a deliberately tiny one.
    if (!/(mini|flash|haiku|small|instant|lite|nano|8b|1b|3b|7b)/.test(id)) score += 15;
  }

  // A model explicitly assigned to this profile by the account is authoritative.
  if (model.assignedProfile && model.assignedProfile === profile) score += 1000;

  // Observed reliability beats theoretical ability.
  score += Math.min(30, numberOr(model.successRate, 0.9) * 30);
  // Prefer the model the account last used successfully for similar work.
  if (model.lastUsedAt) score += 5;
  // Latency: interactive chat prefers faster observed response.
  const latency = numberOr(model.avgLatencyMs, 0);
  if (latency > 0) score += Math.max(-20, Math.min(20, 20 - latency / 400));
  // Cost: cheap tokens are a mild tie-breaker, never a reason to pick a weak model.
  score += Math.max(-10, Math.min(10, 10 - numberOr(model.costPerMTokens, 5)));
  // Account priority_order is a stable tie-breaker.
  score += Math.max(-5, 5 - numberOr(model.priorityOrder, 100) / 20);
  return score;
}

/**
 * Classify a request into the profile best suited to reason about it.
 * Returns { profile, scores, reasons, media } where `media` marks image/video output.
 */
export function classifyTask(taskText = "", { hasImage = false, hasVideo = false, forceProfile = "" } = {}) {
  const text = String(taskText || "").toLowerCase();
  const scores = Object.fromEntries(MODEL_PROFILES.map((profile) => [profile, 0]));
  const reasons = [];
  if (forceProfile && MODEL_PROFILES.includes(forceProfile)) {
    scores[forceProfile] += 1000;
    reasons.push("The request explicitly asked for the " + forceProfile + " profile.");
  }
  if (hasImage) scores.vision += 1000;
  if (hasVideo) scores.video += 1000;
  for (const classifier of CLASSIFIERS) {
    for (const hint of classifier.hints) {
      if (!hint.test(text)) continue;
      scores[classifier.profile] += classifier.weight;
      reasons.push("Matched " + classifier.label + ".");
      break;
    }
  }
  const ranked = MODEL_PROFILES
    .map((profile) => ({ profile, score: scores[profile] }))
    .sort((left, right) => right.score - left.score);
  const winner = ranked[0];
  const profile = winner.score > 0 ? winner.profile : "fast";
  return {
    profile,
    scores,
    reasons: reasons.slice(0, 4),
    media: MEDIA_PROFILES.includes(profile)
  };
}

/**
 * Build the pool of models that are actually usable for this account.
 *
 * A provider row contributes models only when:
 *   - the provider is enabled,
 *   - an encrypted credential exists (a model with no key is not available),
 *   - the provider is not cooling down after repeated failures.
 *
 * Models named only in an account preference but missing a credential are excluded and
 * reported, so the dashboard can stop offering them.
 */
export function buildModelPool(providers = [], options = {}) {
  const now = options.now instanceof Date ? options.now.getTime() : numberOr(options.now, Date.now());
  const pool = [];
  const excluded = [];
  for (const row of Array.isArray(providers) ? providers : []) {
    if (!row || typeof row !== "object") continue;
    const providerId = String(row.provider || "").trim();
    if (!providerId) continue;
    if (row.enabled === false || row.is_enabled === false) {
      excluded.push({ provider: providerId, reason: "provider-disabled" });
      continue;
    }
    const hasCredential = typeof row.encrypted_secret === "string" && row.encrypted_secret.startsWith("v1.");
    if (!hasCredential) {
      excluded.push({ provider: providerId, reason: "missing-credential" });
      continue;
    }
    const cooldownUntil = row.cooldown_until ? Date.parse(row.cooldown_until) : null;
    const coolingDown = Number.isFinite(cooldownUntil) && cooldownUntil > now;
    if (coolingDown) {
      excluded.push({ provider: providerId, reason: "cooling-down", until: row.cooldown_until });
      continue;
    }
    const profiles = row.model_profiles && typeof row.model_profiles === "object" ? row.model_profiles : {};
    const assigned = new Map();
    for (const profile of MODEL_PROFILES) {
      const modelId = profiles[profile];
      if (typeof modelId === "string" && modelId.trim()) assigned.set(modelId, profile);
    }
    const ids = new Set([...assigned.keys(), ...(Array.isArray(row.models) ? row.models.map((item) => item && item.id).filter(Boolean) : [])]);
    for (const id of ids) {
      const modelId = String(id);
      pool.push({
        provider: providerId,
        displayName: row.display_name || providerId,
        protocol: row.protocol || "openai",
        baseUrl: row.base_url,
        id: modelId,
        assignedProfile: assigned.get(modelId) || null,
        tools: row.tools !== false,
        successRate: row.success_rate,
        lastUsedAt: row.last_used_at,
        avgLatencyMs: row.avg_latency_ms,
        costPerMTokens: row.cost_per_mtok,
        priorityOrder: row.priority_order
      });
    }
  }
  return { pool, excluded };
}

/**
 * Choose the best model for a request.
 *
 * @param {string} taskText Natural-language request
 * @param {object} context
 * @param {object[]} context.providers Provider rows for the signed-in account
 * @param {string[]} [context.fallbackModels] Account-configured fallback order
 * @param {boolean} [context.hasImage]
 * @param {boolean} [context.hasVideo]
 * @param {string} [context.forceProfile]
 * @param {string} [context.preferredModel] "provider:model" manual override
 * @returns {{selection: object|null, profile: string, candidates: object[], excluded: object[], reasons: string[], media: boolean, limitation: string|null}}
 */
export function chooseModel(taskText, context = {}) {
  const { pool, excluded } = buildModelPool(context.providers, { now: context.now });
  if (context.requireTools !== false) {
    for (const model of pool) {
      if (model.tools === false) {
        excluded.push({ provider: model.provider, model: model.id, reason: "no-tool-calling" });
      }
    }
  }
  const classification = classifyTask(taskText, {
    hasImage: Boolean(context.hasImage),
    hasVideo: Boolean(context.hasVideo),
    forceProfile: context.forceProfile
  });
  const requireTools = context.requireTools !== false;
  const reasons = [...classification.reasons];

  // An explicit override still has to be usable. The model does not have to appear in a
  // profile assignment: the user may name any model their provider offers, and the
  // provider itself validates the ID on the request.
  const override = parseModelReference(context.preferredModel);
  if (override) {
    const credentialCheck = credentialState(context.providers, override.provider, context.now);
    let match = pool.find((model) => model.provider === override.provider && model.id === override.model);
    if (!match && credentialCheck.ok) {
      match = {
        provider: override.provider, displayName: credentialCheck.displayName,
        protocol: credentialCheck.protocol, baseUrl: credentialCheck.baseUrl,
        id: override.model, assignedProfile: null, tools: true
      };
    }
    if (match) {
      return {
        selection: { ...match, profile: match.assignedProfile || classification.profile, source: "manual" },
        profile: match.assignedProfile || classification.profile,
        candidates: [match], excluded, reasons: ["You chose this model manually."],
        media: MEDIA_PROFILES.includes(match.assignedProfile), limitation: null
      };
    }
    reasons.push("The manually selected model is no longer available with a stored credential.");
  }

  // A media request must never be silently downgraded to a text model.
  if (classification.media) {
    const scored = pool
      .map((model) => ({ model, score: scoreModelForProfile(model, classification.profile) }))
      .filter((item) => Number.isFinite(item.score))
      .sort((left, right) => right.score - left.score);
    if (scored.length) {
      const selection = { ...scored[0].model, profile: classification.profile, source: "task-profile" };
      return {
        selection, profile: classification.profile, candidates: [selection], excluded, reasons,
        media: true, limitation: null
      };
    }
    return {
      selection: null, profile: classification.profile, candidates: [], excluded, reasons, media: true,
      limitation: "This request needs an " + classification.profile + " model. Connect a provider that offers " +
        classification.profile + " generation in Model settings; Megan will not pretend a text model can produce it."
    };
  }
  const order = [classification.profile];
  if (classification.profile !== "reasoning") order.push("reasoning");
  if (classification.profile !== "fast") order.push("fast");
  for (const profile of order) {
    // A model that cannot call tools would answer a desktop request in prose instead of
    // executing it. Drop those before scoring when tool work is possible.
    const eligible = requireTools ? pool.filter((model) => model.tools !== false) : pool;
    const scored = eligible
      .map((model) => ({ model, score: scoreModelForProfile(model, profile) }))
      .filter((item) => Number.isFinite(item.score))
      .sort((left, right) => right.score - left.score);
    if (!scored.length) continue;
    if (profile !== classification.profile) {
      reasons.push("Fell back to the " + profile + " profile because no usable model matched the requested profile.");
    }
    const ranked = scored.map((item) => ({ ...item.model, profile, score: Math.round(item.score) }));
    const selection = { ...scored[0].model, profile, source: profile === classification.profile ? "task-profile" : "fallback-profile" };
    // Account fallback order is appended, never prepended: the chosen model stays first.
    const fallbacks = [];
    for (const reference of Array.isArray(context.fallbackModels) ? context.fallbackModels : []) {
      const parsed = parseModelReference(reference);
      if (!parsed) continue;
      const match = pool.find((model) => model.provider === parsed.provider && model.id === parsed.model);
      if (match && !(match.provider === selection.provider && match.id === selection.id)) {
        fallbacks.push({ ...match, profile, source: "account-fallback" });
      }
    }
    return {
      selection,
      profile,
      candidates: [selection, ...fallbacks, ...ranked.filter((model) => !(model.provider === selection.provider && model.id === selection.id))],
      excluded,
      reasons,
      media: MEDIA_PROFILES.includes(profile),
      limitation: null
    };
  }

  const limitation = classification.media
    ? "This request needs an " + classification.profile + " model. Connect a provider that offers " +
      classification.profile + " generation in Model settings; Megan will not pretend a text model can produce it."
    : "No usable model is available. Connect a provider with a saved API key in Model settings, or wait for the current cooldown to expire.";
  return {
    selection: null,
    profile: classification.profile,
    candidates: [],
    excluded,
    reasons,
    media: classification.media,
    limitation
  };
}

/**
 * Is this provider usable right now? A manual model choice is honoured when the provider
 * exists, is enabled, has a stored credential and is not cooling down.
 */
export function credentialState(providers = [], providerId = "", now = Date.now()) {
  const at = now instanceof Date ? now.getTime() : numberOr(now, Date.now());
  const row = (Array.isArray(providers) ? providers : []).find((item) => item && item.provider === providerId);
  if (!row) return { ok: false, reason: "unknown-provider" };
  if (row.enabled === false || row.is_enabled === false) return { ok: false, reason: "provider-disabled" };
  if (!(typeof row.encrypted_secret === "string" && row.encrypted_secret.startsWith("v1."))) {
    return { ok: false, reason: "missing-credential" };
  }
  const until = row.cooldown_until ? Date.parse(row.cooldown_until) : null;
  if (Number.isFinite(until) && until > at) return { ok: false, reason: "cooling-down" };
  return {
    ok: true,
    displayName: row.display_name || providerId,
    protocol: row.protocol || "openai",
    baseUrl: row.base_url
  };
}

/** Parse "provider:model" without being fooled by model IDs that contain colons. */
export function parseModelReference(value) {
  const text = String(value || "").trim();
  const separator = text.indexOf(":");
  if (separator < 1 || separator === text.length - 1) return null;
  return { provider: text.slice(0, separator), model: text.slice(separator + 1) };
}

/**
 * Describe which models are usable right now, for the settings dashboard.
 * Unusable models are reported in `excluded`, never in `available`, so the UI can
 * avoid presenting them as execution options.
 */
export function describeModelAvailability(providers = [], options = {}) {
  const { pool, excluded } = buildModelPool(providers, options);
  const byProfile = Object.fromEntries(MODEL_PROFILES.map((profile) => [profile, null]));
  for (const profile of MODEL_PROFILES) {
    const best = pool
      .map((model) => ({ model, score: scoreModelForProfile(model, profile) }))
      .filter((item) => Number.isFinite(item.score) && item.score > -Infinity)
      .sort((left, right) => right.score - left.score)[0];
    if (best) byProfile[profile] = { provider: best.model.provider, model: best.model.id, reason: best.model.assignedProfile === profile ? "assigned" : "inferred" };
  }
  return { available: pool, excluded, byProfile };
}
