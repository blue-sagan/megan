# Megan multi-tenant platform

## Identity and workspace model

- Google OAuth is the public sign-in mechanism. A verified Google subject is the stable user ID; email is a verified, normalized contact attribute.
- The first successful sign-in creates a personal workspace. The users, tenants and tenant_memberships tables form the identity boundary.
- A tenant ID is the partition key used by existing owner_id columns. This preserves established row-level ownership predicates while making the value a workspace boundary rather than a platform-wide owner identity.
- A tenant membership records a role (owner, admin, member, viewer) and active status. New personal workspaces start with the Google user as owner.
- Actions, audit events, memories, conversations, scheduled tasks, Google OAuth connections and AI usage continue to be scoped to the active tenant ID. A user must not be able to supply a tenant ID in an API body to override the authenticated session.
- Migration 0008_multi_tenant.sql backfills existing owner IDs into personal tenants and membership records. It adds the user ID to sessions without dropping the legacy owner ID.

## AI model provider onboarding

Megan supports customer-managed API credentials for OpenAI, Anthropic, Google Gemini, Groq and OpenRouter. The provider integration is tenant-owned:

1. The signed-in user chooses a provider and optionally a model ID in Connections.
2. The Worker validates the provider against a fixed allowlist and sends a credential check only to that provider's fixed API origin. Arbitrary base URLs are not accepted, preventing user-controlled server-side request forgery.
3. The Worker encrypts the key with AES-256-GCM using MEGAN_PROVIDER_ENCRYPTION_KEY (or the existing GOOGLE_TOKEN_ENCRYPTION_KEY fallback) and stores only ciphertext and a non-reversible fingerprint in tenant_provider_credentials.
4. tenant_ai_settings records the provider and model selected by that tenant. The selected provider is used for chat, immediate preparation tasks and scheduled research. The active model is never selected by a global environment variable for customer API-key providers.
5. Chat loads the credential using the authenticated tenant ID, decrypts it only in Worker memory, and sends the request to the fixed adapter endpoint. Keys are never returned to the browser, written to logs, or stored in browser storage.
6. Disconnect deletes only that tenant's credential and provider selection. Other tenants' keys and provider settings are unaffected.

Provider keys are BYOK: the customer pays the provider directly. Megan's usage quota is separate from the provider's billing and does not represent a monetary spend cap. A future billing layer must meter actual provider tokens/cost and enforce tenant and platform-wide budgets before commercial launch.

## Existing platform credentials

The existing platform-owned GitHub and Cloudflare API tokens are not customer credentials. Their routes are restricted to the configured MEGAN_PLATFORM_OWNER_EMAIL; other tenants receive HTTP 403. Do not expose the platform token to a customer or use it as a shared default. GitHub and Cloudflare self-service access must be added with per-user OAuth or customer-owned encrypted API credentials before those integrations are enabled for general customers.

The Google OAuth client ID and secret identify Megan's OAuth application; they are not user credentials. Gmail, Calendar and Drive access tokens remain separately encrypted and bound to the tenant that completed Google consent.

## Production release requirements

This change is intentionally prepared as a reviewable branch/PR. It is not safe to deploy the new sign-up code before applying migration 0008_multi_tenant.sql.

Before production activation:

- Confirm MEGAN_PLATFORM_OWNER_EMAIL is configured to the platform operator's verified email. This protects existing owner-only GitHub and Cloudflare tokens; it does not restrict customer sign-up.
- Ensure MEGAN_PROVIDER_ENCRYPTION_KEY or GOOGLE_TOKEN_ENCRYPTION_KEY is a 32-byte Base64URL secret and back it up securely. Losing the key makes stored provider credentials unrecoverable.
- Review the migration against the production D1 database and apply it before deploying the code.
- Verify new Google accounts create isolated workspaces, existing Google accounts retain their prior tenant mapping, and cross-tenant reads/writes are rejected.
- Verify provider connect, chat, disconnect and usage limits with at least two independent test accounts.
- Keep platform GitHub/Cloudflare tokens out of customer-facing integration routes until per-customer authorization exists.

## Current scope and follow-on work

Implemented in this foundation: public Google-account onboarding, isolated personal tenant creation, membership schema, tenant-encrypted AI API keys, fixed-origin provider adapters, tenant provider selection, provider connection UI, and protection of legacy platform-owned GitHub/Cloudflare tokens.

Not yet implemented: team invitations and workspace switching, role-specific authorization across all actions, customer-owned GitHub/Cloudflare OAuth, Microsoft/Slack/WhatsApp/Supabase OAuth, paid plans, billing, provider cost accounting, abuse detection beyond existing per-tenant request quotas, and platform-wide spending limits. These are required before broad commercial launch; do not describe them as available features.
