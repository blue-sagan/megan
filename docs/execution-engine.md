# Megan Persistent Execution Engine

## Architecture
- Supabase Postgres stores tenant-scoped execution jobs and device registrations.
- Megan's Cloudflare Worker authenticates users through the existing Supabase session.
- A one-time device enrollment token is returned once; only its SHA-256 hash is stored.
- The Windows companion polls over outbound HTTPS. It does not open an inbound port or expose the PC to the public internet.
- Device jobs are claimed atomically by a Postgres RPC, scoped to the enrolled device's user.
- Scheduled jobs are promoted by the Cloudflare Worker cron handler.
- Cloudflare cron promotes due schedules and claims cloud jobs with Postgres row locks.
- Cloud jobs invoke registered MCP tools or Composio tools using credentials decrypted only inside the Worker. Composio connected accounts are re-checked against the current user before execution.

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
- MCP management: `GET/POST /api/mcp/servers`, `DELETE /api/mcp/servers/:id`.
- Cloud actions: `mcp_tool` accepts `server_id`, `tool_name`, `tool_arguments`; `composio_tool` accepts `tool_slug` and `tool_arguments`. Composio execution uses the signed-in user's stored Tool Router session and verifies the session owner before calling the tool; do not send an `account` selector or require `connected_account_id`.

## Security boundaries
- Postgres functions use SECURITY INVOKER and are executable only by the Worker service role.
- RLS scopes all user-visible job/device rows to auth.uid(). Device tokens are SHA-256 hashed, shown once, and can be revoked from the dashboard.
- Cloud tool execution verifies the MCP server belongs to the user. Composio execution loads the session by the authenticated user ID and confirms Composio's session configuration identifies that same user; Tool Router resolves connected app accounts within that session.
- Task results are refreshed in the open mobile execution panel every five seconds; no push-notification service is assumed.

## Setup
1. Apply `supabase/migrations/20261209234706_megan_execution_engine.sql` to the Megan Supabase project.
2. Apply `supabase/migrations/20261209234727_megan_execution_engine_tuning.sql`.
3. Add the Cloudflare Worker secret `MEGAN_SUPABASE_SERVICE_ROLE_KEY` using the Supabase service-role key. Never put this key in browser code or the repository.
4. Deploy the Worker with the cron trigger enabled (every minute).
5. In Megan, open Tasks / Execution Center, enroll a Windows device, and copy the one-time token.
6. Run `./MeganDeviceAgent.ps1 -Install` in the signed-in Windows user's PowerShell session and paste the one-time token when prompted. The installer protects the token with Windows DPAPI and registers a hidden, per-user Task Scheduler task that starts at logon and restarts after unexpected exits. No administrator rights or inbound network ports are required.
7. To remove automatic startup, run `./MeganDeviceAgent.ps1 -Uninstall`. This removes the scheduled task but retains the locally protected token; revoke the device in Megan to invalidate server access.

## Initial device action catalogue
- `get_system_info`
- `get_disk_usage`
- `get_processes`
- `list_user_files` (restricted to the current user's profile)

Arbitrary PowerShell, downloads, software installation, credential access, destructive file operations and unrestricted desktop control are deliberately not remotely executable in this initial release. Add new actions through reviewed code, tests and explicit permission scopes.
