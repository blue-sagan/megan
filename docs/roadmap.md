# Melyqra AI — implementation roadmap

## Milestone 1 — Local command centre
Status: local prototype is checked in; the existing test suite has previously passed in local development.

- Browser dashboard and FastAPI service.
- SQLite actions, approvals, audit history and memory.
- Default-deny action classifier.
- Restricted Windows companion.
- Local Ollama chat.

## Milestone 2 — Cloudflare foundation
Status: Worker foundation scaffolded and CI-tested; Cloudflare resources not provisioned and nothing deployed.

- [x] Worker API skeleton with same-origin mutation checks.
- [x] Cloudflare Access JWT verification scaffold and protected static assets.
- [x] Owner-scoped D1 schema for actions, memories and audit events.
- [x] Default-deny action classification shared with the current local policy.
- [ ] Create a dedicated D1 database in the MELYQRA account and apply the migration.
- [ ] Create and restrict the Cloudflare Access application for the selected Melyqra AI hostname.
- [ ] Configure the Access team domain and audience in Worker environment settings.
- [ ] Implement the authenticated Windows companion bridge and cloud chat request flow.
- [ ] Validate all database operations against D1 local/staging before production.
- [ ] Deploy only after explicit approval.
- Retain local SQLite until the cloud implementation has been tested and approved.

## Milestone 3 — Reliable conversational assistant

- Make the Ollama endpoint and model configurable.
- Handle malformed, empty, timed-out and unavailable model responses clearly.
- Preserve user-controlled memory and conversation history.
- Separate trusted system policy from untrusted user and memory content.
- Add bounded tools for research, planning, writing and coding support.
- Use structured tool inputs and server-side policy checks.

## Milestone 4 — Secure Windows companion

- Register and revoke companion devices.
- Add authenticated outbound polling or streaming.
- Verify action authorization at claim and execution time.
- Add heartbeat, retries, offline recovery and cancellation.
- Preserve local execution allowlists and user visibility.

## Milestone 5 — Browser and developer skills

- Use a dedicated browser profile for automation.
- Add safe file tools scoped to user-selected directories.
- Add GitHub read, branch, patch and test workflows.
- Require explicit approval for external writes, commits and deployments.

## Milestone 6 — Official integrations

- Add official messaging, social, email and business APIs only after reviewing scopes, provider requirements and cost.
- Default to drafts.
- Require approval for sending, publishing and customer-facing replies.

## Milestone 7 — Production readiness

- Add idempotency, retries, alerting and dead-letter handling.
- Add connector health, permission controls and audit exports.
- Test prompt-injection resistance and action authorization.
- Add backups, retention, secret rotation and incident recovery.

## Production exit criteria

- Verified identity and workspace authorization on all private APIs.
- Database access isolated by user/workspace.
- No privileged credentials in client assets or logs.
- Approval enforced again at execution time.
- Companion uses authenticated outbound communication only.
- Automated tests and end-to-end staging checks pass.
- Deployment occurs only after explicit approval.
