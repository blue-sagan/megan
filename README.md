# Megan — online personal AI assistant

Megan is an online-first personal AI assistant designed to research, plan and coordinate work across connected services, while keeping the user in control of consequential actions.

The current implementation is a Cloudflare-based online foundation. The local FastAPI, Ollama and Windows companion code remains in the repository for a later offline milestone; it is not the active product direction.

## Online architecture

- **Cloudflare Access** protects the private workspace and authenticates the owner.
- **Cloudflare Workers** hosts the authenticated API and policy checks.
- **Workers Static Assets** serves the dashboard.
- **Workers AI** provides online conversational inference through the `AI` binding.
- **D1** stores owner-scoped tasks, memories, chat history and audit events.
- **Connected services** (web research, Gmail, Google Calendar, Slack and others) will be added through explicit, revocable integrations.

## Current state

- Cloudflare Access JWT verification and protected dashboard assets are implemented.
- Task planning, default-deny policy, approvals, audit records and owner-scoped memory are implemented.
- Cloud chat now calls the Workers AI binding and persists conversation history in owner-scoped D1 tables.
- The dashboard is rebranded as Megan and describes the online-first product.
- Gmail, Calendar, Slack, live web research and external task execution are **not connected yet**. The queue currently records plans and approval states; it does not execute external workflows.
- Cloudflare resources have not been provisioned and the Worker has not been deployed.

## Capabilities and autonomy model

| Capability | Intended behavior | Current status |
|---|---|---|
| Autonomous workflows | Plan research, comparisons, forms, bookings and expense reports | Task planning and policy only |
| Proactive context | Use user-approved memory and explicitly connected activity | User-managed memory is available |
| Multi-system orchestration | Coordinate email, calendar, chat and web services | Connectors not connected |
| Cloud conversation | Secure online chat with persistent conversation history | Implemented; requires configured Cloudflare resources |
| External actions | Send, submit, book or purchase after review | Approval queue exists; executors not enabled |

Routine reading, research and preparation may be automated once the relevant connectors and workers exist. Sending messages, publishing, form submission, bookings and purchases must pause for explicit approval. Money transfers, arbitrary shell execution and destructive account actions remain blocked by default.

Megan must not infer a user's emotional or sensitive state from passive behavior. Personal context is based on information the user chooses to share or save, and must remain inspectable and deletable.

## Cloudflare setup

The Cloudflare Worker lives in `cloudflare/worker`. Before preview or deployment:

1. Create a new dedicated D1 database named `megan-assistant` in the Cloudflare account used for this project.
2. Apply `0001_initial.sql` and `0002_conversations.sql`.
3. Replace the placeholder D1 ID in `cloudflare/worker/wrangler.jsonc`.
4. Configure a Cloudflare Access application for the Megan hostname and set `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD`.
5. Confirm Workers AI availability and review usage billing before invoking chat.

No Cloudflare resources are created and no deployment is performed by this repository change. Workers AI is usage-billed; review [Workers AI bindings](https://developers.cloudflare.com/workers-ai/configuration/bindings/) and [the model catalog](https://developers.cloudflare.com/workers-ai/models/).

## Tests

Worker tests:

```bash
cd cloudflare/worker
npm ci
npm test
npm run check
```

The local Python tests can still be run using the existing Windows instructions, but local and offline features are deferred until the online product is established.

## Project boundaries

Megan remains separate from Melyqra Pay and iHotel. Do not reuse their databases, secrets, payment integrations or deployments.
