# Megan — online-first implementation roadmap

## Phase 1 — Cloud identity and conversation

- [x] Rebrand the dashboard and Worker as Megan.
- [x] Create the dedicated D1 database in the MELYQRA account.
- [x] Apply the actions, memories and audit migration.
- [x] Apply the conversation and chat-history migration.
- [x] Configure Workers AI and deploy cloud chat.
- [x] Persist bounded conversation history by authenticated owner.
- [x] Supply user-managed memories as untrusted reference context.
- [x] Configure Cloudflare Access for `megan.melyqratech.site`.
- [x] Enable email one-time PIN sign-in and owner-only Access policy.
- [x] Deploy the Worker and attach the custom hostname.
- [x] Bind D1, Workers AI, static assets and Access configuration.
- [x] Pass Worker tests and Wrangler dry-run in GitHub Actions.
- [ ] Complete owner browser sign-in and live chat acceptance test.

## Phase 2 — Online research and task execution

- [ ] Add a server-side web search/retrieval connector with source URLs and citations.
- [ ] Add durable task orchestration, retries, cancellation and idempotency.
- [ ] Execute read-only research and price-comparison workflows.
- [ ] Add structured form preparation and evidence capture.
- [ ] Add an execution-time approval check; approving a task must not bypass current policy or connector permissions.
- [ ] Verify task completion from provider responses before marking tasks completed.

## Phase 3 — Connected services

- [ ] Gmail: least-privilege read/draft scopes first; send scope separately gated.
- [ ] Google Calendar: availability/read access first; creating or changing events requires approval.
- [ ] Slack: read/search and draft first; send/post requires approval.
- [ ] Add per-connector connection status, scope visibility, disconnect and token revocation.
- [ ] Keep provider secrets and OAuth refresh tokens server-side.

## Phase 4 — Personal context and proactive assistance

- [x] User-managed memory with inspect/delete controls.
- [ ] User-configurable daily/weekly briefings and reminders.
- [ ] Use only explicitly authorized connected data.
- [ ] Add retention, export and deletion controls.
- [ ] Never infer emotional or sensitive traits from passive activity.

## Phase 5 — Reliable autonomous workflows

- [ ] Research-to-decision workflows with source tracking.
- [ ] Travel planning and booking preparation; final booking confirmation requires approval.
- [ ] Expense report preparation and submission; final submission requires approval.
- [ ] Multi-system workflows across email, calendar and approved messaging channels.
- [ ] Execution receipts, audit exports, error recovery and notifications.

## Deferred — Local and offline assistant

The Windows companion, local Ollama runtime, PC control, offline buffering and local file access are intentionally deferred until the online product is established. Do not expose local services publicly or add arbitrary shell execution.

## Production exit criteria

- [x] Access identity verified by the Worker on private routes.
- [x] D1 queries scoped to the authenticated owner.
- [x] OAuth/model/provider secrets kept out of browser assets.
- [x] Production Worker, D1, Access and custom hostname provisioned.
- [ ] Live owner sign-in and chat acceptance test.
- [ ] External actions re-authorized at execution time when connectors launch.
- [ ] Chat history and memory have clear retention and deletion behavior.
- [ ] Prompt-injection tests cover web pages, emails, documents and saved memories.
