# Megan implementation and production status

Last verified: 2026-12-06 06:50 UTC
Repository: `blue-sagan/megan`
Production URL: https://megan.melyqratech.site
Dashboard: https://megan.melyqratech.site/app
Cloudflare Worker: `megan-assistant`
Cloudflare account: MELYQRA
Production D1: `megan-assistant`

This document separates deployed code from capabilities that still require an owner to authorize an external account, add a provider secret, or pair a native device. A feature is not considered complete merely because its UI is present.

## Current production release

[DEPLOYED] Main commit: `f3b54ced92c7ed6dcd8238474a76a23010591a76`

- Production deployment workflow: [47619820674](https://github.com/blue-sagan/megan/actions/runs/47619820674) — success.
- Active Worker version: `cf5cf6e1-0cf7-4981-8ebb-0dba825168c8` — 100% traffic.
- Production deployment ID: `193f0417-b0df-4bf4-ab6b-054e9e1cfdb9`.
- Production D1 migrations were applied by the deployment workflow. Migration `0021_browser_run_sessions.sql` adds owner-scoped remote browser session records.
- Production bindings verified: Workers AI (`AI`), Static Assets (`ASSETS`), Browser Run (`BROWSER`), D1 (`DB`), R2 (`FILES`). No Dynamic Workers `LOADER` binding is deployed.
- R2 workspace file binding is active. Remote browser session storage is owner-scoped in D1.
- The deployment workflow completed, applied D1 migrations and uploaded the Worker and dashboard assets. Its automated live-site smoke check was inconclusive because Cloudflare bot protection challenged the GitHub Actions runner; a fresh owner-authenticated browser check is still needed.

## Test checkpoint

All post-merge workflows passed on the production commit:

| Workflow | Result | Evidence |
|---|---|---|
| Cloudflare Worker tests | PASS — 375 passed, 0 failed | [47619820704](https://github.com/blue-sagan/megan/actions/runs/47619820704) |
| Megan Cloud Worker tests / Wrangler verification | PASS — 375 passed, 0 failed | [47619820701](https://github.com/blue-sagan/megan/actions/runs/47619820701) |
| Python tests | PASS | [47619820708](https://github.com/blue-sagan/megan/actions/runs/47619820708) |
| Cloudflare production deployment | PASS — migrations, Worker and assets deployed; public smoke test inconclusive due bot challenge | [47619820674](https://github.com/blue-sagan/megan/actions/runs/47619820674) |

The deployment checks are from CI. A full owner-authenticated browser session against every connected external account is not implied by these test results.

## Cloud-first operation — no Windows installation required

These cloud capabilities do not depend on the optional Windows companion:

- Public landing page and authenticated dashboard.
- Google sign-in handoff and tenant-scoped workspace/chat.
- Cloud AI chat using the configured Workers AI primary model and fallback model.
- Scheduled research and bounded preparation workflows.
- Connections and provider management.
- Browser voice input using the browser microphone after a user gesture and permission, with Cloudflare Whisper transcription.
- Browser speech output using configured ElevenLabs TTS, open-source Kokoro neural speech, or system voice fallback.
- Tenant-scoped workspace files in R2.
- Image understanding and image generation through the configured Workers AI binding.
- Approval-gated JavaScript code execution inside a disposable Browser Run sandbox.
- Remote browser sessions and bounded, approval-gated Playwright automation.
- Activity, action approvals, task history, schedules, memory and audit records.

### Remote Browser Mode

Remote Browser Mode is implemented using the production `BROWSER` binding. In Connections, the signed-in owner can open one public HTTPS hostname, view the remote browser through a short-lived Live View URL, refresh that URL, or close the session.

- Sessions are tied to the authenticated owner in D1 and expire.
- The browser is guarded to the selected host and its subdomains.
- Automation is limited to bounded, schema-validated Playwright steps and runs only after an Approval Inbox decision.
- Cross-host redirects are rejected and close the session.
- Agent-filled password, token, OTP, PIN, banking and payment fields are blocked. The user enters sensitive values directly in the Live View.
- A second runtime guard blocks high-impact buttons/links (send, pay, purchase, publish, delete, book, submit, and related actions), implicit submit controls and Enter-triggered form submission. Megan prepares the page; the owner performs the final consequential click in Live View.
- Live View URLs are bearer credentials and must not be shared.
- This is remote website automation, not control of the user's local Windows desktop.

### Free-plan code execution

Arbitrary Dynamic Workers were removed because the current Cloudflare account plan rejects that paid feature. The deployed alternative is JavaScript-only execution inside a disposable opaque-origin sandboxed iframe in a Browser Run page.

- A restrictive Content Security Policy and Browser Run's empty allowed-domain list block outbound HTTP/HTTPS requests.
- The sandbox has no workspace filesystem bridge; code does not get access to the user's local files.
- Each call requires approval, has a short execution ceiling and output limit, and closes its temporary browser session.
- Python, shell, arbitrary executables and unrestricted network access are not enabled.
- Cloudflare Workers Free currently provides 10 minutes of Browser Run time per day shared across the account, so this is a limited free-tier feature rather than unlimited compute. Browser tasks and code execution share that quota.

## Agent execution and autonomy

| Capability | Current status | Boundary |
|---|---|---|
| Specialist agent routing | IMPLEMENTED | Routing selects prompt profiles; it does not grant permissions on its own. |
| Bounded multi-step workflow planner | IMPLEMENTED | Up to five validated steps; read-only research, explicitly requested connector reads and draft/preparation actions only. |
| Scheduled tasks | DEPLOYED | Cron runner checks on a five-minute trigger; schedules have a minimum 15-minute interval and maximum 30-day interval. |
| Research and preparation auto-execution | DEPLOYED | Runs bounded, non-consequential tasks and records results. |
| Programmatic registered-tool calls | DEPLOYED | Tool IDs and JSON arguments validated; multi-call sequences are bounded. |
| Approval Inbox execution | DEPLOYED | Tool writes, image generation, patching, remote browser actions and consequential operations require approval. |
| Execution leases and audit trail | DEPLOYED | Approved tool execution uses a one-time lease and records a completion/failure result. |
| WhatsApp outbound reply | IMPLEMENTED | Requires approval and a separate explicit send confirmation. |
| Purchases, payments, bookings and arbitrary third-party writes | NOT GENERALLY ENABLED | These need service-specific executors, owner authorization and safe confirmation flows. |
| Unrestricted autonomous shell/desktop operations | BLOCKED BY DESIGN | No arbitrary shell, PowerShell, destructive or unapproved OS commands. |

## Registered agent tools

| Tool | Implementation and runtime boundary |
|---|---|
| Programmatic tool calling | Bounded allowlisted calls, with the whole exact request shown for owner approval where required. |
| Image generation | Workers AI image generation; output stored under the tenant's R2 prefix. Approval required. |
| Code execution | JavaScript-only Browser Run sandbox, network blocked, no filesystem access, approval required. |
| File access | Tenant-scoped R2 list/read/write for workspace objects; writes require approval. |
| Apply patch | Exact-match patching with R2 ETag compare-and-set; no silent overwrite; approval required. |
| View images | Authenticated image analysis through the configured vision-capable Workers AI path. |
| Video creation | Registered and approval-gated; uses a third-party video model and may incur model charges. Availability depends on the current model/billing entitlement. |
| Browser automation | Bounded Playwright actions in the owner's active single-host Browser Run session; Approval Inbox required. Final consequential clicks and form submissions remain manual in Live View. |

## Integrations

Connector implementations are present, but a connector is not considered live until the owner authorizes it and the status endpoint confirms it is connected. Provider tokens are kept server-side and are not exposed to browser code.

| Service | Code status | Owner-side requirement / action scope |
|---|---|---|
| Google sign-in | DEPLOYED | Public landing and sign-in handoff checks pass. |
| Gmail | IMPLEMENTED | Separate Google Workspace OAuth consent and read scopes required; read-only. |
| Google Calendar | IMPLEMENTED | Separate Google Workspace OAuth consent and read scopes required; read-only. |
| Google Drive | IMPLEMENTED | Drive metadata read scope and consent required; metadata/listing only, no file modification. |
| GitHub | IMPLEMENTED | Owner connects a scoped token; repository/issue/PR/branch/commit reads and supported prepared actions are permission-bound. |
| Cloudflare | IMPLEMENTED | Owner connects a scoped API token; account/resource reads and explicitly guarded operations. |
| Supabase | IMPLEMENTED | Owner connects project credentials; server-side connector, do not put service-role credentials in browser code. |
| Microsoft Outlook / Graph | IMPLEMENTED | Microsoft OAuth app and delegated consent required; messages, calendar, tasks and contacts reads. |
| WhatsApp Cloud API | IMPLEMENTED | Meta Business/phone-number setup, webhook and token required; inbound reads plus approval-and-confirmation-gated outbound replies. |
| Notion | IMPLEMENTED | Owner supplies a Notion integration token and shares the target pages/databases; read-only search. |
| Slack | IMPLEMENTED | Owner supplies a Slack bot token with required read scopes and grants channel access; read-only channels/messages. |
| Generic websites | IMPLEMENTED THROUGH BROWSER MODE | Owner opens a guarded remote session for the specific public HTTPS hostname; automation requires approval. |
| Generic API endpoints | PARTIAL | No unrestricted arbitrary-URL proxy. Each API needs an explicit connector and outbound destination policy. |

Connector code and a Connect button do not equal an authorized connection. Each service must be completed in Connections under the intended workspace.

## Voice status

- Voice capture is browser-based and requires the user to start the microphone and grant permission. Megan does not run an always-on background microphone.
- Audio transcription uses the Cloudflare Whisper model in the Worker.
- Speech-output choices include cloud ElevenLabs voices, open-source Kokoro neural voices and browser system voices.
- The current default cloud voice profile is Nathaniel (British assistant). Additional British voice options include Hayes, Frederick Surrey, Cedric and Archer. The earlier Archer test returned a fallback, so production ElevenLabs synthesis must be considered unverified until the in-dashboard provider check reports connected and a real sample completes.
- The Cloudflare Worker has an `ELEVENLABS_API_KEY` secret binding. The key value is never read or displayed in this tracker. The workspace owner must set or validate this secret through Cloudflare's secret manager if the provider check reports it missing or invalid.
- The Kokoro British male profile labelled “JARVIS” is a style alternative, not an exact recreation of an actor's voice. No exact actor voice clone is claimed.

## Optional Windows companion

The Windows companion remains available as an optional, separately built release. The latest installer build passed CI, but the user cannot currently install/run it due to a Windows restriction. This does not block cloud chat, integrations, browser automation or voice output.

Local Windows applications, local files outside Megan's R2 workspace, keyboard/mouse, screenshots and physical audio-device controls still require a functioning locally paired companion. They cannot be controlled from a website alone. Do not bypass SmartScreen, signing checks or Windows security policy.

## Remaining owner-side completion gates

These cannot be completed by changing repository code alone:

1. Authorize each required Google, Microsoft, GitHub, Cloudflare, Supabase, Notion, Slack and Meta/WhatsApp account in Connections with least-privilege scopes.
2. Verify the ElevenLabs Worker secret through the in-app status check and produce a test sample; the previous Archer fallback means this is not yet confirmed.
3. Verify the desired real-world booking, purchase, payment and publishing services individually before enabling any write executor.
4. Use Browser Run within the Free plan's shared daily quota; upgrade only if higher usage is actually needed and the owner approves the cost.
5. Pair an optional Windows companion only if native local-PC control is needed and Windows allows a trusted installation. Cloud-first features remain independent of this.

## Change log

- **2026-12-06 — PR #85 merged:** registered agent-tool runtime, tenant-scoped R2 access, approval-gated code/image/file/patch/browser tools, remote Browser Run sessions, Connections UI, owner-only session routes and migration 0021.
- **2026-12-06 — PR #86 merged:** removed the paid Dynamic Workers Loader, implemented the bounded free-plan JavaScript sandbox, corrected Live View mode, tightened session ownership validation and updated runtime limits.
- **2026-12-06 — PR #87 merged:** added British assistant voice profiles and updated Megan's default cloud speech profile to Nathaniel; actual ElevenLabs output still requires an owner-run sample test.
- **2026-12-06 — PR #89 merged:** added runtime protection that leaves final consequential browser clicks and form submissions to the user in Live View.
- **2026-12-06 — PR #90 merged:** refreshed production, integrations, voice and safety documentation; redeployed the unchanged runtime as Worker version 116.
- **2026-12-06 — production deployed:** main commit `f3b54ced92c7ed6dcd8238474a76a23010591a76`; Worker version `cf5cf6e1-0cf7-4981-8ebb-0dba825168c8` (version 116) at 100% traffic; deployment ID `193f0417-b0df-4bf4-ab6b-054e9e1cfdb9`. Automated public smoke verification was inconclusive due Cloudflare bot protection.
