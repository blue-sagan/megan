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
- Browser-based voice mode with the wake phrase “Hey Megan”, speech-to-text, spoken replies, selectable language/locale and a stop-speaking control (requires microphone permission, HTTPS and browser speech API support).
- Six safe, built-in assistant personalities: balanced, friendly, concise, professional, coach and creative.
- Allowlisted specialist model choices for general chat, reasoning, coding and multilingual responses. The default remains the configured Gemma model; Workers AI usage may be billable.
- User-managed memory used as reference context in Megan's chat.
- Automatic read-only web research and price-comparison preparation using bounded search result snippets and source URLs.
- Automatic preparation drafts for forms, booking details, expense reports, customer replies and review summaries using supplied context.
- Preparation results and source links are saved with the task in D1 and shown in Recent activity.
- Unknown and destructive actions, shell execution, financial transfers and desktop control remain blocked.
- Sending, publishing, form submissions, booking confirmations and purchases remain approval-gated and are not executed because their connectors/executors are not connected.

## Voice mode and personalities

Voice recognition and speech synthesis run in the user's browser using its Web Speech APIs; Megan's cloud Worker does not receive continuous microphone audio. The user must explicitly start listening and grant microphone permission. Browser, operating-system and installed-language support vary. Wake phrase detection runs while the voice session is active; it is not an always-on background microphone service. The user can stop listening or stop spoken output at any time.

Personality selection is a fixed allowlist applied to the system prompt. User-provided personality strings cannot replace Megan's safety instructions.

## Connected-service status

| Capability | Current status |
|---|---|
| Web research | Available for read-only research task workflows |
| Price comparisons | Available using search snippets; verify prices at the linked source |
| Form preparation | Draft only, using information provided by the user |
| Booking preparation | Draft only; no reservation or payment is made |
| Expense report preparation | Draft only; no submission is made |
| Gmail | Not connected |
| Google Calendar | Not connected |
| Slack | Not connected |
| External sending/submission/purchases | Approval queue only; executors are not enabled |
| Local companion/offline mode | Deferred |

Research uses a bounded web search and a small set of result snippets. Megan does not claim to have read full web pages. Results include source links for the user to open and verify. Price comparisons must be checked at the original source before purchase.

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
