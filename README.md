# Melyqra AI — personal super-agent starter

Melyqra AI is a standalone project for a web control panel plus a Windows desktop companion. This starter establishes the local approval workflow and audit trail before any real accounts or computer-control tools are connected.

> **Milestone 1 only.** This is not yet a full AI chatbot, remote web service, social-media connector or unrestricted computer operator. The current Windows companion can only launch Notepad, Calculator, File Explorer or VS Code (if installed), and only after an action is approved in the dashboard.

## What is included

- Responsive browser dashboard for tasks, approvals and recent activity.
- Local FastAPI service and SQLite data store.
- Default-deny permission policy.
- Read-only/draft tasks are queued automatically; customer-facing or modifying actions require approval.
- Blocked: arbitrary shell commands, file/account deletion, password/security changes, software installation and money transfers.
- Windows companion that claims only approved `launch_app` tasks and uses a fixed application allowlist.
- Supabase migration draft for the later cloud phase. It is **not applied** and is designed for a separate Melyqra AI Supabase project.
- Unit and API tests.

## Run on Windows

Requirements: Windows 10/11, Python 3.11 or newer, PowerShell. Internet is needed once to install the Python packages.

1. Extract the ZIP to a folder such as `C:\MelyqraAI`.
2. Open PowerShell in that folder.
3. Run:

   ```powershell
   Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
   .\launch-local.ps1
   ```

4. Open **http://127.0.0.1:8765** in your browser.
5. Create a task. For a first end-to-end Windows test, choose **Open an app on this PC**, select Notepad, create the task and approve it.
6. Open a second PowerShell window in the same folder and run:

   ```powershell
   .\run-windows-agent.ps1
   ```

   The companion should launch Notepad and mark the task completed in the dashboard. Stop either process with `Ctrl+C`.

The dashboard can be opened in any browser on the same PC. The local service intentionally binds to `127.0.0.1`; do not change this to `0.0.0.0`, port-forward it, or expose it publicly. This preview does not yet include user authentication, so it must remain local.

## Run tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s services\api\tests -t services\api -v
```

From a shell with Python installed, the equivalent is:

```bash
python -m unittest discover -s services/api/tests -t services/api -v
```

## Project structure

```text
apps/
  web/                 Browser control panel
  windows-agent/       Local Windows companion
services/api/
  app/                 FastAPI routes, permission policy, SQLite store
  tests/               Policy, state-transition and API tests
supabase/migrations/   Cloud schema draft for a separate Supabase project
docs/                  Architecture and implementation roadmap
launch-local.ps1       Start local dashboard and API
run-windows-agent.ps1  Start Windows companion
```

## Costs and limits

- This first milestone has no paid AI API integration and no connected social accounts.
- Hosting and a cloud AI service are not needed to run the local preview.
- A later local model (for example via Ollama) can avoid per-request model API charges, but model quality and speed depend on the PC's hardware and disk space.
- Remote access, cloud sync, Meta/Google integrations and production security need a separate setup phase. Some provider APIs, messaging templates or hosted model calls may incur charges or require app review/approval. Do not assume every integration is free.

## Security notes

- Do not put API keys, passwords, OAuth refresh tokens or service-role keys in browser JavaScript or source control.
- The included `.env.example` contains placeholders only.
- Do not connect your payment-gateway database or production payment credentials to this project.
- Review `docs/architecture.md` and `docs/roadmap.md` before enabling remote access or third-party actions.
