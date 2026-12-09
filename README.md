# Megan

Megan is Melyqra Tech's local-first personal AI assistant, with a Cloudflare-hosted dashboard and a loopback-only Windows companion connected to the OpenJarvis runtime.

> **Security status:** The previous Megan backend, its D1 databases, R2 buckets and legacy Worker services were intentionally deleted after a security incident. The current Cloudflare Worker is a clean dashboard shell. Health and identity endpoints are available; other API routes fail closed with HTTP 503 until a newly secured backend is implemented. No old database or service binding is reused.

## Product direction
- **Local-first intelligence:** OpenJarvis supplies model engines, agents, memory, tools, traces, and learning primitives. Inference stays on the user's device by default.
- **Cloudflare dashboard:** static UI and non-sensitive health/identity endpoints; no model secrets in browser code.
- **Windows companion:** binds to 127.0.0.1, protects chat with a bearer token, and bridges the dashboard to OpenJarvis.
- **Voice-first:** browser speech recognition and spoken replies are available where the browser supports them; text chat remains available.
- **Safety:** the companion exposes no shell or arbitrary code execution. Its app launches, URL opening, folder listing, safe text reads, and new text-file creation are allowlisted and require explicit per-action approval.

## Architecture
```text
Browser -> https://megan.melyqratech.site
        -> megan Cloudflare Worker + static dashboard
        -> http://127.0.0.1:8766 (Windows companion + bearer token)
        -> http://127.0.0.1:8000 (local OpenJarvis API)
        -> Ollama / another supported local or configured model engine
```

There is deliberately no Cloudflare service binding to the deleted legacy backend.

## Setup (Windows)
1. Install Git, Python 3.11–3.13, uv, and Visual Studio C++ Build Tools.
2. Run `scripts/setup-windows.ps1` to initialize the pinned source and install OpenJarvis desktop/server dependencies plus the Windows companion.
3. Configure a local inference engine, then run `scripts/run-openjarvis.ps1`.
4. Run `scripts/run-companion.ps1` if you want the dashboard's local tools. Copy its one-session token into the dashboard.
5. Build the native Windows installer with `scripts/build-desktop.ps1` (Node 22+, Rust/MSVC and WebView2 are also required).
6. From the repository root run `npm install`, then `npm test` and `npm run check`; use `npm run dev` for local development or `npm run deploy` to deploy.

OpenJarvis upstream: https://github.com/open-jarvis/OpenJarvis (Apache-2.0). The full upstream source is pinned as a Git submodule at `upstream/OpenJarvis`. Run `git submodule update --init --recursive` to inspect it.

## Deployment
- Public landing page: https://megan.melyqratech.site
- Assistant workspace: https://megan.melyqratech.site/app/
- Cloudflare configuration: `wrangler.jsonc` (Worker name: `megan`).
- GitHub Actions workflow: **Deploy Megan Worker**.
- Required repository secrets: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

## Security
- Never commit real tokens or model API keys.
- Do not expose the companion port 8766 to a LAN or the public internet.
- Rotate any external credentials that may have been exposed in the incident; deleting Cloudflare Workers does not revoke credentials issued by Google, GitHub, or other providers.
- Rebuild the backend with new isolated credentials and fresh storage before restoring login, OAuth, or data-backed API features.

## Current milestones
1. Verify the dashboard in a real browser and complete the native Windows installer.
2. Rebuild a secure backend with new isolated storage, auth and integration secrets.
3. Add secure device pairing, token rotation and persistent audit history.
4. Improve hands-free voice with wake-word support and configurable voices.
5. Expand approved capabilities with cancellation and a kill switch.


## Persistent memory (Supabase)
- Dedicated project: `MEGAN-MEMORY` (`izikbvbjndjviljentqs`) in the Melyqra Supabase organization, Mumbai region.
- Tables: `memory_items`, `conversation_threads`, and `conversation_messages`.
- All three tables have Row Level Security enabled. Authenticated users can access only rows whose `user_id` matches `auth.uid()`.
- The Worker proxies only Supabase Auth endpoints and the three allowlisted memory/conversation resources. It forwards the user's access token; it does not use a service-role key.
- The dashboard uses passwordless email sign-in. Conversations persist automatically. Explicit `Remember that ...` requests and memories added from the Memory panel are stored as long-term memories; relevant memories are retrieved with PostgreSQL full-text search before each model request.
- Before first sign-in, set the Supabase Auth **Site URL** to `https://megan.melyqratech.site` and add `https://megan.melyqratech.site/app/**` to the Auth redirect URL allow list. The sign-in form is prefilled with `munyi@melyqratech.site`; other users may enter their own email.
- Worker runtime bindings: `SUPABASE_URL` and the publishable `SUPABASE_ANON_KEY`. No service-role key is exposed to the browser or Worker.
