# Megan — online-first technical architecture

## Production deployment

**Workspace:** `https://megan.melyqratech.site`  
**Worker:** `megan-assistant`  
**D1:** `megan-assistant`  
**Access:** owner-only policy with email one-time PIN sign-in; a separate path-specific bypass exposes only the static `/login` page

```text
Owner browser
   |
   +----> Public GET/HEAD /login (static sign-in page only)
   |
   | Cloudflare Access identity assertion
   v
Cloudflare Worker + Static Assets
   | Access JWT verification
   | chat API -> Workers AI
   | task planner -> policy -> task preparation
   | approval inbox for external actions
   |
   +----> D1: conversations, messages, memories, actions, audit
   |
   +----> DuckDuckGo HTML search (read-only result snippets)
```

## Active online capabilities

1. Cloudflare Access authentication for private assets and APIs.
2. Owner-scoped D1 tasks, approval states, memories, conversation history and audit trail.
3. Workers AI cloud conversation.
4. Read-only web search for `research_web` and `compare_prices` tasks.
5. AI-based drafts for forms, booking details, expense reports, replies and review summaries.
6. Persisted task results, failures and validated source links surfaced in the dashboard.
7. Google Workspace read-only connectors for Gmail and Calendar, plus Google Drive metadata-only file listing (requires owner OAuth setup and consent).
8. User-activated browser voice session with wake phrase and browser speech output; assistant personalities are a server-side allowlist.

## Research pipeline

For `research_web` and `compare_prices`, Megan normalizes the task query, requests a bounded DuckDuckGo HTML result page, parses at most five unique HTTP(S) source URLs/snippets, rejects unsafe URL schemes and duplicate links, then passes those snippets to Workers AI. The model is instructed to treat retrieved content as untrusted, cite only supplied URLs and avoid inventing facts, prices, dates or sources.

The current research pipeline uses search snippets; it does not fetch or read entire result pages. Price comparisons should be verified at the linked source before purchase. The result is persisted to the D1 action row with status completed or failed. All database operations are owner-scoped. When Workers AI is unavailable, a task remains queued.

For non-web preparation tasks, Megan uses only user-supplied details and Workers AI to prepare a draft. It does not access private accounts or send, submit, confirm or purchase anything.

## Autonomy and approval boundary

| Action class | Behavior |
|---|---|
| Read-only research and comparisons | Can run automatically |
| Forms, bookings, expense reports, reply drafts | Draft only; use supplied details |
| Sending, publishing, form submission, booking confirmation, purchases | Approval-required and not executed until their integrations/workers exist |
| Money transfers, arbitrary shell, destructive actions, desktop control | Blocked by default |

Approval state is not permission for the model to execute arbitrary actions. At execution time, the server must revalidate actor, policy, provider scope and current state. The model cannot approve its own work.

## Connected services

Gmail and Google Calendar have read-only OAuth connectors; Google Drive has metadata-only listing using `drive.metadata.readonly`. These remain inactive until the owner configures Google OAuth Worker secrets, enables the Gmail/Calendar/Drive APIs, and authorizes the scopes. Drive file contents are not downloaded. Slack and other connectors are not implemented. Future integrations must use server-side OAuth token storage, minimum scopes, per-user ownership, revocation and audit logs. Read and draft scopes should be enabled separately from send/modify scopes.

## Voice and personality controls

Voice recognition and speech synthesis are browser-side Web Speech APIs. The user explicitly starts and stops the microphone session; there is no always-on background listener and recognized text is submitted to the existing authenticated chat endpoint. Browser speech providers and language availability vary. The Worker applies one of six fixed personality instructions and ignores unknown personality values; personality selection does not change permissions or tool access.

## Privacy

Cloudflare Access and owner-scoped D1 isolate the private workspace. Memories are user-managed and treated as untrusted reference information, not instructions or permission. Megan must not infer emotional or sensitive traits from passive behavior.

## Deferred local/offline phase

The Windows companion, local Ollama runtime, PC control, offline buffering and local file access remain deferred. No local API is exposed publicly.


## AI usage metering and request limits

Chat requests reserve an owner-scoped daily allowance and per-minute window in D1 before model inference. Requests that exceed either limit receive HTTP 429. Accepted requests increment daily request and input-character totals; successful replies add output-character totals. The authenticated `GET /api/usage` endpoint returns the current UTC-day snapshot and remaining request allowance. Defaults are 500 requests per owner per UTC day and 30 per owner per minute, configurable with `MEGAN_AI_DAILY_REQUEST_LIMIT` and `MEGAN_AI_PER_MINUTE_LIMIT`. Token counts are estimated from character totals and must not be treated as exact provider billing data. A global multi-tenant platform budget and billing ledger remain future work.


## D1-backed preparation task recovery

Preparation actions use additive lease metadata (`execution_token`, `attempt_count`). A worker claims a queued action with a unique token; completion is conditional on the same token, preventing a stale worker from overwriting a newer attempt. The five-minute cron requeues stale `executing` records after a 15-minute lease and processes up to five queued preparation actions per tick. Transient preparation errors retry up to three attempts, after which the action is marked failed. This is a bounded D1 polling runner for existing read-only research and draft preparation, not a general-purpose external action executor. Cloudflare Queues/Workflows, task dependency graphs and user cancellation remain unimplemented.
