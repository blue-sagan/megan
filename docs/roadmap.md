# Melyqra AI implementation roadmap

## Milestone 1 — Local command centre and safety foundation (included)
- Responsive browser dashboard served locally.
- SQLite persistence and audit history.
- Default-deny action classifier.
- Approval inbox for external or modifying tasks.
- Windows companion with an app-launch allowlist only.
- Unit tests for permission and state-transition behavior.

## Milestone 2 — Authenticated cloud workspace
- Create a separate Supabase project for Melyqra AI (do not reuse the payment gateway's database).
- Apply the SQL migration and verify row-level security with two test users.
- Move frontend to Netlify static hosting and use Supabase Auth.
- Replace local action storage with tenant/user-scoped Postgres rows and Realtime subscriptions.
- Have each Windows companion initiate outbound authenticated connections; never expose a local machine port.

## Milestone 3 — Conversational brain and memory
- Add a model adapter with local Ollama as the default zero-API-cost route.
- Provide a chat interface, short-term session context and user-controlled long-term memory.
- Add specialist tools for research, planning, coding support, writing and review analysis.
- Use structured tool schemas and action policy checks; the model never receives unrestricted shell access.

## Milestone 4 — Browser and desktop skills
- Start with Playwright in a dedicated browser profile for websites and web apps.
- Add screenshot-based desktop operation only behind a per-action permission check.
- Add safe file tools limited to user-selected project folders.
- Add coding tools: GitHub read access, branch/patch workflow, tests and user-approved commits/deployments.

## Milestone 5 — Official business integrations
- Meta WhatsApp Cloud API, Instagram Messaging and Facebook Pages after app setup, permissions and review where required.
- Google Business Profile review listing/replies for verified locations and approved OAuth scopes.
- Email connectors with least-privilege OAuth scopes.
- Draft-first operation; sending/publishing/review replies require approval by default.

## Milestone 6 — Reliability and autonomy
- Scheduled jobs, retries, idempotency, dead-letter queue and alerts.
- Connector health dashboard, audit exports and per-skill permission settings.
- Red-team prompt-injection tests using hostile message/review/page content.
- Backups, data-retention controls, secret rotation and incident recovery.

## Exit criteria for production

- Supabase Auth is enabled and every table has tested RLS policies.
- No privileged server key is present in browser assets or desktop logs.
- All public write operations require a verified user identity and policy decision.
- Every external action is approval-gated and idempotent.
- Connector permissions, message windows, API costs and provider review requirements are verified for each account before activation.
- Automated tests and an end-to-end test pass in staging before deployment.
