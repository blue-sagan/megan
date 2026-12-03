# Megan — online-first implementation roadmap

## Phase 1 — Cloud identity and conversation

- [x] Rebrand the dashboard and Worker as Megan.
- [x] Create and migrate the dedicated Megan D1 database.
- [x] Configure Workers AI and deploy cloud chat.
- [x] Persist bounded conversation history by authenticated owner.
- [x] Supply user-managed memories as untrusted reference context.
- [x] Configure Cloudflare Access email one-time PIN sign-in and owner-only policy.\n- [x] Deploy the branded canonical `/login` page and secure Access sign-out.\n- [ ] Add Google as an Access identity provider (requires owner-created Google OAuth client credentials).
- [x] Deploy the Worker and attach `megan.melyqratech.site`.
- [x] Bind D1, Workers AI, static assets and Access configuration.
- [x] Pass Worker tests and Wrangler dry-run in GitHub Actions.
- [ ] Complete owner browser sign-in and live chat acceptance test.

## Phase 2 — Online research and preparation

- [x] Add a server-side web-search connector for read-only research and price comparison.
- [x] Parse and validate source links; reject unsafe URL schemes and duplicate sources.
- [x] Supply bounded source snippets to Workers AI and instruct it not to invent facts or sources.
- [x] Save preparation results, failures and source links against the authenticated owner.
- [x] Keep preparation tasks distinct from external send/submit/purchase actions.
- [x] Add primary/backup model failover and owner-scoped daily/per-minute AI usage limits.
- [ ] Add stronger search anti-abuse controls, including destination restrictions and request-level budgets.
- [x] Add D1-backed lease-safe retries and stale recovery for bounded preparation tasks.\n- [ ] Add full task dependency graphs, cancellation, idempotency and Cloudflare Queues/Workflows.
- [ ] Add structured form evidence capture and user review.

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
- [ ] Travel booking integration; final booking confirmation requires approval.
- [ ] Expense systems integration; final submission requires approval.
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
