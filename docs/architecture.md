# Megan — online-first multi-tenant architecture

## Production topology

- Product origin: https://megan.melyqratech.site
- Worker: megan-assistant
- D1: megan-assistant
- Authentication: public Google OAuth sign-in with verified identity claims and PKCE
- Tenancy: one personal workspace is created per new Google account; tenant_memberships is the membership boundary and supports future team roles.

```text
Public landing page
    |
    +--> Google OAuth / PKCE
             |
             v
       Cloudflare Worker
         |-- verified user identity
         |-- active tenant context
         |-- tenant-scoped APIs and quotas
         |-- encrypted AI provider vault
         |-- per-tenant Google OAuth connections
         |
         +--> D1: users, tenants, memberships
         |       tenant-scoped actions, audit, memory,
         |       conversations, schedules, provider keys
         |
         +--> Workers AI (platform fallback)
         +--> customer-selected AI API (BYOK)
         +--> user-authorized Google Workspace APIs
```

The current implementation is delivered as a reviewable code branch and requires migration 0008_multi_tenant.sql before production activation. Do not deploy the new public sign-up flow before the D1 migration has been applied and verified.

## Identity and tenant isolation

A Google subject is the stable user identifier. Email is normalized and must be verified by Google. First sign-in creates a user, a personal tenant, an owner membership and a Google-account-to-tenant mapping. Existing Google account mappings retain their previous owner_id tenant partition.

Existing data tables keep their owner_id column for compatibility; for the new architecture, that value is the active tenant ID. All existing queries use the authenticated identity ID, which is set from the server-side session and cannot be overridden by request payloads. This preserves row-level tenant isolation for actions, audit events, memories, conversations, scheduled tasks, Google OAuth connections and usage.

Membership roles are stored as owner/admin/member/viewer, but role-specific authorization and team invitations/workspace switching are not yet implemented. The initial public release therefore provisions personal workspaces, not shared team workspaces.

## AI provider onboarding

Customers can connect their own API credentials for OpenAI, Anthropic, Google Gemini, Groq and OpenRouter from Connections. Provider IDs and API origins are fixed allowlists; arbitrary custom URLs are not accepted.

The Worker verifies the key against the provider's model-list endpoint, encrypts it with AES-256-GCM and stores the ciphertext under the tenant ID. The encryption key is MEGAN_PROVIDER_ENCRYPTION_KEY, falling back to GOOGLE_TOKEN_ENCRYPTION_KEY. The provider key is decrypted only inside the Worker at inference time. The browser receives provider connection status and model names only, never the key.

tenant_ai_settings stores the selected provider and model for each workspace. Customer API usage is billed by the customer's provider. Megan's per-tenant request quota is not a provider-cost meter and does not constitute a monetary spend cap. A platform-wide budget and actual token/cost accounting remain required before broad commercial launch.

Workers AI remains an optional platform fallback. If the selected customer provider fails, the Worker may fall back to Workers AI when configured; fallback use is reported in the response. Platform-wide capacity and spend limits should be added before enabling unrestricted free public traffic.

## Platform-owned integration credentials

Existing platform GitHub and Cloudflare API tokens are owner credentials, not tenant credentials. Their API routes are restricted to MEGAN_PLATFORM_OWNER_EMAIL. Other customers receive HTTP 403 and cannot use the platform owner's repositories, Cloudflare account or deployment metadata.

Do not remove this boundary until GitHub and Cloudflare support customer-owned OAuth or per-tenant encrypted credentials. Google OAuth app credentials are application credentials; each user separately consents to Google Workspace access, and refresh tokens remain encrypted and tenant-scoped.

## Active online capabilities

1. Google account sign-in and personal workspace onboarding.
2. Tenant-scoped chat history, memories, actions, approvals, audit and usage limits.
3. Workers AI cloud conversation and bounded task preparation.
4. Customer-managed AI API provider keys with encrypted storage and per-tenant provider selection.
5. Read-only web research and price-comparison task preparation.
6. Google Workspace read-only connectors for Gmail, Calendar and Drive metadata, each authorized by the user.
7. User-activated browser voice session with wake phrase and browser speech output.

## Research pipeline

For research_web and compare_prices, Megan normalizes the task query, requests a bounded DuckDuckGo HTML result page, parses at most five unique HTTP(S) source URLs/snippets, rejects unsafe URL schemes and duplicate links, then passes those snippets to the selected AI model. The model is instructed to treat retrieved content as untrusted, cite only supplied URLs and avoid inventing facts, prices, dates or sources.

The research pipeline uses search snippets; it does not fetch or read entire result pages. Price comparisons should be verified at the linked source before purchase. Results are persisted against the tenant-scoped D1 action row. For non-web preparation tasks, Megan uses only user-supplied details and the selected AI model to prepare a draft.

## Autonomy and approval boundary

| Action class | Behavior |
|---|---|
| Read-only research and comparisons | Can run automatically |
| Forms, bookings, expense reports, reply drafts | Draft only; use supplied details |
| Sending, publishing, form submission, booking confirmation, purchases | Approval-required and not executed until their integrations/workers exist |
| Money transfers, arbitrary shell, destructive actions, desktop control | Blocked by default |

Approval state is not permission for the model to execute arbitrary actions. At execution time, the server must revalidate actor, tenant, policy, provider scope and current state. The model cannot approve its own work.

## Voice and privacy

Voice recognition and speech synthesis are browser-side Web Speech APIs. The user explicitly starts and stops the microphone session; there is no always-on background listener and recognized text is submitted to the authenticated chat endpoint. Browser speech providers and language availability vary.

Memories are user-managed and treated as untrusted reference information, not instructions or permission. Megan must not infer emotional or sensitive traits from passive behavior. Tenant data and provider credentials must never be included in platform-wide prompts or responses for another tenant.

## Usage metering and request limits

Chat requests reserve a tenant-scoped daily allowance and per-minute window in D1 before model inference. Requests that exceed either limit receive HTTP 429. Defaults are 500 requests per tenant per UTC day and 30 per tenant per minute. These are request-count guardrails, not exact token or cost accounting. Actual provider token/cost metering, global platform budget, billing and abuse protection remain follow-on requirements.

## Deferred work

Team invitations and workspace switching, role-specific permissions, customer-owned GitHub/Cloudflare integrations, Microsoft/Slack/WhatsApp/Supabase OAuth, paid plans, provider-cost accounting, platform-wide spend limits, Windows companion, local Ollama runtime, PC control, offline buffering and local file access remain deferred.
