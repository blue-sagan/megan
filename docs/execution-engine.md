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
1. Apply `supabase/migrations/20261209234706_megan_execution_engine.sql` to the Megan Supabase project.
2. Apply `supabase/migrations/20261209234727_megan_execution_engine_tuning.sql`.
3. Apply `supabase/migrations/20261211193000_megan_desktop_agent.sql` (task
   conversations, execution steps, approvals, capability columns, leased claims).
4. Apply `supabase/migrations/20261211200000_megan_execution_artifacts.sql` to create the private screenshot bucket and tenant-scoped metadata table. Verify the bucket is not public and no authenticated storage-object policy grants direct access.
5. Add the Cloudflare Worker secret `MEGAN_SUPABASE_SERVICE_ROLE_KEY` using the Supabase service-role key. Never put this key in browser code or the repository.
6. Deploy the Worker with the cron trigger enabled (every minute).
7. In Megan, open Desktop or Execution Center, enroll a Windows device, and copy the one-time token.
8. **Installation is paused while Microsoft Defender review is pending.** The originally submitted file was agent 2.1.1; the hardened 2.1.3 release is a different file and must be verified separately. Do not restore or run a quarantined file, create a Defender exclusion, disable Defender, unblock a detected file, or bypass execution policy. Resume only after the current release has been cleared and its source verified. The installer otherwise uses Windows DPAPI and a limited-privilege per-user scheduled task; it requires no administrator rights or inbound network ports.
8. To remove automatic startup, run `./MeganDeviceAgent.ps1 -Uninstall`. This removes the scheduled task but retains the locally protected token; revoke the device in Megan to invalidate server access.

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

## Execution modes (Work / Autonomous / Full-control)

The three modes are a persisted account setting, not a per-request hint.

| User-facing mode | Stored id | Behaviour |
| --- | --- | --- |
| Work | `work` | Every action needs approval. |
| Autonomous | `autonomous` | Routine catalogued actions run automatically; sensitive actions need one approval. |
| Full-control | `full` | Broader authorized PC automation. Still requires explicit enablement and still confirms consequential actions. |

Legacy names are mapped, never rejected: `supervised`/`manual`/`advisor` → `work`,
`copilot`/`auto` → `autonomous`, `x`/`autopilot`/`fullcontrol` → `full`.

- `GET /api/execution/preferences` returns the saved mode plus the mode catalogue.
- `PUT /api/execution/preferences` accepts `{ mode }`. `mode: "full"` is refused unless
  the body also carries `confirm_full_control: true`.
- `full_control_enabled` is derived from the mode, never stored independently, so a
  downgrade cannot leave the broader permission silently unlocked. The same rule is
  enforced in the database by `megan_normalize_execution_preferences()`.
- Resolution order for a chat request: explicit `execution_mode` → `project_autonomy_mode`
  → persisted preference → `autonomous`. A stale project row can never *widen* PC
  automation; `full` is honoured only when the account has it enabled.
- `GET /api/execution/capabilities` reports devices, online surfaces, the full action
  catalogue, the tool list and which tools are currently unavailable.
- `GET /api/execution/tasks` lists the 20 most recent tasks, each with a verification
  receipt.

## Task execution pipeline

Every request that turns into work follows the same path in the Worker:

1. **Classify intent** (`src/execution/classify.js`) — conversation, desktop, research,
   online action, document or mixed; records surface and confidence.
2. **Resolve mode** — persisted preference, then approval policy per tool and risk.
3. **Select tools** — `buildToolList` advertises only what this account can actually run,
   so the model is never offered a dead capability.
4. **Validate arguments** — `validateToolArguments` runs against the registry schema before
   any executor sees the call.
5. **Execute** — `executeExecutionTool` dispatches; desktop work is delegated to the
   existing approval-aware device queue, never duplicated.
6. **Observe** — each step reports status and evidence; progress updates the step in place
   so nothing is left stuck on "running".
7. **Verify** — `buildVerificationReceipt` checks the *outcome* (a file was re-read, a
   process is running, Windows reports playback), not that a function returned.
8. **Report** — the chat response carries an `execution` block:
   `{ intent, mode, tools_used, steps, verified, unavailable_tools }`.

Queueing is never completion. A task in `queued`, `awaiting_approval`, `running` or
`scheduled` always reports `verified: false` with the reason.

## Durable task state and audit

New tables (see `supabase/migrations/20261213120000_megan_execution_preferences_and_audit.sql`):

- `megan_execution_preferences` — one row per account: mode, full-control flag, voice flag.
- `megan_execution_state` — the resumable task document: ordered steps with per-step
  status, current step, verification receipt, last error. `planResume()` returns the first
  unfinished step so an interrupted task continues **without repeating completed work**.
- `megan_execution_audit` — append-only. Every dispatch, approval decision, retry,
  cancellation and verified outcome is recorded with actor, mode, tool, risk and outcome.
  The Worker redacts anything resembling a key or bearer token before insert, and a trigger
  rejects updates and deletes.

`GET /api/executions/:id/audit` returns the trail for one task.
`megan_mark_interrupted_task_state()` marks device tasks whose agent disconnected as
`paused` so they surface as resumable instead of looking permanently in progress.

## Research and online execution

- HTTPS only, public hosts only, standard port only, no embedded credentials.
- Manual redirects, maximum 4 hops, each hop re-validated.
- 512 KB page cap (700 KB for search result pages), readable content types only.
- No credentials are ever sent to a fetched page; the user agent identifies Megan.
- Research reads up to 6 pages and returns sources with excerpts, per-source failure
  reasons and a prompt-injection screen.
- Fetched text is **untrusted data**. When the screener detects instruction-like content,
  the result carries `injection_warning` and the answer states it. Page text can never
  grant a permission, change the mode or authorize a tool.
- An explicit URL in a request is read as given; it is never reinterpreted as a search
  topic.

## Recovery

`src/execution/retry.js` classifies failures (network, timeout, not-found, permission,
invalid-argument, unavailable, conflict) and decides whether a retry is safe.

- Transient failures retry with bounded exponential backoff.
- Deterministic failures (permission denied, invalid arguments, path escape, missing
  application, unsupported action) are never retried — repeating them cannot help.
- The Windows agent applies the same rule per step (`maxAttempts`, default 2, capped at 3)
  and reports `attempts` in the step summary.
- An identical request while an equivalent task is still active returns the running task
  instead of starting a second copy (`findDuplicateTask`).

## Local end-to-end environment

`npm run dev:stack` starts a Supabase-compatible stand-in plus the real Worker over HTTP;
`npm run dev:device` runs a device-agent simulator that speaks the same endpoints as
`MeganDeviceAgent.ps1`; `npm run test:e2e` drives the whole pipeline.

The stand-in is a separate process (`dev/supabase-mock.mjs`). It is never imported by the
Worker and never runs against production data. `MEGAN_DEV_MODE=true` is the only thing
that unlocks loopback endpoints, and it is read from the environment — no request can set
it.

See `docs/execution-test-evidence.md` for the scenario list and what each one proves.
