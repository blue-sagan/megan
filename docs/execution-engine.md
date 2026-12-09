# Megan Persistent Execution Engine

## Architecture
- Supabase Postgres stores tenant-scoped execution jobs and device registrations.
- Megan's Cloudflare Worker authenticates users through the existing Supabase session.
- A one-time device enrollment token is returned once; only its SHA-256 hash is stored.
- The Windows companion polls over outbound HTTPS. It does not open an inbound port or expose the PC to the public internet.
- Device jobs are claimed atomically by a Postgres RPC, scoped to the enrolled device's user.
- Scheduled jobs are promoted by the Cloudflare Worker cron handler.
- MCP and Composio remain integration adapters; credentials must stay server-side and tool scopes must be enforced per account.

## API
- `POST /api/executions` create a task.
- `GET /api/executions` list the current user's tasks.
- `GET /api/executions/:id` inspect one task.
- `POST /api/executions/:id/approve` approve a supervised task.
- `POST /api/executions/:id/cancel` cancel a task.
- `POST /api/executions/:id/retry` retry a failed or cancelled task.
- `GET /api/devices` list enrolled devices.
- `POST /api/devices/enroll` enroll a Windows device; the returned token is displayed only once.
- Device-only: `POST /api/agent/heartbeat`, `GET /api/agent/jobs`, `POST /api/agent/jobs/:id/result`.

## Setup
1. Apply `supabase/migrations/20261210100000_megan_execution_engine.sql` to the Megan Supabase project.
2. Add the Cloudflare Worker secret `MEGAN_SUPABASE_SERVICE_ROLE_KEY` using the Supabase service-role key. Never put this key in browser code or the repository.
3. Deploy the Worker with the cron trigger enabled (every minute).
4. In Megan, enroll a Windows device and copy the one-time token into `device-agent/MeganDeviceAgent.ps1`.
5. Run the script in the signed-in Windows user's PowerShell session. Keep the agent running while device tasks should be available.

## Initial device action catalogue
- `get_system_info`
- `get_disk_usage`
- `get_processes`
- `list_user_files` (restricted to the current user's profile)

Arbitrary PowerShell, downloads, software installation, credential access, destructive file operations and unrestricted desktop control are deliberately not remotely executable in this initial release. Add new actions through reviewed code, tests and explicit permission scopes.
