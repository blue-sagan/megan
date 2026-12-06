# Megan Cloud Worker

This Worker serves Megan's public landing page, Google-authenticated application, tenant-scoped APIs and dashboard assets.

**Product:** https://megan.melyqratech.site  
**Worker:** megan-assistant  
**D1:** megan-assistant

## Architecture

- Google OAuth 2.0 sign-in with PKCE verifies the user's identity. First sign-in creates a personal workspace.
- D1 stores users, tenants and memberships. Existing owner_id columns are interpreted as the active tenant partition key.
- Tasks, approvals, memories, conversations, schedules, audit events, Google connections and AI usage are scoped to the active tenant.
- Workers AI is available as the platform inference option and fallback.
- Customers may connect their own OpenAI, Anthropic, Gemini, Groq or OpenRouter API key from Connections. Keys are verified against fixed provider origins, encrypted with AES-256-GCM and stored in D1 by tenant ID.
- Existing platform GitHub and Cloudflare API tokens are restricted to MEGAN_PLATFORM_OWNER_EMAIL. Do not expose these owner credentials to customers; add per-customer OAuth or BYOK before enabling those integrations for other tenants.
- Google Workspace refresh tokens are encrypted and tenant-scoped.

Migration `0008_multi_tenant.sql` is the historical multi-tenant transition. The production deployment workflow applies every pending D1 migration before uploading Worker code. Keep future schema changes additive and do not bypass the migration step.

## Required production configuration

Worker variables:
- MEGAN_PLATFORM_OWNER_EMAIL — verified email for the platform operator; protects existing platform-owned GitHub and Cloudflare integrations.
- GOOGLE_CLIENT_ID — public OAuth Web application client ID.
- MEGAN_AI_MODEL and MEGAN_AI_FALLBACK_MODEL — Workers AI model IDs.
- CLOUDFLARE_ACCOUNT_ID — account identifier used by the platform operator's read-only Cloudflare integration.

Worker Secrets:
- GOOGLE_CLIENT_SECRET — matching Google OAuth Web application client secret.
- GOOGLE_TOKEN_ENCRYPTION_KEY — random 32-byte Base64URL key for Google OAuth refresh-token encryption.
- MEGAN_PROVIDER_ENCRYPTION_KEY — optional separate random 32-byte Base64URL key for tenant-owned AI provider keys; if omitted, GOOGLE_TOKEN_ENCRYPTION_KEY is reused.
- GITHUB_TOKEN and CLOUDFLARE_API_TOKEN — optional platform-owner-only read-only credentials. These are never shared with public tenants.

Never commit secrets to GitHub, Wrangler configuration, HTML, chat messages or issue comments. Keep secure backups of encryption keys; losing a key makes its encrypted credentials unrecoverable.

## D1 migrations

The migrations are additive. Migration 0008:
- Creates users, tenants and tenant_memberships.
- Backfills existing owner IDs into personal workspaces and existing Google account mappings into memberships.
- Adds user_id to Google login sessions.
- Creates tenant_provider_credentials and tenant_ai_settings for encrypted, tenant-specific model API credentials.
- Adds a tenant-level AI usage table for future detailed provider metering.

Review all migrations in cloudflare/worker/migrations before production use. Migration 0008 is a release prerequisite for this branch.

## AI provider onboarding

From the dashboard, open Connections → Connect an AI model provider:
1. Select a provider supported by the current model marketplace (the catalog can expand independently of this guide).
2. Optionally enter a provider model ID.
3. Enter the API key and select Verify & connect.
4. Megan verifies the key, encrypts it and stores it for the current tenant.
5. The tenant's selected provider is used for chat, immediate preparation tasks and scheduled research. If it fails, Workers AI is used as fallback when configured.
6. Disconnect removes only the active tenant's credential.

Provider billing is paid directly to the provider by the customer. Megan's request quotas are not a monetary spend limit or exact provider token meter.

## Browser-first agent tools and execution limits

The optional native Windows companion is not required for chat, connected cloud services, browser voice, tenant-scoped workspace files or remote browser automation. The dashboard can start a temporary Cloudflare Browser Run session for one public HTTPS hostname and expose a short-lived Live View link to the signed-in owner. Scripted browser actions are limited to that host, checked for sensitive credential/payment fields, and placed in the Approval Inbox before execution. A runtime guard also blocks high-impact buttons and links, implicit submit controls, and Enter-triggered form submission. Megan may prepare the website workflow, but the user must perform final consequential actions such as sending, purchasing, paying, booking, publishing or deleting directly in Live View.

Registered agent tools use the authenticated workspace ID for R2 file prefixes and D1 browser-session records. Image generation, file writes, patch application, browser automation and code execution require explicit approval. Exact-match file patching uses R2 ETag compare-and-set to avoid silently overwriting a changed file. The model may propose tool calls, but it cannot grant itself permission or bypass approval.

Code execution is JavaScript-only on the current Free-plan deployment. It runs in a disposable opaque-origin sandboxed iframe in a Browser Run page, with a restrictive CSP, no filesystem bridge and Browser Run guardrails configured with an empty HTTP/HTTPS hostname allowlist. Every temporary browser session is closed in a finally block. Python and arbitrary shell execution are not enabled. Browser Run on Workers Free has a 10-minute daily browser-time quota shared across sessions; requests may be rejected after that limit is reached. The quota renews on the next UTC day. Do not use this sandbox for secrets, credentials, payment information, production data or untrusted high-risk workloads.

Video generation is a distinct optional model call and may incur third-party model charges; it should only be used after the user reviews and approves its prompt and the account's current model pricing.

## Development and checks

Copy .dev.vars.example to .dev.vars and fill it with test credentials only.

From this directory:

```bash
npm ci
npm test
npm run check
```

The check command runs JavaScript syntax checks, the full Node test suite and a Wrangler deployment dry-run. CI also runs Python service tests.

## Safety boundaries

- No arbitrary provider base URLs; provider API origins are fixed allowlists.
- API keys and OAuth refresh tokens are never returned to the browser.
- Customer data and credentials are scoped by the authenticated tenant ID.
- Existing platform GitHub and Cloudflare credentials remain owner-only.
- External messages, purchases, bookings, submissions, destructive actions and shell execution are not enabled by approval state alone.
- Workspace invitations and role-gated workspace settings are implemented. Customer-owned GitHub and Cloudflare connectors use tenant-scoped read-only tokens, not OAuth. Workspace switching, billing and platform-wide spend caps remain follow-on work.
