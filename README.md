# Megan

Megan is a clean Cloudflare-native AI workspace for `https://megan.melyqratech.site`. The only carry-forward visual asset is the user-approved Megan logo. No previous application source, backend bundles, provider credentials, or old migrations are reused.

## Architecture

- **Cloudflare Workers + Workers Assets** serve the UI and authenticated API.
- **Supabase Auth + Postgres** provide sign-in, private memories, and conversation history.
- **Companion continuity** uses private saved memories and recent conversation context to keep ongoing projects and preferences in view.
- **GitHub skill library** imports public `SKILL.md` playbooks, matches relevant skills to tasks, and keeps each user's imported skills private in Supabase.
- **Task-aware model routing** selects a connected provider profile for fast, reasoning, coding, or vision work.
- **Composio is the only app-connection provider.** It manages app OAuth and connected-account credentials; Megan does not implement separate OAuth integrations for each app.
- No service-role key or provider API key is exposed to browser code.

## Supabase

Project: **MEGAN-MEMORY**  
URL: `https://izikbvbjndjviljentqs.supabase.co`

The Worker uses the project publishable key and the signed-in user's access token. Row-level security scopes every database request to `auth.uid()`.

Tables used:
- `megan_model_credentials` — encrypted provider keys, endpoint, protocol, and model profiles.
- `megan_memories` — user-owned long-term memory.
- `megan_conversations` and `megan_messages` — persisted chat history.
- `megan_composio_connections` — connection metadata.

The migrations in `supabase/migrations` add model-profile configuration and tighten authenticated-only grants and RLS policies. Apply them to the MEGAN-MEMORY project before deploying a new environment. Legacy MCP storage is retained but is no longer exposed or used; Composio is the only app-connection layer.

Google is enabled under Supabase **Authentication → Providers → Google**. Keep its client ID/secret aligned with the Google OAuth client and use this authorized redirect URI in Google Cloud:

```
https://izikbvbjndjviljentqs.supabase.co/auth/v1/callback
```

In Supabase **Authentication → URL Configuration**, the Site URL should be `https://megan.melyqratech.site` and Redirect URLs should include `https://megan.melyqratech.site/**`. Email magic-link sign-in is also available as a fallback.

## Model providers

Open **Model settings** after signing in. Enter a provider ID, display name, API protocol, public HTTPS base URL, and API key. Use **Discover models** to populate the model picker, then assign one or more profiles:

- `fast` — everyday questions and quick tasks.
- `reasoning` — research, analysis, planning, comparisons, and complex work.
- `coding` — software engineering, debugging, tests, scripts, and SQL.
- `vision` — image understanding for chat image attachments (up to 5 MB), when an OpenAI-compatible vision model is connected.

Megan classifies each request and chooses the first connected provider with a matching profile, falling back to that provider's fast model. The assistant's model selector also supports manual overrides.

Supported protocols:
- OpenAI-compatible chat completions (OpenAI, OpenRouter, Groq, Gemini's OpenAI-compatible endpoint, Mistral, and compatible gateways).
- Anthropic Messages API. Anthropic image/vision requests are not enabled in this release.

Provider keys are encrypted with AES-256-GCM in the Worker before being written to the user's Supabase row. The encryption key stays in Cloudflare Worker secrets. The browser receives only a short key hint and model metadata.

## Companion and GitHub skills

Megan is designed as a personal AI companion rather than a one-off chatbot. The chat prompt uses the signed-in user's saved memories and a small set of recent conversation excerpts to preserve continuity across conversations. Megan should be warm and proactive without pretending to be human or claiming to monitor the user outside an active session.

Open **Skills** to import a public GitHub `SKILL.md` file by repository URL, branch, and repository-relative path. Selected starter skills are available from the public Anthropic and OpenAI skill repositories. Imported skills are stored per user in `megan_skills` with row-level security. Megan matches enabled skills to the current task and includes only the most relevant playbooks in the model context. Skill files are treated as untrusted third-party guidance; they cannot override safety rules, grant tool permissions, or execute repository code. Private repositories are not supported by this public-file importer.

## Composio app connections

Composio is the only app-connection provider. Add `COMPOSIO_API_KEY` as a Cloudflare Worker secret. Then set the Composio project's callback verifier URL to:

```
https://megan.melyqratech.site/api/composio/callback
```

Enable the callback verifier in your Composio project settings. Keep `COMPOSIO_VERIFIER_CONFIGURED=true` on the Worker after that setup. The verifier uses a short-lived, encrypted and signed HttpOnly state cookie, calls Composio's `complete_auth` endpoint with the verified Supabase user ID, and stores only connected-account metadata under that user's RLS policy. In Megan, open **App connections**, search for an app, select its toolkit, and authorize it. Megan lists the connected apps under your account.

## Worker configuration

Public variables in `wrangler.toml`:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY` (the Supabase publishable key)
- `COMPOSIO_VERIFIER_CONFIGURED` (false until the Composio verifier is configured)

Cloudflare Worker secrets:
- `MEGAN_ENCRYPTION_KEY` — 32-byte hexadecimal AES-GCM key.
- `MEGAN_STATE_SECRET` — HMAC secret for Composio callback state.
- `COMPOSIO_API_KEY` — Composio project API key; requires user configuration.

The encryption and state secrets are already provisioned on the Megan Worker. Do not copy them into GitHub, Supabase, or browser code.

## Application routes

- `/` is the public product landing page; it does not render sign-in controls.
- `/login` hosts Google and email magic-link authentication.
- `/app` is the authenticated workspace. The Worker serves the same HTML shell for these routes and the client chooses the screen after checking the Supabase session.
- Google sign-in requests `prompt=select_account` and returns to the current Megan origin at `/app`.

## Development and deployment

```bash
npm install
npm test
npx wrangler dev
npx wrangler deploy
```

Deploy only to Cloudflare Workers. Do not use Netlify.

## Open-source voice engines

Megan can connect to a self-hosted TTS engine that implements the OpenAI-compatible `POST /audio/speech` endpoint. Kokoro is the recommended default (Apache-2.0 model weights); Piper is supported through compatible wrappers, with individual voice licences checked separately; OpenVoice V2 is MIT-licensed and can be served behind a compatible adapter. Configure the HTTPS endpoint, model ID, voice ID and API key in Model settings. Keys are encrypted server-side. XTTS-v2 is not offered as a default commercial engine because its model weights use the non-commercial Coqui Public Model License.
