# Megan cloud assistant — Cloudflare Worker

This is the authenticated online API and dashboard for Megan.

The Worker maps `/` and `/landing` to `landing.html`, and authenticated `/app` to `index.html`. Keep `assets.html_handling` set to `none` in `wrangler.jsonc`: Cloudflare's default HTML canonicalization redirects those file paths, causing a `/landing` redirect loop and redirecting the dashboard away from `/app`. The asset-routing integration test exercises these paths against Cloudflare's local asset runtime.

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
- The default model is `@cf/google/gemma-4-26b-a4b-it`.

## Provisioned configuration

- D1 database ID: `325eeb06-f38e-477d-9300-0887038b49bb`.
- Both `0001_initial.sql` and `0002_conversations.sql` have been applied.
- Access application protects `megan.melyqratech.site`; its audience is configured in the Worker.
- Access email one-time PIN is enabled, and only the owner email is included in the allow policy.
- The Worker has D1, AI, ASSETS and Access environment bindings.
- The custom Worker domain is enabled and DNS is proxied by Cloudflare.

Do not reuse databases, credentials or Access policies belonging to Melyqra Pay or iHotel.

## Current capability status

- **Cloud chat:** deployed against Workers AI; chat messages are stored in D1 and scoped to the authenticated Access subject.
- **Memory:** user-managed, owner-scoped memory is supplied to chat as untrusted reference context.
- **Read-only research and price comparison:** automatically executes bounded DuckDuckGo search and AI summarization, storing source links and result text in D1.
- **Draft preparation:** forms, booking details, expense reports, review summaries and replies can be prepared from supplied context only.
- **External execution:** not enabled. Sending, publishing, form submission, booking confirmation and purchases remain approval-gated and have no executor.
- **Gmail, Calendar and Slack:** not connected.
- **Local/offline companion:** deferred from the online-first release.

Research uses snippets rather than fetching full pages. Open the source links in the task result to verify details, particularly prices and availability. No form is submitted, booking confirmed or money paid by a preparation task.

Workers AI inference is usage-billed by Cloudflare. Review actual usage and limits before scaling chat traffic. See [Workers AI bindings](https://developers.cloudflare.com/workers-ai/configuration/bindings/) and [Workers AI models](https://developers.cloudflare.com/workers-ai/models/).

## Safety boundaries

- No arbitrary shell, desktop control, silent purchases or money transfers.
- Research and form/booking/expense preparation are read-only or draft actions.
- Sending, publishing, form submission, booking confirmation and purchases require an approval state.
- Saved memories and model output never override server-side authorization.
- OAuth credentials and provider tokens must remain server-side; use least-privilege scopes and support revocation.

## GitHub read-only connector (preview)

The GitHub connector is implemented in the Worker and dashboard on the `feat/github-readonly-connector` branch. It is not active in production until a GitHub token is configured and the change is reviewed and deployed.

Configure `GITHUB_TOKEN` as a **Cloudflare Worker Secret** (never a plain-text variable, browser setting or repository file). Use a fine-grained personal access token restricted to the repositories Megan should inspect, with only these repository permissions:

- Metadata: Read-only
- Contents: Read-only
- Issues: Read-only
- Pull requests: Read-only

The connector exposes authenticated GET-only endpoints for repository metadata, open issues and open pull requests. Results are capped at 20 items per request. It does not create issues, edit files, push commits, merge pull requests, change settings or deploy Workers. The token is never returned to the browser, and provider error bodies are not forwarded to the dashboard.

Once the feature is reviewed, merged and deployed, the Connections card will report whether the server-side token is configured and allow the owner to browse repositories, issues and pull requests.

## Cloudflare read-only connector (preview)

The Cloudflare connector is implemented in the Worker and Connections dashboard on the same feature branch. It is inactive until its account ID and API token are configured.

Configure:
- `CLOUDFLARE_ACCOUNT_ID` as a plain-text Worker variable.
- `CLOUDFLARE_API_TOKEN` as a Cloudflare Worker Secret.

Use a dedicated Cloudflare API token scoped to the single Megan account, with only Workers Scripts Read and Workers Scripts Deployments Read permissions. Do not use a Global API Key. The connector only lists Worker metadata and deployment history. It cannot edit Worker settings, upload scripts, change routes, create deployments, or manage DNS.

The API token remains server-side. The dashboard displays setup-required until both values are configured. No production binding or secret is added by this code change.
