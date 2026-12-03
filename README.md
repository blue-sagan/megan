# Melyqra AI — personal super-agent

Melyqra AI is a standalone personal assistant built around a browser dashboard, a local AI runtime and a restricted Windows companion.

## Current implementation

The checked-in application is a **local development prototype**:

- FastAPI serves the dashboard and local API.
- SQLite stores actions, approvals, audit events and saved memories.
- Ollama provides local chat inference. Defaults are `http://127.0.0.1:11434` and `qwen2.5:1.5b`; set `OLLAMA_BASE_URL` and `OLLAMA_MODEL` environment variables to override them.
- The Windows companion can launch only Notepad, Calculator, File Explorer or VS Code, and only after an approved `launch_app` task is claimed.
- The permission policy automatically queues only the read/draft action types it recognizes, requires approval for selected modifying actions, and blocks unknown or high-risk action types.

The FastAPI service remains a local development prototype and must stay bound to `127.0.0.1`. A separate Cloudflare Worker foundation now lives in `cloudflare/worker`; it is not deployed and has no provisioned D1 database or configured Access application yet.

## Run on Windows

Requirements: Windows 10/11, Python 3.11 or newer, PowerShell and Ollama.

1. Start Ollama and make sure the configured model is available:
   ```powershell
   ollama pull qwen2.5:1.5b
   ```
2. Open PowerShell in the project folder and run:
   ```powershell
   Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
   .\launch-local.ps1
   ```
3. Open **http://127.0.0.1:8765**.
4. In a second PowerShell window, run:
   ```powershell
   .\run-windows-agent.ps1
   ```
5. Create an allowlisted app-launch task in the dashboard, approve it, and verify the companion reports the result.

Stop either process with `Ctrl+C`. Do not change the API bind address to `0.0.0.0`, port-forward it, or expose it publicly.

## Run tests

From the project root in PowerShell:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s services\api\tests -t services\api -v
```

## Project structure

```text
apps/
  web/                 Browser dashboard
  windows-agent/       Restricted local Windows companion
services/api/
  app/                 FastAPI routes, policy and SQLite store
  tests/               Unit and API tests
docs/                  Architecture and roadmap
cloudflare/worker/      Cloud API, D1 migration and Access verification scaffold
launch-local.ps1       Start local dashboard and API
run-windows-agent.ps1  Start Windows companion
```

## Planned Cloudflare architecture

The selected cloud platform is the **Melyqra Cloudflare account**:

- **Workers** for the cloud API and server-side business logic.
- **Workers Static Assets** for dashboard delivery.
- **D1** for cloud relational data.
- **Cloudflare secrets** for server-side credentials.

The Windows companion is intended to remain a local process and initiate authenticated outbound communication. The cloud service must never expose a listening port on the user's PC or gain unrestricted command execution.

The repository now includes a Worker API scaffold, an owner-scoped D1 migration and Cloudflare Access JWT verification. The D1 database and Access application have not been created or configured, and the Worker has not been deployed. The cloud chat route and Windows companion bridge remain unfinished. No Cloudflare resources have been created or deployed. Cloud provisioning, applying migrations and production deployment require separate approval.

## Security boundaries

- No arbitrary shell execution or unrestricted desktop control.
- Consequential external actions must require approval at execution time.
- Destructive, credential-changing and financial actions remain blocked by default.
- Browser content, messages and saved memories are untrusted data, not authority to change policy.
- Never commit API tokens, passwords, OAuth refresh tokens or private keys.
- Keep Melyqra AI separate from Melyqra Pay and iHotel databases, credentials and deployments.
