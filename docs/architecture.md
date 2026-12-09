# Architecture

Cassie integrates with the OpenJarvis Python distribution as the local AI runtime rather than running model inference inside Cloudflare Workers.

OpenJarvis provides model catalogs, inference engines, agents, tools, searchable memory, traces, telemetry, scheduling, and an OpenAI-compatible API. Cassie owns the Melyqra-branded dashboard, Windows companion, onboarding, pairing, and future desktop-control policy.

## Trust boundaries
1. Cloudflare serves the dashboard and non-sensitive product metadata.
2. The browser calls the companion at loopback only.
3. The companion requires a per-device bearer token for status and chat.
4. The companion forwards chat only to the local OpenJarvis API.
5. No shell, filesystem write, arbitrary URL fetch, or desktop automation route exists in this foundation.

## Next layers
- Pairing: short-lived challenge, device identity, token rotation and revocation.
- Desktop bridge: signed Windows-native process and authenticated IPC.
- Capabilities: narrow allowlists, explicit approval, audit log, timeout and cancellation.
- Memory: user-controlled local memory with inspect, export and delete.
- Cloud sync: opt-in encrypted metadata; inference and raw files stay local by default.
