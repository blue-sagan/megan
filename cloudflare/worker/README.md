# Megan cloud assistant — Cloudflare Worker

This is the authenticated online API and dashboard for Megan. The repository is still named `melyqra-ai`; the product branding and Cloudflare Worker service name are Megan.

## Online-first architecture

- Cloudflare Workers runs the authenticated API.
- Workers Static Assets serves the dashboard behind Cloudflare Access.
- Cloudflare Access verifies the signed identity assertion for every private route.
- Cloudflare D1 stores owner-scoped tasks, memories, audit events and chat conversations.
- Cloudflare Workers AI provides cloud inference through the `AI` binding.
- The default chat model is `@cf/google/gemma-4-26b-a4b-it`; change `MEGAN_AI_MODEL` in `wrangler.jsonc` to select another supported model.

## Required configuration before preview or deployment

1. Create a new, dedicated D1 database named `megan-assistant` in the Cloudflare account for this project. Do not reuse a database belonging to Melyqra Pay or iHotel.
2. Apply migrations `0001_initial.sql` and `0002_conversations.sql` to that database.
3. Replace the placeholder `database_id` in `wrangler.jsonc` with the real ID of the new database.
4. Create a Cloudflare Access self-hosted application for the selected Megan hostname. Restrict the policy to the intended owner.
5. Configure `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` as Worker environment variables. For local Worker development, use the ignored `.dev.vars` file based on `.dev.vars.example`.
6. Confirm Workers AI is available to the Cloudflare account. The Worker uses the `AI` binding from Wrangler.

The Worker fails closed if Access configuration is missing or invalid. No database, Access application, domain route or deployment is created by this repository change.

## Install and verify

From this folder:

```bash
npm ci
npm test
npm run check
```

The check command builds a Wrangler dry-run only. It does not deploy.

## Current capability status

- **Cloud chat:** implemented against the Workers AI binding; chat messages are stored in D1 and scoped to the authenticated Access subject.
- **Memory:** user-managed, owner-scoped memory is supplied to chat as untrusted reference context.
- **Task planning and approval:** supported by the API and D1.
- **External execution:** not enabled yet. Approving a task records authorization; no Gmail, Calendar, Slack, web-search or booking executor runs today.
- **Local/offline companion:** deferred from the online-first release.

Workers AI inference is usage-billed by Cloudflare. Do not deploy or invoke it until the account's billing and usage limits are understood. See [Workers AI bindings](https://developers.cloudflare.com/workers-ai/configuration/bindings/) and [Workers AI models](https://developers.cloudflare.com/workers-ai/models/).

## Safety boundaries

- No arbitrary shell, desktop control, silent purchases or money transfers.
- Research and form/booking/expense preparation are read-only or draft actions.
- Sending, publishing, form submission, booking confirmation and purchases require an approval state.
- Saved memories and model output never override server-side authorization.
- OAuth credentials and provider tokens must remain server-side; use least-privilege scopes and support revocation.
