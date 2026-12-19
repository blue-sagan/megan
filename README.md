# Megan

Megan is a clean Cloudflare-native AI workspace for `https://megan.melyqratech.site`. The only carry-forward visual asset is the user-approved Megan logo. No previous application source, backend bundles, provider credentials, or old migrations are reused.

## Architecture

- **Cloudflare Workers + Workers Assets** serve the UI and authenticated API.
- **Supabase Auth + Postgres** provide sign-in, private memories, and conversation history.
- **Companion continuity** uses private saved memories and recent conversation context to keep ongoing projects and preferences in view.
- **Shared provider and community skill library** includes 1,398 enabled platform skills across Google, Anthropic, Cloudflare, Vercel, Supabase, Netlify, Grok, Perplexity, Microsoft, independent software engineers, marketing authors, video/audio providers, and governed medical/scientific collections. It selects relevant playbooks per task and loads upstream `SKILL.md` files plus a bounded number of trusted local Markdown references on demand. User-imported skills remain private in Supabase.
- **Task-aware model routing** selects a connected provider profile for fast, reasoning, coding, or vision work.
- **Specialist orchestration** assigns bounded researcher, developer, knowledge, visual, voice, desktop, or strategist roles inside the existing durable agent-run engine. Specialist prompts never grant additional tool permissions; all execution still passes through the existing capability and approval policies. See [the upstream framework integration review](docs/agent-framework-integration.md).
- **Configurable agent run capacity** keeps the default at eight steps while allowing a validated operator ceiling up to 128, with matching database bounds for normal and scheduled runs. See [agent run capacity](docs/agent-run-capacity.md).
- **Private hybrid knowledge library** indexes owner-scoped text documents using Workers AI embeddings, PostgreSQL full-text candidates, BM25 and reciprocal-rank fusion. Normal chat turns retrieve relevant excerpts with source offsets; the Knowledge workspace manages sources and quota. See [private knowledge setup and limitations](docs/private-knowledge.md).
- **Autonomous Windows desktop agent** — an enrolled PC executes real desktop work (applications, browser, files, screenshots, media and approved settings) through an outbound-only agent. A universal router picks the execution surface automatically, routine actions run without friction, and sensitive actions pause for a single approval. See [docs/execution-engine.md](docs/execution-engine.md).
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
- `megan_knowledge_sources`, `megan_knowledge_chunks`, and `megan_knowledge_usage` — private document text, vector/lexical chunks and quota accounting (additive migration 20261218195603).
- `megan_composio_connections` — connection metadata.

The migrations in `supabase/migrations` add model-profile configuration and tighten authenticated-only grants and RLS policies. Apply them to the MEGAN-MEMORY project before deploying a new environment. Legacy MCP storage is retained but is no longer exposed or used; Composio is the only app-connection layer.

Google is enabled under Supabase **Authentication → Providers → Google**. Keep its client ID/secret aligned with the Google OAuth client and use this authorized redirect URI in Google Cloud:

```
https://izikbvbjndjviljentqs.supabase.co/auth/v1/callback
```

In Supabase **Authentication → URL Configuration**, the Site URL should be `https://megan.melyqratech.site` and Redirect URLs should include `https://megan.melyqratech.site/**`. Google OAuth is the only interactive sign-in method. Email magic-link sign-in is disabled. The login screen offers a checked-by-default Remember this device option. Remembered sessions use browser local storage; opting out keeps the session tab-scoped.

## Model providers

Open **Model settings** after signing in. Enter a provider ID, display name, API protocol, public HTTPS base URL, and API key. Use **Discover models** to populate the model picker, then assign one or more profiles:

- `fast` — everyday questions and quick tasks.
- `reasoning` — research, analysis, planning, comparisons, and complex work.
- `coding` — software engineering, debugging, tests, scripts, and SQL.
- `vision` — image understanding for chat image attachments (up to 5 MB), when an OpenAI-compatible vision model is connected.

Megan classifies each request as fast, reasoning, coding, or vision work and prioritizes the matching task profile over the global default model. If that specialist profile is unavailable, it falls back to a connected fast model. The global default applies to ordinary fast tasks; it cannot override a specialist profile. The assistant's model selector supports manual overrides. A model appears in the picker only when its provider has a saved, decryptable API key and the provider's authenticated model catalogue returns that model; providers without usable keys are excluded from automatic routing and model preferences.

Supported protocols:
- OpenAI-compatible chat completions (OpenAI, OpenRouter, Groq, Gemini's OpenAI-compatible endpoint, Mistral, and compatible gateways).
- Anthropic Messages API. Anthropic image/vision requests are not enabled in this release.

Provider keys are encrypted with AES-256-GCM in the Worker before being written to the user's Supabase row. The encryption key stays in Cloudflare Worker secrets. The browser receives only a short key hint and model metadata.

## Companion and GitHub skills

Megan is designed as a personal AI companion rather than a one-off chatbot. The chat prompt uses the signed-in user's saved memories and a small set of recent conversation excerpts to preserve continuity across conversations. Megan should be warm and proactive without pretending to be human or claiming to monitor the user outside an active session.

Open **Skills** to browse the shared catalogue or import a public GitHub `SKILL.md` file. The catalogue now contains 1,398 enabled entries, including the earlier provider expansion and 298 additional skills from independent engineering authors, copywriting/marketing specialists, video and audio providers, and governed medical/scientific collections. The specialist playbooks are fetched only when relevant and only from an explicit allowlist of public repositories; up to six relative Markdown references from the same approved skill folder may also be loaded. HeyGen's `master` branch is supported alongside `main`. Medical and biomedical playbooks are restricted to education, research, and documentation drafts using synthetic or de-identified examples; they must not be used for diagnosis, dosing, triage, or clinical decision-making, and clinical documentation requires qualified human review. OpenMedSkills content is CC-BY-4.0 and requires attribution. Personal imports remain per-user in `megan_skills` with row-level security. Skill content is untrusted guidance: it cannot override safety rules, grant tool permissions, bypass approvals, or execute repository scripts. Private repositories are not supported by the public importer. Netlify skills are reference guidance only; Megan remains deployed on Cloudflare Workers.

## Composio app connections

Composio is Megan's app-connection provider. Megan uses one private, scoped Platform project key stored only as the Cloudflare Worker secret `COMPOSIO_API_KEY`. The key is never stored in Supabase, included in browser code, or requested from Megan users.

Each authenticated Megan user receives a dedicated Composio session whose `user_id` is the verified Supabase Auth user UUID. Session IDs are stored in `megan_composio_sessions`, protected by row-level security, and reused only after Composio confirms that the session owner matches the signed-in Megan user. Toolkit discovery, account listing, and hosted OAuth links are scoped to that user's session. Each person authorizes their own Google, GitHub, Slack, Notion, and other supported accounts.

**Full connected-app tool use:** For every chat task, Megan searches the signed-in user's Composio session for relevant app actions. The model can request additional tool discovery mid-task when an action is not in the initial result set. Megan exposes up to 36 discovered app-tool schemas at a time and can refresh the list during the same request. It can execute a bounded multi-step sequence, return each tool result to the model, and continue the workflow across connected apps. Both OpenAI-compatible chat models and Anthropic Messages models use their native tool-call formats.

**Multiple linked accounts:** Where the session exposes multiple connected accounts for the same app, Megan includes a constrained account selector in the tool schema and routes the selected account through Composio's account parameter. If an account cannot be selected safely, Megan asks which one to use rather than guessing.

**Access and approvals:** Newly connected apps default to `read_only_auto`, allowing narrowly scoped, platform-classified read-only lookups to run automatically when relevant. The App connections screen lets each user change an app to `ask` (approval before every tool call). Mutating, ambiguous, and write actions create a short-lived approval card; they are not executed until the user approves them. After a successful approval, Megan resumes the original task with the verified result and can continue with further steps. The existing `full_auto` setting is honored only when the account owner explicitly configured it and the project is in Autopilot. Credentials remain in the Composio session and are never returned to the model. This is on-demand tool use, not continuous background synchronization of private app data.

The legacy `megan_composio_credentials` table is retained for backward compatibility but is no longer read or written by the shared-project integration. Megan does not ask users for Composio project API keys. When the model proposes a connected-app tool call, Megan stores it as a short-lived pending action. The user sees the tool name, description, and arguments and must explicitly approve it in chat before the Worker executes it. Pending actions expire after 10 minutes, are bound to the authenticated user with RLS, and are claimed once to prevent replay. Returned credential-like fields are redacted before being sent to the browser. Connected-app tool calling is supported through both OpenAI-compatible chat providers and Anthropic's native tool-use interface.

## Connect and use your Windows PC

Megan is a desktop agent, not a script generator. Once a Windows PC is enrolled, you
describe the outcome you want in chat (or in the **Desktop** view) and Megan plans and
performs the work on that PC. Routine actions run immediately; sensitive actions pause
for one approval. You never pick a tool, action, account or execution method, and Megan
does not hand you a PowerShell script to run yourself while a device is available.

Examples that execute directly:

- "Play music on Spotify."
- "Open Chrome and search for the latest F1 standings."
- "Create a document called Weekly Notes on my desktop."
- "Organize my downloads folder."
- "Take a screenshot."
- "Install Notion."
- "Open VS Code and fix the linter error in this file."
- "Find the file called invoice-2026.pdf and summarise it."
- "Set my volume to 40%."

The agent runs as your signed-in Windows user with limited privileges. It never exposes
an inbound port, never receives an administrator token, and cannot bypass UAC. Arbitrary
model-supplied PowerShell scripts are not accepted or executed remotely.

### One-time connection and installation

1. Sign in at `https://megan.melyqrate.site/app`.
2. Open **Desktop** (or **Execution Center**) and choose **Enroll Windows PC**. Copy the
   one-time enrollment token; Megan displays it only once. Keep it private and never
   paste it into a chat, issue or source file.
3. **Installation is temporarily paused.** Microsoft Defender detected an earlier
   companion release and the sample was submitted for analysis. The submitted file was
   version 2.1.1; the hardened 2.1.3 release is a different file and must be verified
   separately. Do not restore or run a quarantined file, unblock a detected file, create
   a Defender exclusion, disable Defender, or bypass execution policy. Resume only after
   the current release has been cleared and its source verified.

The companion is not ready for installation while this review is pending. Do not
paste the enrollment token into a terminal or source file. After Microsoft has reviewed
the current release and its source has been verified, the install instructions will be
updated. The intended installer protects the token with Windows DPAPI and registers a
per-user Task Scheduler task; it does not require administrator rights or inbound
network access.

Updates to an already enrolled PC are paused for the same reason. Do not replace the
installed script or run the installer with version 2.1.3 until its separate security
review is complete.

### Run tasks on the computer

Describe the task in ordinary language — Megan routes and executes it. There is no script
editor, terminal or manual action selection for ordinary operations.

1. In **Desktop**, **Execution Center**, or the **Windows PC** chat mode, describe what you
   want. Megan chooses the model, the execution surface and the device actions.
2. Routine steps start immediately. A plan that contains a sensitive step pauses once, and
   the approval card shows the exact action and arguments before anything runs.
3. Progress, evidence and the final result appear in the task conversation. You can pause,
   resume, cancel or retry from there.

### Autonomy and approvals

| Tier | Actions | Behaviour |
|---|---|---|
| Routine | Open/close apps, browse, media control, system information, list/search/read files, create a document or folder, copy text to the clipboard, focus a window, permitted Windows settings previews | Run automatically inside the granted permissions |
| Sensitive | Capture a screenshot, delete (Recycle Bin only), overwrite a file, move/copy files, apply folder organization, install software, change settings, read the clipboard, type or click, drive the browser | One explicit approval before the step starts |

Approving a sensitive step approves the whole plan once; routine steps inside it do not
ask again. Nothing runs before that approval. Megan never bypasses UAC, antivirus,
application permissions or other Windows security controls, never reads credential or
secret stores, and refuses elevation, disk-formatting, boot-configuration and
security-control commands outright.

### Every desktop task has its own conversation

A desktop task appears as a task conversation with the live plan, the current step, each
step's verified output, inline approvals, pause/resume/cancel and the final result. Tasks
survive disconnects: if the PC goes offline mid-task the job stays queued, the agent
reclaims it on reconnect, and expired leases are retried up to the configured attempt
limit. You can reopen any earlier task and continue or retry it.

### Device action catalogue

| Category | Actions |
|---|---|
| System | `get_system_info`, `get_disk_usage`, `get_processes`, `get_device_health` |
| Files | `list_user_files`, `search_files`, `read_text_file`, `write_text_file`, `create_folder`, `copy_user_file`, `move_user_file`, `organize_folder`, `delete_file` |
| Applications | `discover_applications`, `launch_app`, `open_app`, `close_app`, `list_windows`, `focus_window` |
| Browser | `open_url`, `browser_search`, `browser_automate` |
| Desktop | `keyboard_input`, `type_text_in_window`, `mouse_click`, `media_control`, `screenshot`, `clipboard_read`, `clipboard_write` |
| Sensitive | `install_application` (winget), `change_setting` (permitted user settings only). Arbitrary remote PowerShell execution is intentionally unsupported. |
| Orchestration | `run_plan` (ordered multi-step plan) |

File operations are confined to your Windows user profile and reject paths that escape it
or traverse symbolic links and reparse points. Text reading/writing is limited to approved
formats and sizes and blocks likely credential files. Deletes go to the Recycle Bin;
permanent deletion is not implemented. `open_app` resolves the exact Start-menu display
name and fails closed when the name is ambiguous or missing. `type_text_in_window` focuses
only one uniquely matched visible window, re-verifies that Windows granted it foreground
focus, and sends nothing when focus is refused. The companion itself is written in
PowerShell, but it accepts only structured catalogue actions and never executes arbitrary
PowerShell code supplied by the model or server.

### Stop or remove the agent

```powershell
& "$env:USERPROFILE\Downloads\MeganDeviceAgent.ps1" -Uninstall
```

Then revoke the device in Megan to invalidate its enrollment token. To remove the locally
protected token, delete `$env:LOCALAPPDATA\MeganAgent` after revoking the device.

## Worker configuration

Public variables in `wrangler.toml`:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY` (the Supabase publishable key)

Cloudflare Worker secrets:
- `MEGAN_ENCRYPTION_KEY` — 32-byte hexadecimal AES-GCM key for user-owned provider credentials.
- `COMPOSIO_API_KEY` — scoped Composio Platform project key for session management and session tool execution.

Keep both secrets exclusively in Cloudflare Worker secrets. Never commit them to GitHub, store them in Supabase, or expose them to browser code. Megan derives each Composio session owner from the verified Supabase Auth identity.

## Application routes

- `/` is the public product landing page; it does not render sign-in controls.
- `/login` hosts Google OAuth authentication only, with an optional remembered-device preference.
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

## Megan's neural JARVIS-style voice

The command centre uses **Kokoro 82M** through the Apache-2.0 `kokoro-js` runtime. Its default profile is **George (British English, `bm_george`)**, delivered at a measured pace. Users can switch among the supported British English voices from the command bar; each signed-in account's choice is saved separately on that device.

Speech synthesis runs in a dedicated browser worker, not on the UI thread. The quantized model is downloaded on first use and then reused from the browser's model cache. No speech-provider API key is required and Megan does not upload chat text to a separate TTS vendor for this voice. If the model cannot load or browser audio is blocked, Megan falls back to an installed British English browser voice. The voice is an original synthetic assistant profile inspired by a composed, precise, cinematic computer-assistant style; it is not a copy of a film actor's voice performance.

For deployments that need a centrally hosted alternative, Megan can also connect to a self-hosted OpenAI-compatible `POST /audio/speech` engine. Piper can be served through compatible wrappers, with individual voice licences checked separately; OpenVoice V2 can be served behind a compatible adapter. XTTS-v2 is not offered as a default commercial engine because its model weights use the non-commercial Coqui Public Model License.


**Screenshot privacy:** Megan's Windows agent captures only the primary display. Screenshot actions are classified as sensitive and require explicit approval before the device receives the capture job. Captured JPEGs are limited to 2 MiB and stored in a private Supabase Storage bucket with user/task-scoped metadata. The task panel retrieves previews through an authenticated, owner-checked Worker endpoint; object URLs are kept in browser memory only and released when the session changes. Account deletion removes the user's stored screenshot objects before deleting the Auth identity. Capture uses the documented Windows screen-capture API; the implementation is not obfuscated or modified to bypass antivirus scanning.
