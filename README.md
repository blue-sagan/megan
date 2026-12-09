# Melyqra Jarvis (Cassie)

A Windows-first personal AI assistant built around the OpenJarvis local-first AI runtime, with a Cloudflare-hosted dashboard and a loopback-only Windows companion.

> **Status:** Early foundation. The dashboard and companion chat bridge are the first vertical slice. Desktop automation, pairing, and production deployment remain roadmap work.

## Product direction
- **Local-first intelligence:** OpenJarvis supplies model engines, agents, memory, tools, traces, and learning primitives. Inference stays on the user's device by default.
- **Cloudflare dashboard:** static UI and non-sensitive health/identity endpoints; no model secrets in browser code.
- **Windows companion:** binds to 127.0.0.1, protects chat with a bearer token, and bridges the dashboard to OpenJarvis.
- **Voice-first:** browser speech recognition/synthesis are progressive enhancements; text chat remains available.
- **Safety:** no arbitrary shell, filesystem write, browser-control, or desktop-control endpoint is exposed in this foundation.

## Architecture
```text
Browser -> Cloudflare Worker + static dashboard
       -> http://127.0.0.1:8766 (Cassie companion + bearer token)
       -> http://127.0.0.1:8000 (local OpenJarvis API)
       -> Ollama / another supported local or configured model engine
```

## Setup (Windows)
1. Install Python 3.12 and uv.
2. Install OpenJarvis and start its API:
   ```powershell
   uv tool install "openjarvis[server]"
   jarvis serve
   ```
3. Start Cassie companion:
   ```powershell
   cd companion
   uv sync
   $env:CASSIE_API_TOKEN = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()
   uv run uvicorn cassie_companion.app:app --host 127.0.0.1 --port 8766
   ```
4. Run dashboard locally with Wrangler:
   ```powershell
   npx wrangler dev
   ```
5. Paste the token into the dashboard. It is held in browser memory only.

OpenJarvis upstream: https://github.com/open-jarvis/OpenJarvis (Apache-2.0). Cassie integrates with its separately installed package and does not copy its source code.

## Environment
- `CASSIE_API_TOKEN` — required companion bearer token.
- `OPENJARVIS_BASE_URL` — defaults to `http://127.0.0.1:8000`.
- `CASSIE_ALLOWED_ORIGINS` — comma-separated exact browser origins.

Never commit real tokens or model API keys. Do not expose port 8766 to a LAN or the public internet.

## Roadmap
1. Foundation: dashboard, secure local companion, OpenJarvis chat bridge.
2. Windows desktop shell, pairing, token rotation and signed installer.
3. Voice input/output and wake-word support.
4. Approved desktop capabilities with allowlists, audit history, cancellation and kill switch.
5. Memory, scheduled tasks, research and integrations.
6. Optional encrypted sync and production Cloudflare deployment.
