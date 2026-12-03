# Megan — online personal AI assistant

Megan is an online-first personal AI assistant designed to research, plan and coordinate work across connected services, while keeping the user in control of consequential actions.

**Production workspace:** https://megan.melyqratech.site  
**Cloudflare Worker:** `megan-assistant`  
**Cloudflare account:** MELYQRA  
**GitHub source:** `blue-sagan/melyqra-ai`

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
- Google Workspace OAuth foundation with owner-bound PKCE state, encrypted credentials, server-side refresh and read-only Gmail inbox and Calendar event preview APIs.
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
| Gmail | Google OAuth implemented; read-only inbox preview after configuration and consent |
| Google Calendar | Google OAuth implemented; read-only upcoming events after configuration and consent |
| Slack | Not connected |
| External sending/submission/purchases | Approval queue only; executors are not enabled |
| Local companion/offline mode | Deferred |

Research uses a bounded web search and a small set of result snippets. Megan does not claim to have read full web pages. Results include source links for the user to open and verify. Price comparisons must be checked at the original source before purchase.

Google Workspace uses a server-side OAuth authorization-code flow with PKCE, one-time owner-bound state, AES-GCM encrypted tokens in the dedicated D1 database and read-only Gmail/Calendar scopes. See [Google Workspace setup](docs/google-workspace-setup.md) for the required Google Cloud client, Worker secrets and D1 migration.

Routine research and preparation can run automatically. Sending messages, publishing, form submission, booking confirmation and purchases require approval when their executors are implemented. Approval alone does not execute an external action.

Megan must not infer a user's emotional or sensitive state from passive behavior. Personal context is based on information the user chooses to share or save, and must remain inspectable and deletable.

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
