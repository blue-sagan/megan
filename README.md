# Megan — online personal AI assistant

Megan is an online-first personal AI assistant designed to research, plan and coordinate work across connected services, while keeping the user in control of consequential actions.

**Primary website and JARVIS workspace:** https://megan.melyqratech.site  \n**Branded sign-in page:** https://megan.melyqratech.site/login  
**Legacy landing URL:** https://megan-ai.pages.dev (permanent redirect to the primary domain)  
**Cloudflare Worker:** `megan-assistant`  
**Cloudflare account:** MELYQRA  
**GitHub source:** `blue-sagan/megan`

## Public website and command center

- `https://megan.melyqratech.site` is the public product landing page. Users sign in with Google and enter their private workspace at `/app`.\n- Static landing assets are public; dashboard APIs require a verified Google session. Each Google account receives an isolated personal workspace at first sign-in.
- The former Cloudflare Pages landing URL permanently redirects to the primary domain, avoiding two competing entry points.
- The JARVIS dashboard combines Megan chat, task metrics, approvals, scheduled research, connections, memory and activity history in one responsive dark command-center interface.

## Live cloud foundation

- Google OAuth authenticates public customers; a verified Google identity is mapped to a user, tenant and membership record.
- Cloudflare Workers serves the authenticated API and Megan dashboard.
- Workers Static Assets serves the dashboard behind the Access boundary.
- Workers AI provides conversation and task-preparation inference through the `AI` binding.
- Dedicated D1 database `megan-assistant` stores tenant-scoped tasks, memories, chat history, audit events, memberships and encrypted provider credentials.
- D1 schema changes are versioned in the repository; the Cloudflare deployment workflow verifies the Worker, applies pending production migrations, then deploys the updated Worker and dashboard assets.
- Custom hostname `megan.melyqratech.site` is attached to the Worker.

## Megan intelligence core

- A specialist-agent registry routes conversations to general, research, planning, engineering or analysis guidance.
- The authenticated `/api/agents` endpoint exposes the registry and explicitly reports that external tools are not enabled by agent selection.
- Chat and preparation inference use the configured `MEGAN_AI_MODEL`; an optional `MEGAN_AI_FALLBACK_MODEL` is attempted only if the primary model fails.
- Chat responses and prepared-task results report the selected specialist, actual model and whether fallback inference was used. Scheduled research uses the same model fallback policy.
- Specialist routing is prompt-based; it does not itself grant permissions. The registered tool runtime is separate, validates tool schemas, scopes file/browser operations to the signed-in tenant, and places write-capable or consequential actions in the Approval Inbox before execution.
- Production and Preview are configured with `@cf/mistralai/mistral-small-3.1-24b-instruct` as `MEGAN_AI_FALLBACK_MODEL`; Gemma 4 remains primary. Megan attempts Mistral only when primary inference fails, and reports the actual model and `fallback_used` status in chat/task responses. Both model IDs were smoke-tested against the connected Workers AI account.

## Current capabilities

- Authenticated cloud chat with tenant-scoped conversation history and usage limits.
- Cloudflare Whisper voice transcription and spoken replies in the browser dashboard and Megan Windows desktop client.
- Six fixed, server-validated assistant personalities: balanced, friendly, concise, professional, coach and creative.
- User-managed memory used as reference context in Megan's chat.
- Automatic read-only web research and price-comparison preparation using bounded search result snippets and source URLs.
- Automatic preparation drafts for forms, booking details, expense reports, customer replies and review summaries using supplied context.
- Preparation results and source links are saved with the task in D1 and shown in Recent activity.
- Cloud Browser Mode can inspect public HTTPS pages and, when an owner opens a guarded remote session, run a bounded Playwright action list on that one hostname after human approval. The temporary Live View works in a normal browser and requires no Windows installation. Passwords, one-time codes, payment fields and arbitrary host navigation are blocked from agent-filled actions.
- Optional Windows companion remains separate for local Windows apps, local files, keyboard/mouse, screenshots and speakers. Megan cloud chat, voice, connected services and remote browser automation do not require it.
- Registered agent tools include programmatic tool calls, isolated code execution, tenant-scoped R2 file access, exact-match patching, image understanding and image generation. Code execution is JavaScript-only and runs inside a disposable opaque-origin sandboxed page in Cloudflare Browser Run, with a restrictive Content Security Policy and Browser Run host guardrails blocking outbound HTTP/HTTPS. It has no workspace filesystem access and must be explicitly approved; Cloudflare Workers Free accounts have a 10-minute daily Browser Run quota. Python execution is not enabled. File writes, patching, image generation, browser automation and external messaging require explicit approval. Video generation may require separately billable model credits.
- WhatsApp customer-service replies retain the approval decision and separate send confirmation. Remote browser interactions that submit forms or change data require the user to review the exact steps in the Approval Inbox before execution.

## Voice mode and personalities

Voice input uses the browser's getUserMedia and MediaRecorder APIs to capture short segments (up to 4.5 seconds) after the user clicks **Start voice** and grants microphone permission. Each segment is sent to Megan's authenticated Cloudflare Worker and transcribed by Workers AI Whisper large-v3-turbo; segments are not stored as recordings. The “Hey Megan” wake phrase is detected from those transcripts only while that user-started session remains active. Spoken replies use the browser's Speech Synthesis API, so available voices and languages depend on the browser and operating system. There is no always-on or background microphone. The user can stop listening or stop spoken output at any time.

Personality selection is a fixed server-side allowlist applied to the system prompt. Unrecognized personality values fall back to balanced and cannot replace Megan's safety instructions.

## Connected-service status

| Capability | Current status |
|---|---|
| Web research | Available for read-only research task workflows |
| Price comparisons | Available using search snippets; verify prices at the linked source |
| Form preparation | Draft only, using information provided by the user |
| Booking preparation | Draft only; no reservation or payment is made |
| Expense report preparation | Draft only; no submission is made |
| Gmail | Google OAuth read-only connector implemented; requires Google credentials and user authorization |
| Google Calendar | Google OAuth read-only connector implemented; requires Google credentials and user authorization |
| Google Drive | Metadata-only listing with `drive.metadata.readonly`; each signed-in user authorizes their own Google account |
| GitHub | Per-workspace encrypted fine-grained token connector for selected repositories; read-only metadata, issues, pull requests, branches and recent commits |
| Cloudflare | Per-workspace encrypted API token connector for read-only Worker metadata and deployment history; workspace owner/admin must connect a scoped token |
| Supabase | Per-workspace encrypted token connector implemented for read-only project metadata; a workspace owner or admin must connect a scoped token |
| Microsoft Outlook | Per-workspace Entra app registration and OAuth connector; read-only inbox previews and calendar events; owner/admin must configure and authorize |
| WhatsApp | Official Meta Cloud API connector implemented; owner/admin supplies workspace credentials, receives signed webhooks, views encrypted inbound messages, and can send only an explicitly approved and separately confirmed text reply within the customer-service window |
| Slack | Encrypted per-workspace connector implemented for read-only channel and recent-message access; owner/admin must connect a Slack bot token with required scopes |
| Notion | Encrypted per-workspace connector implemented for read-only search of pages/databases explicitly shared with the integration; owner/admin must connect a Notion integration token |
| External actions | WhatsApp reply executor uses two-step approval/confirmation; browser automation and tool writes are user-approved per action; bookings, payments, purchases, publishing and other connector sends remain blocked unless an explicit executor and approval flow are implemented |
| Megan Windows desktop client | Electron installer plus a separately packaged paired Windows companion; the companion can launch only four fixed applications after user approval |

Research uses a bounded web search and a small set of result snippets. Megan does not claim to have read full web pages. Results include source links for the user to open and verify. Price comparisons must be checked at the original source before purchase.

Routine research, read-only connected-service retrieval and bounded preparation can run automatically. Any external write performed through the browser is shown as an exact, approval-gated action. WhatsApp replies still need separate send confirmation; booking, purchase and payment-specific connectors remain unavailable unless separately implemented and verified.

Megan must not infer a user's emotional or sensitive state from passive behavior. Personal context is based on information the user chooses to share or save, and must remain inspectable and deletable.

## Google Workspace connector setup

The Google connector supports OAuth 2.0 authorization-code flow with PKCE, single-use state bound to the signed-in tenant, read-only Gmail and Calendar scopes plus Google Drive metadata-only scope, encrypted refresh-token storage (AES-256-GCM), and explicit disconnect. Megan can list recent Gmail metadata/snippets, upcoming primary-calendar events, and Drive file metadata/links. Drive file contents are not downloaded or modified. It cannot send, delete, archive or modify email, and it cannot create or edit calendar events.

Before enabling it in production:

1. Create a Google OAuth 2.0 Web application client. Add `https://megan.melyqratech.site/api/integrations/google/callback` as an authorized redirect URI.
2. Configure the OAuth consent screen and add the intended account as a test user if the app is in Testing.
3. In Cloudflare, open **Workers & Pages → megan-assistant → Settings → Variables and Secrets**. Add these as encrypted Worker secrets (not plain-text variables):
   - `GOOGLE_CLIENT_ID` — the Web OAuth client ID from Google Cloud.
   - `GOOGLE_CLIENT_SECRET` — the matching Web OAuth client secret.
   - `GOOGLE_TOKEN_ENCRYPTION_KEY` — a cryptographically random 32-byte key encoded as Base64URL. Keep a secure backup; Megan cannot recover it if lost.
   Never put secret values in GitHub, Wrangler configuration, issue comments or ChatGPT.
4. In **D1 → megan-assistant → Console**, review and apply the SQL from `cloudflare/worker/migrations/0003_google_connections.sql`.
5. After the OAuth secrets and migrations are configured, each user can connect their own Google account from Connections. OAuth refresh tokens are stored encrypted and scoped to that user's active workspace.

The multi-tenant foundation is delivered as a reviewed code change and requires migration `0008_multi_tenant.sql` before deployment. Do not deploy the new authentication flow until the migration has been applied successfully and the Google sign-in flow has passed production verification.

## GitHub workspace connector

Workspace owners and admins can connect their own GitHub account using a fine-grained personal access token. The token is scoped to the active Megan workspace, encrypted in D1 with AES-256-GCM and used only for fixed-origin GET requests to the GitHub API. The connection does not reuse or expose the platform owner's GitHub token.

Create a fine-grained token restricted to only the repositories Megan should inspect. Grant these repository permissions as **Read-only**: **Metadata**, **Contents**, **Issues** and **Pull requests**. Do not grant write permissions, organization administration, workflows, secrets, deployments or other unrelated scopes. The dashboard currently lists repository metadata, issues, pull requests, branches and recent commit metadata; file contents and all GitHub write actions remain unavailable.

Open **Account → Connections → GitHub**, paste the token and select **Verify & connect**. Megan checks repository access before encrypting the token. The input is cleared after successful connection and the token is never returned to the browser. Select **Load repositories** to inspect only repositories granted to that token. Disconnect removes the workspace credential.

Connector routes are under `/api/workspace/github`. They require the signed-in Google session; connecting and disconnecting are restricted to workspace owners/admins. Migration `0012_workspace_github_connections.sql` creates the per-workspace credential record. The Worker uses `MEGAN_INTEGRATION_ENCRYPTION_KEY`, or the existing `MEGAN_PROVIDER_ENCRYPTION_KEY` / `GOOGLE_TOKEN_ENCRYPTION_KEY` fallback. Never put tokens or encryption keys in Git, browser storage, ordinary variables or chat.

GitHub guidance: [fine-grained personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens), [repository list endpoint](https://docs.github.com/en/rest/repos/repos#list-repositories-for-the-authenticated-user).
## Cloudflare workspace connector

Workspace owners and admins can connect their own Cloudflare account separately from the platform owner's Cloudflare credentials. The account ID and API token are stored per workspace, and the token is encrypted in D1 with AES-256-GCM. Connection verifies the token with Cloudflare and then checks the selected account's Workers Scripts read permission before storing it.

Create a Cloudflare API token scoped to the intended account with **Workers Scripts: Read** permission only. The Workers Scripts list endpoint accepts this permission, and the Worker deployment-history endpoint also requires Workers Scripts Read. Do not grant Workers Scripts Write, Workers Admin, Workers Editor, DNS, D1, R2, Secrets, account-management or other mutation permissions. <https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/list/> <https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/deployments/methods/list/>

Find the Cloudflare account ID on that account's Overview page. In Megan, open **Account → Connections → Cloudflare**, enter the 32-character account ID and token, then choose **Verify & connect**. The token is verified before encryption, the browser input is cleared after successful connection, and the token is never returned to the dashboard. Select **Load Workers** to inspect Worker metadata and expand a Worker to see deployment history.

The workspace connector uses fixed-origin Cloudflare API GET requests only. It does not download Worker source, list secret values, or change Workers, deployments, DNS, D1, R2, Pages, account settings or routing. Connect and disconnect require the workspace owner/admin role; all reads require the signed-in Google session. Migration `0013_workspace_cloudflare_connections.sql` stores the encrypted account credential. The Worker uses `MEGAN_INTEGRATION_ENCRYPTION_KEY`, or the existing `MEGAN_PROVIDER_ENCRYPTION_KEY` / `GOOGLE_TOKEN_ENCRYPTION_KEY` fallback. Never put API tokens or encryption keys in Git, browser storage, ordinary variables or chat.
## Supabase read-only connector

Megan can connect a Supabase account separately for each workspace using a scoped Supabase Personal Access Token. The token is verified against the fixed Supabase Management API projects endpoint before it is stored, encrypted with AES-256-GCM in D1 and scoped to the active workspace. The Connections screen can list project name, reference, organization, region, status and database version. It does not read table rows, run SQL, change schemas, edit project settings, deploy functions or expose Supabase service-role keys.

To connect:

1. In Supabase, create a **scoped** Personal Access Token for the intended account. Grant **Projects (account-wide) → Read only** permission, and scope the token to only the organization(s) and project(s) that Megan should inspect. Do not enable read-write permissions or any database, API-key, Auth, Storage or Edge Function permissions. Do not use a classic full-access token.
2. In Megan, open **Account → Connections → Supabase**, paste the token and select **Verify & connect**. Megan will test it before storing it. The browser input is cleared after a successful connection and the token is never returned to the dashboard.
3. Select **Load projects** to view only the project metadata available to that token. Use **Disconnect** to remove the encrypted token for that workspace.

The connector uses the authenticated GET /api/integrations/supabase/status and GET /api/integrations/supabase/projects routes, plus owner/admin-only POST /api/integrations/supabase/connect and DELETE /api/integrations/supabase credential-management routes. Migration 0011_supabase_connections.sql adds the tenant-scoped encrypted credential record. The Worker uses MEGAN_INTEGRATION_ENCRYPTION_KEY when configured, otherwise it reuses MEGAN_PROVIDER_ENCRYPTION_KEY or GOOGLE_TOKEN_ENCRYPTION_KEY. These are 32-byte Base64URL encryption keys. Existing Worker secrets can be reused; a new key is not required when a compatible key is already configured. Never put tokens or encryption keys in Git, browser storage, ordinary variables or chat.

Supabase documentation: [scoped Personal Access Tokens](https://supabase.com/docs/guides/platform/personal-access-tokens), [list projects API](https://supabase.com/docs/reference/api/v1-list-all-projects).
## Microsoft Outlook workspace connector

Megan supports one Microsoft Entra app registration per workspace. This keeps each workspace's client ID, encrypted client secret and encrypted Microsoft refresh token isolated. The OAuth flow uses authorization code + PKCE, a hashed, short-lived, single-use state bound to the signed-in Google user, and the fixed Web redirect URI:

`https://megan.melyqratech.site/api/workspace/microsoft/callback`

### Configure the Entra application

1. In [Microsoft Entra admin center](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade), create an app registration. Choose the supported account types that match the workspace (the `common` authority supports work/school and personal Microsoft accounts; `organizations` or `consumers` restricts it).
2. Under **Authentication → Add a platform → Web**, register the redirect URI shown above. This is a server-side web OAuth callback, not a browser SPA redirect.
3. Under **Certificates & secrets**, create a client secret and copy its **Value** (not the secret ID). The secret is entered into Megan's secure Connections form and encrypted in the workspace D1 record. Never put it in chat, source control or a public browser setting.
4. Under **API permissions → Microsoft Graph → Delegated permissions**, add `User.Read`, `Mail.Read` and `Calendars.ReadBasic`. The OpenID scopes `openid`, `profile`, `email` and `offline_access` are also requested at sign-in. Do not add `Mail.Send`, `Mail.ReadWrite`, `Calendars.Read` or `Calendars.ReadWrite` for this read-only connector. An organization's administrator may need to approve its tenant's consent policy.
5. In Megan, open **Account → Connections → Microsoft Outlook**, enter the Application (client) ID, client secret Value, and authority (`common`, `organizations`, `consumers`, or a tenant ID), then choose **Connect Microsoft** and complete the Microsoft sign-in/consent screen.

### What the connector can do

- Read a bounded inbox preview (subject, sender, date, read state and short body preview). It does not download full message bodies or attachments, and it cannot send, draft, move or delete messages.
- Read basic calendar event metadata for the next 30 days (subject, time, time zone, location and an Outlook link). It does not create, edit or delete events.
- Refresh and rotate tokens server-side. Disconnect deletes the workspace's encrypted client secret, refresh token and pending OAuth states.

The Graph endpoints use HTTPS GET only, fixed Microsoft Graph origin, redirects rejected, explicit timeouts and sanitized output. App credentials, refresh tokens and the PKCE verifier are encrypted using the existing 256-bit integration key. D1 migration `0014_workspace_microsoft_connections.sql` adds the tenant-owned credential, OAuth state and connection tables. Connect/disconnect are restricted to workspace owners/admins and every route requires the signed-in Google session.

Microsoft documentation: [Register an application](https://learn.microsoft.com/en-us/graph/auth-register-app-v2), [authorization code flow](https://learn.microsoft.com/en-us/graph/auth-v2-user), [list messages and permissions](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0), [calendarView and least-privileged permission](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview?view=graph-rest-1.0), [Calendars.ReadBasic permission](https://learn.microsoft.com/en-us/graph/permissions-reference?view=graph-rest-1.0).

## WhatsApp Business Cloud API connector

The official Meta WhatsApp Business Cloud API connector is workspace-scoped. D1 migration `0015_workspace_whatsapp_connections.sql` stores encrypted App Secret, system-user access token, high-entropy webhook path key and verify token. Only workspace owners/admins can connect, disconnect or retrieve webhook configuration. All connection and message routes require the signed-in Google session; the Meta webhook endpoint is public only at its unguessable callback path and validates Meta's HMAC-SHA256 signature against the encrypted App Secret. It checks that inbound webhook events reference the connected WABA and phone-number ID, limits request bodies to 128 KB, deduplicates provider message IDs and stores message text encrypted.

### Setup

1. In the [Meta for Developers dashboard](https://developers.facebook.com/apps/), create or select a business app with the WhatsApp product and complete the WhatsApp Business Account / phone-number setup.
2. Create a system-user access token scoped to the specific business assets. The connector checks the App ID, App Secret, token, WABA ID and Phone Number ID against Meta before saving anything.
3. In Megan, open **Account → Connections → WhatsApp Business** and enter the Meta App ID, 32-character hexadecimal App Secret, system-user access token, WABA ID and Phone Number ID. Select **Verify & connect**. Secrets are encrypted server-side and cleared from the form after submission.
4. Copy the generated callback URL and verify token into the Meta app's WhatsApp webhook configuration. Subscribe the app to the `messages` field. The callback endpoint verifies GET subscription challenges and checks `X-Hub-Signature-256` on POST events.
5. Send a test message to the connected WhatsApp Business number and load recent messages in Megan to verify inbound processing.

### Sending and customer safeguards

- A reply created in Megan is stored as `send_whatsapp_message` with `pending_approval`. The approval card displays the exact recipient and message body.
- Approval does not send anything. After approving, the user must press **Send approved reply** and confirm the browser prompt. The server atomically claims the approved action with a one-time lease before calling Meta.
- Free-form text is limited to a recent inbound customer-service conversation (24-hour window). Approved message templates outside that window are not implemented; Megan rejects those sends rather than bypassing the window.
- Exact STOP, UNSUBSCRIBE, QUIT, END or CANCEL inbound messages create a workspace opt-out record. START / UNSTOP removes that opt-out record. Opted-out recipients are blocked from sending.
- Rate limits are 5 outbound messages per recipient per hour and 30 per workspace per hour. The webhook body limit is 128 KB. Delivery statuses are updated from signed Meta callbacks.
- An uncertain network result is marked failed with an explicit unknown-delivery warning. Stale approved sends fail closed and are never automatically retried, to avoid duplicate customer messages.
- Disconnect removes the workspace's encrypted credentials and stored encrypted message history. Opt-out records are retained across disconnect/reconnect so previous STOP requests remain honoured. Other tenants' records are unaffected.

Megan does not support broadcast campaigns, bulk messaging, templates, WhatsApp groups, media sending or automatic send-on-approval in this release. Obtain and document customers' opt-in consent before business-initiated messaging, send only relevant expected messages, and promptly honor opt-outs. Review the current [WhatsApp Business Messaging Policy](https://business.facebook.com/business/learn/lessons/whatsapp-business-policy-compliance) and [WhatsApp Business Platform API documentation](https://developers.facebook.com/docs/whatsapp/cloud-api/).


## Pairing the Megan Windows companion

The optional Windows companion is a native executable that connects to the Megan Worker over HTTPS. It is deliberately limited to four application launches: Notepad, Calculator, File Explorer and Visual Studio Code (if `code` is available on PATH). It has no PowerShell, shell, arbitrary process, file, keyboard/mouse, software-installation or unattended-control capability.

1. Sign in to Megan using Google, then open **Connections → Windows companion**.
2. Enter a device name and generate a one-time pairing code. It expires after ten minutes and can be used only once.
3. Download and run `Megan-Windows-Companion.exe --pair` on the Windows computer. Paste the pairing code at the prompt. The returned device credential is stored using Windows DPAPI for the current user.
4. Keep the companion running when you want it to receive approved app launches. Revoke a paired device from Megan at any time to block future claims.
5. To launch an application, select it in the Windows companion card and send the request to the Approvals inbox. Megan will not claim the action until a workspace user approves it.

The server stores only a SHA-256 hash of each device credential. Device API routes require HTTPS and a valid bearer credential. Each app launch uses a one-time execution lease. Revoking a device prevents future claims; it cannot close an application that has already started. The initial unsigned executable may trigger Windows SmartScreen; do not disable security protections to bypass the warning.

The native companion is built and tested by the Windows desktop workflow. The executable is published in the dedicated Windows companion GitHub release when a main-branch build succeeds. Instructions and source are in `apps/windows-agent/README.md`.

## Cloudflare and model usage

The Worker source and deployment configuration live in `cloudflare/worker`. Production uses a dedicated Megan D1 database, a restricted Access app and the AI binding. No Melyqra Pay or iHotel resources are reused.

Workers AI inference is usage-billed. The configured model is `@cf/google/gemma-4-26b-a4b-it`; review Cloudflare's current usage and model pricing before increasing traffic. See [Workers AI bindings](https://developers.cloudflare.com/workers-ai/configuration/bindings/) and [the model catalogue](https://developers.cloudflare.com/workers-ai/models/).

## Tests

From `cloudflare/worker`:

```bash
npm ci
npm test
npm run check
```

## Deferred local/offline phase

The first secure Windows companion milestone is implemented for the four allowlisted application launches above. Broader local file access, keyboard/mouse automation, arbitrary shell commands, a local Ollama runtime and offline operation remain disabled.

## Project boundaries

Megan remains separate from Melyqra Pay and iHotel. Do not reuse their databases, secrets, payment integrations or deployments.


## Modular dashboard and account navigation

The authenticated dashboard is not a single monolithic HTML document. `apps/web/index.html` contains the shared application shell; independent view fragments live in `apps/web/views/` for overview, activity, scheduled research, connections, team workspace and memory. `app-bootstrap.js` loads those views and the feature modules in a controlled order. Shared styles remain in the stylesheet files, while each feature keeps its own JavaScript module.

The sidebar can be collapsed on desktop and opened on mobile. Its primary navigation is limited to Overview, Approvals and Team workspace. Activity log, Scheduled research, Connections & setup, and Memory are grouped under the Account profile menu. Direct dashboard routes such as `/app/activity`, `/app/schedules`, `/app/connections`, `/app/memory` and `/app/workspace` resolve through the same Google-authenticated application shell.

## Workspace teams and multi-tenant access

Each Google identity starts with a private personal workspace. Workspace owners can invite teammates from **Team workspace** in the dashboard and choose **Member** or **Viewer** access. Invitations are email-bound to the invited Google account, expire after seven days, can be revoked, and are stored as one-way token hashes. Megan currently creates a secure invitation link for the owner to share manually; automated invitation email delivery is not configured.

After accepting an invitation while signed in with the invited Google account, the user can switch workspaces from the workspace selector. Each workspace keeps its own tasks, conversations, memories, schedules, Google connections, AI provider credentials and usage counters. A user's session is bound to one active workspace membership at a time. Removing or suspending that membership blocks the session on its next request.

Invitations cannot grant owner or admin access. Only owners and admins can create or revoke invitations; invited users receive member or viewer access. Fine-grained per-feature permissions and member role editing are not yet exposed in the dashboard.

Migration `0009_workspace_invitations.sql` adds the invitation table and safe OAuth return-path storage so a recipient can sign in and still complete the invitation flow.

## Connecting external AI model providers

Megan can use Cloudflare Workers AI or a customer's own API key from OpenAI, Anthropic, Google Gemini, Groq or OpenRouter. Each key is verified server-side, encrypted with AES-256-GCM and stored against the active tenant in D1. The selected provider powers chat and tenant-scoped task preparation/scheduled research. The dashboard never stores the key in browser storage or returns it from an API.

In the Megan dashboard, open **Connections → Connect an AI model provider**, choose the provider, enter its API key and optional model ID, then choose **Verify & connect**. Megan checks the key against the provider's fixed API origin before saving it.

The supported providers and default models are:

| Provider | Default model |
| --- | --- |
| OpenAI | `gpt-4o-mini` |
| Anthropic | `claude-3-5-haiku-latest` |
| Google Gemini | `gemini-2.0-flash` |
| Groq | `llama-3.3-70b-versatile` |
| OpenRouter | `openai/gpt-4o-mini` |

The Worker requires `MEGAN_PROVIDER_ENCRYPTION_KEY` (a random 32-byte Base64URL secret); if not separately set, the existing `GOOGLE_TOKEN_ENCRYPTION_KEY` is used for the same AES-GCM vault. Keep the Workers AI binding available as a fallback. The authenticated `GET /api/ai/providers` endpoint reports the current tenant's connected providers and active model without exposing credentials. `POST /api/ai/providers` verifies and stores a tenant-owned key; `DELETE /api/ai/providers/:provider` disconnects it. Never put API keys in GitHub, Wrangler files, chat or ordinary Worker variables.

## AI usage guardrails

The Worker records tenant-scoped AI request counts and input/output character totals. The authenticated `GET /api/usage` endpoint powers the dashboard usage indicator. Default limits are 500 accepted AI requests per tenant per UTC day and 30 per tenant per minute. Set `MEGAN_AI_DAILY_REQUEST_LIMIT` and `MEGAN_AI_PER_MINUTE_LIMIT` as non-secret Worker variables to adjust them. Invalid or out-of-range values fall back to safe defaults. The dashboard's token figure is an estimate based on characters, not a provider billing meter. These controls do not yet implement multi-customer billing or a platform-wide aggregate budget.


## Durable preparation task recovery

Read-only research and draft-preparation actions are persisted in D1. Each execution claims a unique lease token, increments an attempt counter and only the lease holder may write the result. The five-minute scheduled Worker recovers actions left in `executing` for more than 15 minutes, then processes up to five queued preparation actions per tick. Transient failures are requeued for up to three attempts before becoming failed. This recovery applies only to the existing bounded research/draft-preparation task types; it does not enable external sends, purchases, bookings, account changes or arbitrary computer actions. Cloudflare Queues/Workflows and full dependency/cancellation semantics remain future work.
