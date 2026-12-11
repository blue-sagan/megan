import test from "node:test";
import assert from "node:assert/strict";
import {
  MODEL_PROFILES,
  chooseModel,
  classifyTask,
  describeModelAvailability,
  buildModelPool,
  credentialState,
  parseModelReference,
  scoreModelForProfile
} from "../src/models/selector.js";
import { DEVICE_ACTIONS } from "../src/desktop/catalog.js";

const credential = "v1.aaaaaaaa.bbbbbbbb";
const future = () => new Date(Date.now() + 5 * 60 * 1000).toISOString();

const provider = (overrides = {}) => ({
  provider: "openai",
  display_name: "OpenAI",
  base_url: "https://api.openai.com/v1",
  protocol: "openai",
  encrypted_secret: credential,
  enabled: true,
  priority_order: 1,
  model_profiles: {
    fast: "gpt-4o-mini",
    reasoning: "o3",
    coding: "gpt-5-codex",
    vision: "gpt-4o"
  },
  models: [
    { id: "gpt-4o-mini" },
    { id: "o3" },
    { id: "gpt-5-codex" },
    { id: "gpt-4o" },
    { id: "text-embedding-3-large" }
  ],
  ...overrides
});

// === Task classification =====================================================

test("every supported profile is a first-class selection target", () => {
  assert.deepEqual([...MODEL_PROFILES], ["fast", "reasoning", "coding", "vision", "image", "video"]);
});

test("coding requests classify as coding", () => {
  for (const text of [
    "fix the linter error in this file",
    "refactor this TypeScript module and add unit tests",
    "why does my python script raise a KeyError"
  ]) {
    assert.equal(classifyTask(text).profile, "coding", text);
  }
});

test("analysis requests classify as reasoning", () => {
  for (const text of [
    "compare these two architectures and explain the tradeoffs",
    "analyse the risks of this migration",
    "research the market and summarise the findings"
  ]) {
    assert.equal(classifyTask(text).profile, "reasoning", text);
  }
});

test("an attached image forces the vision profile", () => {
  assert.equal(classifyTask("what is this", { hasImage: true }).profile, "vision");
});

test("image and video generation are distinct media profiles", () => {
  const image = classifyTask("generate a logo for Megan");
  assert.equal(image.profile, "image");
  assert.equal(image.media, true);
  const video = classifyTask("create a video of the launch animation");
  assert.equal(video.profile, "video");
  assert.equal(video.media, true);
});

test("an ordinary desktop instruction stays on the fast profile", () => {
  const result = classifyTask("play music on Spotify");
  assert.equal(result.profile, "fast");
  assert.equal(result.media, false);
});

test("a forced profile wins over inference", () => {
  assert.equal(classifyTask("play music", { forceProfile: "reasoning" }).profile, "reasoning");
});

// === Availability filtering ==================================================

test("providers without a stored credential are excluded, not offered", () => {
  const { pool, excluded } = buildModelPool([provider(), provider({ provider: "kimi", encrypted_secret: null })]);
  assert.equal(pool.every((model) => model.provider === "openai"), true);
  assert.deepEqual(excluded, [{ provider: "kimi", reason: "missing-credential" }]);
});

test("a disabled provider is excluded", () => {
  const { excluded } = buildModelPool([provider({ enabled: false })]);
  assert.deepEqual(excluded, [{ provider: "openai", reason: "provider-disabled" }]);
});

test("a cooling-down provider is excluded until the cooldown expires", () => {
  const cooling = buildModelPool([provider({ cooldown_until: future() })]);
  assert.equal(cooling.pool.length, 0);
  assert.equal(cooling.excluded[0].reason, "cooling-down");
  const expired = buildModelPool([provider({ cooldown_until: new Date(Date.now() - 1000).toISOString() })]);
  assert.ok(expired.pool.length > 0);
});

test("a malformed credential is not treated as a usable key", () => {
  const { excluded } = buildModelPool([provider({ encrypted_secret: "sk-plaintext" })]);
  assert.equal(excluded[0].reason, "missing-credential");
});

test("an unusable manual selection is rejected with an explanation", () => {
  const result = chooseModel("hello", {
    providers: [provider({ encrypted_secret: null })],
    preferredModel: "openai:gpt-4o-mini"
  });
  assert.equal(result.selection, null);
  assert.match(result.limitation, /Connect a provider with a saved API key/);
  assert.match(result.reasons.join(" "), /manually selected model is no longer available/);
});

test("a manual selection that exists with a stored credential is honoured", () => {
  const result = chooseModel("hello", { providers: [provider()], preferredModel: "openai:o3" });
  assert.equal(result.selection.provider, "openai");
  assert.equal(result.selection.id, "o3");
  assert.equal(result.selection.source, "manual");
});

test("a manual selection outside the profile assignments is still usable", () => {
  const result = chooseModel("hello", {
    providers: [provider({ model_profiles: {} })],
    preferredModel: "openai:gpt-4o-mini"
  });
  assert.equal(result.selection.id, "gpt-4o-mini");
});

test("credentialState reports exactly why a provider is unusable", () => {
  assert.equal(credentialState([provider()], "nope").reason, "unknown-provider");
  assert.equal(credentialState([provider({ enabled: false })], "openai").reason, "provider-disabled");
  assert.equal(credentialState([provider({ encrypted_secret: null })], "openai").reason, "missing-credential");
  assert.equal(credentialState([provider({ cooldown_until: future() })], "openai").reason, "cooling-down");
  assert.equal(credentialState([provider()], "openai").ok, true);
});

// === Selection quality =======================================================

test("the account's per-profile assignment is preferred over a guessed model", () => {
  const result = chooseModel("debug this function and fix the failing test", {
    providers: [provider({
      model_profiles: { coding: "gpt-4o" },
      models: [{ id: "gpt-4o" }, { id: "some-coder-model" }]
    })]
  });
  assert.equal(result.profile, "coding");
  assert.equal(result.selection.id, "gpt-4o");
});

test("specialised models win for their own profile when nothing is assigned", () => {
  const result = chooseModel("debug this function and fix the failing test", {
    providers: [provider({ model_profiles: {}, models: [{ id: "coder-x" }, { id: "generic-model" }] })]
  });
  assert.equal(result.selection.id, "coder-x");
});

test("embedding models are never selected for conversation or planning", () => {
  const result = chooseModel("hello there", {
    providers: [provider({ model_profiles: {}, models: [{ id: "text-embedding-3-large" }, { id: "gpt-4o-mini" }] })]
  });
  assert.notEqual(result.selection.id, "text-embedding-3-large");
  assert.ok(scoreModelForProfile({ id: "text-embedding-3-large" }, "fast") === -Infinity);
});

test("models without tool calling are deprioritised when execution is possible", () => {
  const result = chooseModel("open notepad", {
    providers: [
      provider({ provider: "cheap", model_profiles: { fast: "tiny" }, models: [{ id: "tiny" }], tools: false }),
      provider({ provider: "capable", model_profiles: { fast: "gpt-4o-mini" } })
    ],
    requireTools: true
  });
  assert.equal(result.selection.provider, "capable");
  assert.ok(result.excluded.some((item) => item.reason === "no-tool-calling"));
});

test("plain conversation can still use a model without tool calling", () => {
  const result = chooseModel("hello", {
    providers: [provider({ provider: "cheap", model_profiles: { fast: "tiny" }, models: [{ id: "tiny" }], tools: false })],
    requireTools: false
  });
  assert.equal(result.selection.provider, "cheap");
});

test("the cached tool-capability flag does not remove a working model", () => {
  const result = chooseModel("hello", {
    providers: [provider({ tools: false })],
    requireTools: false
  });
  assert.ok(result.selection);
});

test("media requests never fall back to a text model", () => {
  const result = chooseModel("generate a picture of a lighthouse", { providers: [provider()] });
  assert.equal(result.selection, null);
  assert.equal(result.media, true);
  assert.match(result.limitation, /image model/i);
  assert.match(result.limitation, /will not pretend/i);
});

test("a video request without a video provider explains the real limitation", () => {
  const result = chooseModel("create a video of a sunrise", { providers: [provider()] });
  assert.equal(result.selection, null);
  assert.match(result.limitation, /video/i);
});

test("a media request succeeds when a capable provider exists", () => {
  const result = chooseModel("generate a logo", {
    providers: [provider({ provider: "media", model_profiles: {}, models: [{ id: "gpt-image-1" }] })]
  });
  assert.equal(result.selection.provider, "media");
  assert.equal(result.selection.id, "gpt-image-1");
});

test("fallback candidates keep the chosen model first and honour account order", () => {
  const result = chooseModel("hello", {
    providers: [
      provider({ provider: "first" }),
      provider({ provider: "second", display_name: "Second", priority_order: 2 })
    ],
    fallbackModels: ["second:o3"]
  });
  assert.equal(result.candidates[0].provider, "first");
  assert.equal(result.candidates[0].source, "task-profile");
  assert.ok(result.candidates.some((item) => item.provider === "second" && item.source === "account-fallback"));
});

test("a profile with no distinguishable model still yields a usable selection", () => {
  const result = chooseModel("debug this code and fix the test", {
    providers: [provider({ model_profiles: {}, models: [{ id: "generic-small" }] })]
  });
  // With only one generic model you get a working route, not an error.
  assert.equal(result.selection.id, "generic-small");
  assert.equal(result.selection.source, "task-profile");
});

test("an empty account produces a limitation, never a silent selection", () => {
  const result = chooseModel("hello", { providers: [] });
  assert.equal(result.selection, null);
  assert.equal(result.candidates.length, 0);
  assert.match(result.limitation, /No usable model/);
});

// === Dashboard availability ==================================================

test("describeModelAvailability separates available and excluded models", () => {
  const described = describeModelAvailability([
    provider(),
    provider({ provider: "off", enabled: false }),
    provider({ provider: "nokey", encrypted_secret: undefined })
  ]);
  assert.deepEqual(described.available.map((item) => item.provider).filter((value, index, all) => all.indexOf(value) === index), ["openai"]);
  assert.deepEqual(described.excluded.map((item) => item.reason).sort(), ["missing-credential", "provider-disabled"]);
});

test("describeModelAvailability recommends a model per profile", () => {
  const described = describeModelAvailability([provider()]);
  assert.equal(described.byProfile.coding.model, "gpt-5-codex");
  assert.equal(described.byProfile.reasoning.model, "o3");
  assert.equal(described.byProfile.vision.model, "gpt-4o");
  assert.equal(described.byProfile.fast.model, "gpt-4o-mini");
  assert.equal(described.byProfile.image, null);
});

test("availability output never contains a secret", () => {
  const described = describeModelAvailability([provider()]);
  assert.equal(JSON.stringify(described).includes(credential), false);
});

// === Separation of model selection from execution ===========================

test("model selection never names a device action or executor", () => {
  const result = chooseModel("play music on Spotify", { providers: [provider()] });
  const serialised = JSON.stringify(result).toLowerCase();
  assert.equal(serialised.includes("launch_app"), false);
  assert.equal(serialised.includes("media_control"), false);
  assert.equal(serialised.includes("device_id"), false);
});

test("no model profile can masquerade as a device capability", () => {
  const actions = Object.keys(DEVICE_ACTIONS);
  for (const profile of MODEL_PROFILES) {
    assert.equal(actions.includes(profile), false, profile + " must not be a device action");
  }
  // Image/video output is not an executor either.
  assert.equal(actions.includes("image"), false);
  assert.equal(actions.includes("video"), false);
});

test("parseModelReference keeps colons that belong to the model id", () => {
  assert.deepEqual(parseModelReference("custom:org/model:v2"), { provider: "custom", model: "org/model:v2" });
  assert.equal(parseModelReference("no-separator"), null);
  assert.equal(parseModelReference(":missing-provider"), null);
  assert.equal(parseModelReference("missing-model:"), null);
});
