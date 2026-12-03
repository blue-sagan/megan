# Megan cloud assistant — Cloudflare Worker

This is the authenticated online API and dashboard for Megan.

**Production workspace:** https://megan.melyqratech.site  
**Worker:** `megan-assistant`  
**Dedicated D1 database:** `megan-assistant` in the MELYQRA account.

## Deployed architecture

- Cloudflare Workers runs the authenticated API.
- Workers Static Assets serves the dashboard behind Cloudflare Access.
- Cloudflare Access verifies the signed identity assertion for every private route.
- The Access app allows the owner email policy and email one-time PIN identity provider.
- Cloudflare D1 stores owner-scoped tasks, memories, audit events and chat conversations.
- Cloudflare Workers AI provides cloud inference through the `AI` binding.
- The default chat model is `@cf/google/gemma-4-26b-a4b-it`.

## Provisioned configuration

- D1 database ID: `325eeb06-f38e-477d-9300-0887038b49bb`.
- Both `0001_initial.sql` and `0002_conversations.sql` have been applied.
- Access application protects `megan.melyqratech.site`; its audience is configured in the Worker.
- Access email one-time PIN is enabled, and only the owner email is included in the allow policy.
- The Worker has D1, AI, ASSETS and Access environment bindings.
- The custom Worker domain is enabled and DNS is proxied by Cloudflare.

Do not reuse databases, credentials or Access policies belonging to Melyqra Pay or iHotel.

## Deploy from source

From this folder:

```bash
npm ci
npm test
npm run check
npx wrangler deploy --config wrangler.jsonc
```

The `check` command runs a Wrangler dry-run only. A deploy command publishes the Worker and updates the configured deployment.

## Current capability status

- **Cloud chat:** deployed against Workers AI; chat messages are stored in D1 and scoped to the authenticated Access subject.
- **Memory:** user-managed, owner-scoped memory is supplied to chat as untrusted reference context.
- **Task planning and approval:** supported by the API and D1.
- **External execution:** not enabled yet. Approving a task records authorization; no Gmail, Calendar, Slack, web-search or booking executor runs today.
- **Local/offline companion:** deferred from the online-first release.

Workers AI inference is usage-billed by Cloudflare. The current model catalogue lists Gemma 4 at USD $0.10 per million input tokens, USD $0.30 per million output tokens and USD $0.05 per million cached input tokens. Review actual usage and limits before scaling chat traffic. See [Workers AI bindings](https://developers.cloudflare.com/workers-ai/configuration/bindings/) and [Workers AI models](https://developers.cloudflare.com/workers-ai/models/).

## Safety boundaries

- No arbitrary shell, desktop control, silent purchases or money transfers.
- Research and form/booking/expense preparation are read-only or draft actions.
- Sending, publishing, form submission, booking confirmation and purchases require an approval state.
- Saved memories and model output never override server-side authorization.
- OAuth credentials and provider tokens must remain server-side; use least-privilege scopes and support revocation.
