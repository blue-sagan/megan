# Megan — online-first implementation roadmap

## Phase 1 — Online identity and conversation

- [x] Rebrand the browser dashboard and Worker as Megan.
- [x] Add Workers AI binding configuration.
- [x] Implement authenticated cloud chat with bounded conversation history.
- [x] Persist conversations and messages by authenticated owner in D1.
- [x] Supply user-managed memories as untrusted reference context.
- [x] Add policy tests for read-only preparation, approval-required actions and blocked operations.
- [ ] Create the dedicated Megan D1 database and apply both migrations.
- [ ] Configure Cloudflare Access for the chosen Megan hostname.
- [ ] Review Workers AI usage billing and limits.
- [ ] Deploy only after separate approval and test the protected cloud app end to end.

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

- Access identity verified on all private routes.
- D1 queries scoped to the authenticated owner.
- OAuth tokens and model/provider secrets remain server-side.
- External actions are re-authorized at execution time.
- Chat history and memory have clear retention and deletion behavior.
- Prompt-injection tests cover web pages, emails, documents and saved memories.
- All CI checks pass and deployment is separately approved.
