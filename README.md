# Megan — online personal AI assistant

Megan is an online-first personal AI assistant designed to research, plan and coordinate work across connected services, while keeping the user in control of consequential actions.

**Production workspace:** https://megan.melyqratech.site  
**Cloudflare Worker:** `megan-assistant`  
**Cloudflare account:** MELYQRA  
**GitHub source:** `blue-sagan/megan`

## Live cloud foundation

- Cloudflare Access protects the workspace with email one-time PIN sign-in and an owner-only policy.
- Cloudflare Workers serves the authenticated API and Megan dashboard.
- Workers Static Assets serves the dashboard behind the Access boundary.
- Workers AI provides conversation and task-preparation inference through the `AI` binding.
- Dedicated D1 database `megan-assistant` stores owner-scoped tasks, memories, chat history and audit events.
- Both D1 migrations are applied.
- Custom hostname `megan.melyqratech.site` is attached to the Worker.

## Current capabilities

- Authenticated cloud chat with owner-scoped conversation history.
- User-managed memory used as reference context in Megan's chat.
- Automatic read-only web research and price-comparison preparation using bounded search result snippets and source URLs.
- Automatic preparation drafts for forms, booking details, expense reports, customer replies and review summaries using supplied context.
- Preparation results and source links are saved with the task in D1 and shown in Recent activity.
- Unknown and destructive actions, shell execution, financial transfers and desktop control remain blocked.
- Sending, publishing, form submissions, booking confirmations and purchases remain approval-gated and are not executed because their connectors/executors are not connected.

## Connected-service status

| Capability | Current status |
|---|---|
| Web research | Available for read-only research task workflows |
| Price comparisons | Available using search snippets; verify prices at the linked source |
| Form preparation | Draft only, using information provided by the user |
| Booking preparation | Draft only; no reservation or payment is made |
| Expense report preparation | Draft only; no submission is made |
| Gmail | Google OAuth read-only connector implemented; requires Google credentials and D1 migration |
| Google Calendar | Google OAuth read-only connector implemented; requires Google credentials and D1 migration |
| Slack | Not connected |
| External sending/submission/purchases | Approval queue only; executors are not enabled |
| Local companion/offline mode | Deferred |

Research uses a bounded web search and a small set of result snippets. Megan does not claim to have read full web pages. Results include source links for the user to open and verify. Price comparisons must be checked at the original source before purchase.

Routine research and preparation can run automatically. Sending messages, publishing, form submission, booking confirmation and purchases require approval when their executors are implemented. Approval alone does not execute an external action.

Megan must not infer a user's emotional or sensitive state from passive behavior. Personal context is based on information the user chooses to share or save, and must remain inspectable and deletable.

## Google Workspace connector setup

The Google connector supports OAuth 2.0 authorization-code flow with PKCE, owner-bound single-use state, read-only Gmail and Calendar scopes, encrypted refresh-token storage (AES-256-GCM), and explicit disconnect. Megan can list recent Gmail metadata/snippets and upcoming primary-calendar events. It cannot send, delete, archive or modify email, and it cannot create or edit calendar events.

Before enabling it in production:

1. Create a Google OAuth 2.0 Web application client. Add `https://megan.melyqratech.site/api/integrations/google/callback` as an authorized redirect URI.
2. Configure the OAuth consent screen and add the intended account as a test user if the app is in Testing.
3. Set Worker secrets `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_TOKEN_ENCRYPTION_KEY`. Generate a base64url-encoded 32-byte key in PowerShell (keep it private):

   ```powershell
   $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
   $bytes = New-Object byte[] 32
   $rng.GetBytes($bytes)
   $key = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
   $key | Set-Clipboard
   ```

   From `cloudflare/worker`, run `npx wrangler secret put GOOGLE_CLIENT_ID`, `npx wrangler secret put GOOGLE_CLIENT_SECRET`, and `npx wrangler secret put GOOGLE_TOKEN_ENCRYPTION_KEY`; paste each value only at the secure terminal prompt. Never commit secrets or put them in `wrangler.jsonc`.
4. Review and apply `0003_google_connections.sql` to the dedicated `megan-assistant` D1 database.
5. Deploy the Worker and test Connect, Gmail preview, Calendar preview and Disconnect while signed in through Cloudflare Access.

The D1 migration and Worker deployment have deliberately not been applied by this change. The Google credentials and encryption key are not available in the repository, and production should not be changed until those secrets and the migration are configured.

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

The Windows companion, local Ollama runtime, PC control, offline buffering and local file access remain deferred until the online product is established.

## Project boundaries

Megan remains separate from Melyqra Pay and iHotel. Do not reuse their databases, secrets, payment integrations or deployments.
