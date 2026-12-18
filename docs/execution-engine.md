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

**Choose the path that matches the database.** Megan-Memory production already records 66 applied migration versions. Do not reapply them. The active `supabase/migrations` directory contains the 66 exact files matching that live history. The verified 66-file exact migration baseline passed a disposable local Supabase replay on PostgreSQL 17, and CI verifies the active directory byte-for-byte before replay.

The 66 canonical exact-source copies are preserved under `supabase/migration-source-archive/live-applied/`. The 32 files that were in the active directory before promotion remain preserved under `supabase/migration-source-archive/repository-candidates/active-before-exact-baseline/`; divergent prior candidates and platform-skill seed batches remain separate and traceable. See [migration reconciliation](migration-reconciliation.md) and the [machine-readable recovery manifest](migration-source-recovery-manifest.json).

**Production safety:** no production migration or database write was performed during the 66-file reconciliation. Do not run `supabase db push`, reset, rollback, or manually replay migrations against the existing production project without separate explicit authorization. A verified fresh-database baseline does not authorize a production change.

### Additive cloud execution lease migration

This change adds `supabase/migrations/20261211132226_megan_cloud_execution_leases.sql` as the next additive migration after the 66-file exact baseline. It creates a service-role-only, atomic lease-claim RPC. The isolated PostgreSQL 17 workflow validates the migration and its permissions; it does not apply anything to Megan-Memory production. The migration has **not** been applied to production.

Before enabling the updated scheduler in any environment, verify that the target already has the execution-engine tables and the `lease_owner` and `lease_expires_at` columns, then apply this one additive migration through the authorized database process. The Worker deliberately fails closed if the lease-claim RPC is unavailable. Do not deploy the Worker before the matching RPC is present. Keep database migration and Cloudflare deployment as separate, explicitly authorized steps.

After the migration is independently validated and deployment is separately authorized:
1. Add the Cloudflare Worker secret `MEGAN_SUPABASE_SERVICE_ROLE_KEY` using the Supabase service-role key. Never put this key in browser code or the repository.
2. Deploy the matching Worker with the one-minute cron trigger only through the authorized manual Cloudflare deployment process.
3. In Megan, open Desktop or Execution Center, enroll a Windows device, and copy the one-time token.
4. **Installation is paused while Microsoft Defender review is pending.** The previously submitted installer was agent 2.1.1; the hardened 2.1.3 release is a different file and must be independently verified and cleared. Do not restore or run a quarantined file, create a Defender exclusion, disable Defender, unblock a detected file, or bypass execution policy. Once the current release is cleared, run `./device-agent/MeganDeviceAgent.ps1 -Install` from the repository root in the signed-in Windows user's session; it protects the token with Windows DPAPI and registers a limited-privilege per-user scheduled task.
5. To remove automatic startup after an approved installation, run `./device-agent/MeganDeviceAgent.ps1 -Uninstall`. Revoke the device in Megan to invalidate server access.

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

## Cloud execution lease fencing

Cloud jobs are claimed by `megan_claim_cloud_executions_with_lease`, which
requires a unique scheduler-invocation UUID and atomically records it as
`lease_owner` with a 20-minute expiry. The Worker verifies the returned owner
before invoking a cloud tool. Completion and failure updates are filtered by
job ID, `running` status, and the same lease owner, and require a returned row;
a stale Worker therefore cannot overwrite the state written by a later claimant.
A lost lease is reported separately as `lease_lost`.

**Delivery semantics:** Lease fencing prevents an old Worker from overwriting a
new claimant's database state; it does not guarantee exactly-once execution of
third-party side effects. If an external MCP/Composio action succeeds but the
Worker loses its response before the completion write, a later retry may repeat
that action. Non-idempotent integrations therefore need destination-supported
idempotency keys or supervised retry/reconciliation. This change does not claim
generic exactly-once delivery.

The additive migration
`supabase/migrations/20261211132226_megan_cloud_execution_leases.sql`
depends on the existing desktop-agent `lease_owner` and `lease_expires_at`
columns. It has **not** been applied to production by this change. Before any
rollout, reconcile the live migration history, verify the prerequisite columns
in the target database, apply this migration through the authorized manual
database process, and only then deploy the matching Worker version. Never
deploy the Worker before the RPC exists; it intentionally fails closed if the
lease-claim RPC is unavailable.
