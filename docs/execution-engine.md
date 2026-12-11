# Megan Persistent Desktop Execution Engine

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
- `GET /api/executions/:id` inspect one task and its private artifact metadata.
- `GET /api/executions/:id/artifacts/:artifactId` stream an owner-checked screenshot with private/no-store headers.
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

**Choose the path that matches the database.** Megan-Memory production (project
`izikbvbjndjviljentqs`) already records the desktop-agent migrations
`20261211101538_megan_desktop_agent` and
`20261211102440_megan_desktop_agent_upgrade`. Do not reapply them or run
`supabase db push`, reset, rollback, or replay against that production database.

The repository contains the exact SQL sources for both desktop-agent
versions, independently verified against the live migration-history fingerprints.
The complete production history contains 66 migration records, and the recovery
manifest now marks all 66 as exact-source-verified. However, only 31 SQL files
are in the active `supabase/migrations` directory. The other recovered sources
are deliberately preserved under `supabase/migration-source-archive/`: this
includes the 23 exact applied-source archives for rows whose former repository
candidates differed, plus the 30 individually verified platform-skill seed
batches. Those sources have not all been mapped into a safe, ordered CLI baseline.
This checkout is **not a complete fresh-database migration baseline**. See
[migration reconciliation](migration-reconciliation.md) and the
[machine-readable recovery manifest](migration-source-recovery-manifest.json).

For a **fresh database only**, do not apply this migration directory until the
version/order mapping for all 66 live records is reviewed and the complete
baseline passes in a confirmed disposable project. Exact source recovery does
not itself establish safe replay order or authorize migration execution. Never
use fresh-install steps to repair or replay migrations on the existing
production project.

After the baseline is independently validated and the deployment is authorized:
1. Add the Cloudflare Worker secret `MEGAN_SUPABASE_SERVICE_ROLE_KEY` using the Supabase service-role key. Never put this key in browser code or the repository.
2. Deploy the Worker with the cron trigger enabled (every minute), only through the authorized Cloudflare deployment process.
3. In Megan, open Desktop or Execution Center, enroll a Windows device, and copy the one-time token.
4. **Installation is paused while Microsoft Defender review is pending.** Do not restore or run a quarantined file, create a Defender exclusion, disable Defender, unblock a detected file, or bypass execution policy. Resume only after the current hardened release has been independently verified and cleared. Once cleared, run `./device-agent/MeganDeviceAgent.ps1 -Install` from the repository root in the signed-in Windows user's session; it protects the token with Windows DPAPI and registers a limited-privilege per-user scheduled task.
5. To remove automatic startup after installation, run `./device-agent/MeganDeviceAgent.ps1 -Uninstall`. Revoke the device in Megan to invalidate server access.

## Universal task routing

Users never select a tool, execution target, Composio account, action slug or execution
method. `src/desktop/router.js` inspects the request together with the device
inventory, permission scopes and active app connections and returns an explainable
decision (`device`, `cloud`, `browser`, `answer`, or an honest limitation such as
`device-offline`). The chat model receives the same capability brief, so it acts
instead of suggesting a script.

## Desktop task lifecycle

1. A request arrives through chat (`run_desktop_task`) or `POST /api/executions`.
2. Megan derives a plan deterministically for everyday intents, and falls back to a
   reasoning-model planner only when the request is genuinely ambiguous
   (`src/desktop/tasks.js`).
3. The plan is validated against the catalogue, the device's permission scopes and
   the risk policy. Invalid or over-privileged steps are rejected before persistence.
4. Routine-only plans queue immediately in autonomous mode. Any sensitive step forces
   a single approval before the plan starts; routine steps inside the approved plan
   do not ask again.
5. The Windows agent claims the job, reports `running`/`completed` per step through
   `POST /api/agent/jobs/:id/progress`, and returns the final result through
   `POST /api/agent/jobs/:id/result`.
6. Every task owns a task conversation (`megan_task_conversations`) so it can be
   revisited, paused, resumed, cancelled or continued later.

## Device action catalogue

System: `get_system_info`, `get_disk_usage`, `get_processes`, `get_device_health`.
Files: `list_user_files`, `search_files`, `read_text_file`, `write_text_file`,
`create_folder`, `copy_user_file`, `move_user_file`, `organize_folder`,
`delete_file` (Recycle Bin only).
Applications: `launch_app`, `close_app`, `list_windows`, `focus_window`.
Browser: `open_url`, `browser_search`, `browser_automate`.
Desktop: `keyboard_input`, `mouse_click`, `media_control`, `screenshot`,
`clipboard_read`, `clipboard_write`.
Sensitive: `install_application` (winget), `change_setting` (permitted user-level settings only).
Arbitrary remote PowerShell execution is not part of the device catalogue.
Orchestration: `run_plan`.

## Screenshot artifacts

- Screenshot plans are sensitive and require explicit approval before device dispatch. One screenshot is stored per task; create separate approved tasks for multiple captures.
- The companion captures the primary display only and returns a JPEG image.
- The Worker validates JPEG signatures, dimensions and byte count; images larger than 2 MiB are rejected.
- The Worker stores screenshots in the private `megan-execution-artifacts` bucket. The object path includes the authenticated user, task and artifact UUIDs; metadata is readable only by its owner through RLS.
- The browser retrieves images through the authenticated Worker route, never by public bucket URL or a browser-held service key. Responses are marked `private, no-store`.
- Account deletion validates and removes each owner's screenshot object before deleting the Supabase Auth identity. If ownership validation or object cleanup fails, account deletion stops.

## Permission model

- **Routine** — opening applications, browsing, media control, creating documents,
  reading permitted files, system information: execute automatically inside the granted
  scopes.
- **Sensitive** — screenshot capture, deleting or overwriting files, moving/copying,
  installing software, changing settings, clipboard reads, driving the keyboard/mouse,
  browser automation and folder reorganization: one explicit approval before the step starts.
- Risk is resolved per invocation: `write_text_file` is routine when creating and
  sensitive when overwriting. `organize_folder` is routine for a preview and
  sensitive when applied.
- The agent refuses UAC elevation, security-control changes, destructive disk
  operations, credential-store access and permanently destructive deletes. It never
  receives administrator rights or arbitrary model-supplied shell scripts. The companion
  is implemented in PowerShell, but remote jobs are limited to structured catalogue actions.

## API
- `GET /api/desktop/capabilities` — devices, online state, permission scopes, catalogue.
- `POST /api/desktop/route` — explainable routing decision for a request.
- `GET /api/desktop/conversations` — task conversations, newest first.
- `GET /api/desktop/conversations/:id` — task conversation with steps and approvals.
- `POST /api/executions/:id/(approve|cancel|retry|pause|resume)` — task control.
- `POST /api/execution-approvals/:id/(approve|reject)` — step-level approval.
- Device-only: `POST /api/agent/heartbeat`, `GET /api/agent/jobs`,
  `POST /api/agent/jobs/:id/progress`, `POST /api/agent/jobs/:id/result`.
