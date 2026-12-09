# Megan Architecture

Megan pins the upstream OpenJarvis repository as a Git submodule at `upstream/OpenJarvis` and uses its Tauri desktop frontend. The Windows companion separately connects to the installed OpenJarvis local AI runtime rather than running model inference inside Cloudflare Workers.

OpenJarvis provides model catalogs, inference engines, agents, tools, searchable memory, traces, telemetry, scheduling, and an OpenAI-compatible API. Megan owns the Melyqra-branded dashboard, Windows companion, onboarding, pairing, and desktop-control policy.

## Trust boundaries
1. Cloudflare serves the dashboard and non-sensitive product metadata.
2. The browser calls the companion at loopback only.
3. The companion requires a per-device bearer token for status and chat.
4. The companion forwards chat only to the local OpenJarvis API.
5. The companion's desktop tools are allowlisted and approval-gated. It exposes no shell or arbitrary code execution. The upstream native app has its own configurable tool and approval policy.
6. No service binding, database, bucket, token, or API is reused from the deleted legacy backend.

## Next layers
- Pairing: short-lived challenge, device identity, token rotation and revocation.
- Desktop bridge: signed Windows-native process and authenticated IPC.
- Capabilities: expand the current allowlist; add persistent audit history, timeout, cancellation and a kill switch.
- Memory: user-controlled local memory with inspect, export and delete.
- Cloud sync: opt-in encrypted metadata; inference and raw files stay local by default.
