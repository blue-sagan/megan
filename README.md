# Megan — online personal AI assistant

Megan is an online-first personal AI assistant designed to research, plan and coordinate work across connected services, while keeping the user in control of consequential actions.

**Primary website and JARVIS workspace:** https://megan.melyqratech.site  \n**Branded sign-in page:** https://megan.melyqratech.site/login  
**Legacy landing URL:** https://megan-ai.pages.dev (permanent redirect to the primary domain)  
**Cloudflare Worker:** `megan-assistant`  
**Cloudflare account:** MELYQRA  
**GitHub source:** `blue-sagan/megan`

## Public website and command center

- `https://megan.melyqratech.site` is the authenticated JARVIS command center; `https://megan.melyqratech.site/login` is the branded public sign-in page.\n- The `/login` path is the only public Worker route and serves static HTML on GET/HEAD. The Worker continues to validate Cloudflare Access JWTs on the dashboard, API and static asset paths. A path-specific Access bypass applies only to `/login`.
- The former Cloudflare Pages landing URL permanently redirects to the primary domain, avoiding two competing entry points.
- The JARVIS dashboard combines Megan chat, task metrics, approvals, scheduled research, connections, memory and activity history in one responsive dark command-center interface.

## Live cloud foundation

- Cloudflare Access protects the workspace with email one-time PIN sign-in and an owner-only policy.
- Cloudflare Workers serves the authenticated API and Megan dashboard.
- Workers Static Assets serves the dashboard behind the Access boundary.
- Workers AI provides conversation and task-preparation inference through the `AI` binding.
- Dedicated D1 database `megan-assistant` stores owner-scoped tasks, memories, chat history and audit events.
- Both D1 migrations are applied.
- Custom hostname `megan.melyqratech.site` is attached to the Worker.

## Megan intelligence core

- A specialist-agent registry routes conversations to general, research, planning, engineering or analysis guidance.
- The authenticated `/api/agents` endpoint exposes the registry and explicitly reports that external tools are not enabled by agent selection.
- Chat and preparation inference use the configured `MEGAN_AI_MODEL`; an optional `MEGAN_AI_FALLBACK_MODEL` is attempted only if the primary model fails.
- Chat responses and prepared-task results report the selected specialist, actual model and whether fallback inference was used. Scheduled research uses the same model fallback policy.
- Agent routing is currently deterministic keyword-assisted prompt routing, not autonomous tool execution. No connector permissions are granted by selecting an agent.
- Production and Preview are configured with `@cf/mistralai/mistral-small-3.1-24b-instruct` as `MEGAN_AI_FALLBACK_MODEL`; Gemma 4 remains primary. Megan attempts Mistral only when primary inference fails, and reports the actual model and `fallback_used` status in chat/task responses. Both model IDs were smoke-tested against the connected Workers AI account.

## Current capabilities

- Authenticated cloud chat with owner-scoped conversation history.
- User-activated browser voice mode with the wake phrase “Hey Megan”, speech recognition and spoken replies (browser/language support varies; no always-on background microphone).
- Six fixed, server-validated assistant personalities: balanced, friendly, concise, professional, coach and creative.
- User-managed memory used as reference context in Megan's chat.
- Automatic read-only web research and price-comparison preparation using bounded search result snippets and source URLs.
- Automatic preparation drafts for forms, booking details, expense reports, customer replies and review summaries using supplied context.
- Preparation results and source links are saved with the task in D1 and shown in Recent activity.
- Unknown and destructive actions, shell execution, financial transfers and desktop control remain blocked.
- Sending, publishing, form submissions, booking confirmations and purchases remain approval-gated and are not executed because their connectors/executors are not connected.

## Voice mode and personalities

Voice recognition and speech synthesis run through browser Web Speech APIs. The user must click **Start voice** and grant microphone permission; Megan does not run an always-on background microphone. Wake phrase detection runs only while the user-initiated voice session is active. Speech recognition may be processed by the browser's selected speech service; continuous microphone audio is not uploaded to Megan's Cloudflare Worker. Browser, operating-system and installed-language support vary. The user can stop listening or stop spoken output at any time.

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
| Google Drive | Implemented: owner-scoped, metadata-only file listing with Google Drive `drive.metadata.readonly` scope; requires Drive API enablement, Worker OAuth secrets and user consent |
| GitHub, Cloudflare, Supabase, Outlook, WhatsApp | Not connected; provider-specific authorization and connector modules still to implement |
| Slack | Not connected |
| External sending/submission/purchases | Approval queue only; executors are not enabled |
| Windows companion/offline mode | Deferred |

Research uses a bounded web search and a small set of result snippets. Megan does not claim to have read full web pages. Results include source links for the user to open and verify. Price comparisons must be checked at the original source before purchase.

Routine research and preparation can run automatically. Sending messages, publishing, form submission, booking confirmation and purchases require approval when their executors are implemented. Approval alone does not execute an external action.

Megan must not infer a user's emotional or sensitive state from passive behavior. Personal context is based on information the user chooses to share or save, and must remain inspectable and deletable.

## Google Workspace connector setup

The Google connector supports OAuth 2.0 authorization-code flow with PKCE, owner-bound single-use state, read-only Gmail and Calendar scopes plus Google Drive metadata-only scope, encrypted refresh-token storage (AES-256-GCM), and explicit disconnect. Megan can list recent Gmail metadata/snippets, upcoming primary-calendar events, and Drive file metadata/links. Drive file contents are not downloaded or modified. It cannot send, delete, archive or modify email, and it cannot create or edit calendar events.

Before enabling it in production:

1. Create a Google OAuth 2.0 Web application client. Add `https://megan.melyqratech.site/api/integrations/google/callback` as an authorized redirect URI.
2. Configure the OAuth consent screen and add the intended account as a test user if the app is in Testing.
3. In Cloudflare, open **Workers & Pages → megan-assistant → Settings → Variables and Secrets**. Add these as encrypted Worker secrets (not plain-text variables):
   - `GOOGLE_CLIENT_ID` — the Web OAuth client ID from Google Cloud.
   - `GOOGLE_CLIENT_SECRET` — the matching Web OAuth client secret.
   - `GOOGLE_TOKEN_ENCRYPTION_KEY` — a cryptographically random 32-byte key encoded as Base64URL. Keep a secure backup; Megan cannot recover it if lost.
   Never put secret values in GitHub, Wrangler configuration, issue comments or ChatGPT.
4. In **D1 → megan-assistant → Console**, review and apply the SQL from `cloudflare/worker/migrations/0003_google_connections.sql`.
5. After the secrets and migration are configured, test Connect, Gmail preview, Calendar preview and Disconnect while signed in through Cloudflare Access. Feature-branch Preview builds use the isolated Preview D1 database and Cloudflare Access. Production releases are manually controlled; the feature-preview trigger has been restored to `npx wrangler preview` after the approved release.

The production D1 migrations `0001` through `0004` have been applied, including the additive Google OAuth tables. The Worker has been deployed to `https://megan.melyqratech.site` with its existing Cloudflare Access boundary and custom domain preserved. Google OAuth remains unavailable until the owner adds the three encrypted Worker secrets and completes Google authorization. The deployment does not make unconfigured connectors appear connected.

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


## Connecting external AI model providers

Megan can use Cloudflare Workers AI or a provider API key stored as a Cloudflare Worker secret. Supported API-key providers are OpenAI, Anthropic, Google Gemini, Groq and OpenRouter. API keys are read only by the Worker and are never sent to the dashboard or written to browser storage.

In Cloudflare Dashboard, open **Workers & Pages → megan-assistant → Settings → Variables and Secrets** and add the chosen provider key as an encrypted Secret:

| Provider | Secret name | Default model |
| --- | --- | --- |
| OpenAI | `MEGAN_OPENAI_API_KEY` | `gpt-4o-mini` |
| Anthropic | `MEGAN_ANTHROPIC_API_KEY` | `claude-3-5-haiku-latest` |
| Google Gemini | `MEGAN_GEMINI_API_KEY` | `gemini-2.0-flash` |
| Groq | `MEGAN_GROQ_API_KEY` | `llama-3.3-70b-versatile` |
| OpenRouter | `MEGAN_OPENROUTER_API_KEY` | `openai/gpt-4o-mini` |

Add a plain-text Worker variable named `MEGAN_AI_PROVIDER` with the value `openai`, `anthropic`, `gemini`, `groq`, `openrouter`, or `workers_ai` to choose the primary provider. Optional model overrides use `MEGAN_OPENAI_MODEL`, `MEGAN_ANTHROPIC_MODEL`, `MEGAN_GEMINI_MODEL`, `MEGAN_GROQ_MODEL`, or `MEGAN_OPENROUTER_MODEL`. Keep the existing Workers AI binding and fallback model configured: if an external provider fails, Megan falls back to the Cloudflare primary/backup models.

The authenticated `GET /api/ai/providers` endpoint reports which providers are configured without exposing keys. Never put API keys in GitHub source files, dashboard HTML, chat messages, or ordinary Worker variables; use encrypted Secrets.


## AI usage guardrails

The Worker records owner-scoped AI request counts and input/output character totals in additive D1 tables. The authenticated `GET /api/usage` endpoint powers the dashboard usage indicator. Default limits are 500 accepted AI requests per owner per UTC day and 30 per owner per minute. Set `MEGAN_AI_DAILY_REQUEST_LIMIT` and `MEGAN_AI_PER_MINUTE_LIMIT` as non-secret Worker variables to adjust them. Invalid or out-of-range values fall back to safe defaults. The dashboard's token figure is an estimate based on characters, not a provider billing meter. These controls do not yet implement multi-customer billing or a platform-wide aggregate budget.


## Durable preparation task recovery

Read-only research and draft-preparation actions are persisted in D1. Each execution claims a unique lease token, increments an attempt counter and only the lease holder may write the result. The five-minute scheduled Worker recovers actions left in `executing` for more than 15 minutes, then processes up to five queued preparation actions per tick. Transient failures are requeued for up to three attempts before becoming failed. This recovery applies only to the existing bounded research/draft-preparation task types; it does not enable external sends, purchases, bookings, account changes or arbitrary computer actions. Cloudflare Queues/Workflows and full dependency/cancellation semantics remain future work.
