const LEGACY_TO_AGENT_POLICY = Object.freeze({
  ask: "ask_all",
  read_only_auto: "ask_write",
  full_auto: "auto"
});

export function mapComposioPolicyToAgentPolicy(policy) {
  return LEGACY_TO_AGENT_POLICY[String(policy || "ask").toLowerCase()] || "ask_all";
}
