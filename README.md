# Megan — online personal AI assistant

Megan is an online-first personal AI assistant designed to research, plan and coordinate work across connected services, while keeping the user in control of consequential actions.

**Production workspace:** https://megan.melyqratech.site  
**Cloudflare Worker:** `megan-assistant`  
**Cloudflare account:** MELYQRA  
**GitHub source:** `blue-sagan/melyqra-ai`

## Live cloud foundation

- Cloudflare Access protects the workspace. Email one-time PIN is enabled, with an owner-only policy.
- Cloudflare Workers serves the authenticated API and Megan dashboard.
- Workers Static Assets serves the dashboard behind the Access boundary.
- Workers AI provides online conversational inference through the `AI` binding, using `@cf/google/gemma-4-26b-a4b-it`.
- Dedicated D1 database `megan-assistant` stores owner-scoped tasks, memories, chat history and audit events.
- Both D1 migrations have been applied to the dedicated database.
- The custom hostname `megan.melyqratech.site` is attached to the Megan Worker.

## Current implementation status

- Cloudflare Access JWT verification and protected dashboard assets are deployed.
- Task planning, default-deny policy, approval states, audit records and owner-scoped memory are available.
- Cloud chat calls Workers AI and persists conversation history in owner-scoped D1 tables.
- The dashboard is rebranded as Megan and presents the online-first workflows and connector status.
- The live Worker has D1, Workers AI, static assets, Access team domain and Access audience bindings.
- GitHub Actions have passed the Worker and Python test workflows; the Worker build dry-run succeeded before deployment.

## Capability status

| Capability | Current status |
|---|---|
| Cloud conversation | Deployed; requires owner sign-in |
| Conversation history | Owner-scoped D1 storage deployed |
| Personal memory | User-managed read, save and delete endpoints deployed |
| Task planning | Research, comparisons, form/booking/expense preparation can be queued |
| Approval controls | Sending, publishing, form submission, bookings and purchases require approval |
| Gmail, Google Calendar, Slack | Not connected |
| Live web research | Connector not connected |
| External task execution | Not enabled; approval changes status only |
| Local companion and offline mode | Deferred |

Routine reading, research and preparation are intended to run automatically when the relevant connector and executor exist. The current queue records plans and approval decisions; it does not yet execute external workflows. Sending messages, publishing, form submission, bookings and purchases must pause for approval when their executors are implemented. Money transfers, arbitrary shell execution and destructive account actions remain blocked by default.

Megan must not infer a user's emotional or sensitive state from passive behavior. Personal context is based on information the user chooses to share or save, and must remain inspectable and deletable.

## Cloudflare configuration

The Worker source and deployment configuration live in `cloudflare/worker`. The configured D1 database ID is stored in `cloudflare/worker/wrangler.jsonc`. The production Worker uses a separate database from Melyqra Pay and iHotel.

Workers AI model inference is usage-billed. The model catalogue lists `@cf/google/gemma-4-26b-a4b-it` at USD $0.10 per million input tokens, USD $0.30 per million output tokens and USD $0.05 per million cached input tokens. Review current Cloudflare usage before scaling production chat traffic. See [Workers AI bindings](https://developers.cloudflare.com/workers-ai/configuration/bindings/) and [the model catalogue](https://developers.cloudflare.com/workers-ai/models/).

## Tests

From `cloudflare/worker`:

```bash
npm ci
npm test
npm run check
```

The local Python API and Windows companion remain in the repository for a later offline milestone. They are not the active production deployment.

## Project boundaries

Megan remains separate from Melyqra Pay and iHotel. Do not reuse their databases, secrets, payment integrations or deployments.
