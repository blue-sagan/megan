# Megan

Megan is a clean Cloudflare-native AI workspace for `https://megan.melyqratech.site`. The only carry-forward visual asset is the user-approved Megan logo. No previous application source, backend bundles, provider credentials, or old migrations are reused.

## Architecture

- **Cloudflare Workers + Workers Assets** serve the UI and authenticated API.
- **Supabase Auth + Postgres** provide sign-in, private memories, and conversation history.
- **Companion continuity** uses private saved memories and recent conversation context to keep ongoing projects and preferences in view.
- **Shared provider and community skill library** includes 1,398 enabled platform skills across Google, Anthropic, Cloudflare, Vercel, Supabase, Netlify, Grok, Perplexity, Microsoft, independent software engineers, marketing authors, video/audio providers, and governed medical/scientific collections. It selects relevant playbooks per task and loads upstream `SKILL.md` files plus a bounded number of trusted local Markdown references on demand. User-imported skills remain private in Supabase.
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

Megan can operate your enrolled Windows session through its outbound-only device agent. In addition to system diagnostics and profile-scoped file operations, it can discover installed Start-menu apps, list visible windows, launch apps, capture a bounded private screenshot, click and scroll at verified screen coordinates, send a constrained key or shortcut, minimize/maximize/restore/close a window gracefully, and read or write text-only clipboard content. These controls can be combined into a bounded multi-step native desktop sequence or a reviewed PowerShell task. App launches, screen capture, clipboard reads, clicks, keys, window changes, typing, file changes, clipboard writes, sequences, and scripts require approval. Window actions fail closed when a unique visible target cannot be established or Windows does not grant foreground focus. The agent runs as your signed-in Windows user with limited privileges; it uses an outbound-only HTTPS connection and does not elevate to administrator.

### One-time connection and installation

1. Sign in at `https://megan.melyqrate.site/app`.
2. Open **Execution Center** and choose **Enroll Windows PC**. Copy the one-time enrollment token; Megan displays it only once. Keep it private and do not paste it into a chat, issue, or source file.
3. Open **Windows PowerShell** as your normal user (administrator privileges are not required) and run:

```powershell
$agent = "$env:USERPROFILE\Downloads\MeganDeviceAgent.ps1"

Invoke-WebRequest `
  "https://raw.githubusercontent.com/blue-sagan/megan/main/device-agent/MeganDeviceAgent.ps1" `
  -OutFile $agent

Unblock-File $agent
Set-ExecutionPolicy -Scope Process Bypass -Force
& $agent -Install
```

4. When prompted, paste the one-time token from Megan. PowerShell accepts it as a secure input. A successful installation prints **Megan device agent installed**. Return to Execution Center and confirm that the device status is **Active** and that its last-seen time updates.

The installer saves the token protected with Windows DPAPI for the current Windows user, registers a hidden Task Scheduler task, starts the agent immediately, and starts it again at the next sign-in. It checks in with Megan over HTTPS and polls for approved tasks. Do not run the script as a different Windows user from the one who enrolled the device.

### Update an already enrolled PC

After deploying a Megan release that changes device-agent capabilities, download the latest script from the command above again and run the same `& $agent -Install` command as the **same Windows user** who originally enrolled the PC. The installer reuses that user's DPAPI-protected device token, stops the old running agent, waits for it to exit, replaces the scheduled-task action with the newly downloaded script, and restarts the agent. A new enrollment is not normally required; if Windows cannot decrypt the saved token, the installer will ask for the original one-time token.

### Run tasks on the computer

1. In **Execution Center**, create a persistent task and select **My Windows device**, or use the **Windows PC** task mode in chat.
2. For simple requests, Megan selects an allow-listed native action from its response. In Execution Center you can also choose a device action manually. For broader automation, Megan can prepare a PowerShell script for review.
3. Keep **Require my approval before execution** enabled. Megan enforces approval for file changes, copying/moving files, opening URLs, launching applications, screen capture, clipboard reads/writes, clicks, key presses, window changes, text entry, desktop sequences, and PowerShell scripts—even if an autonomous mode is selected. Read-only system diagnostics and app/window discovery can run without approval.
4. Approve the task in the task queue. The result or error appears on the same task card.

Available Windows actions:

| Action | JSON arguments example |
|---|---|
| System information | `{}` |
| Disk usage | `{}` |
| Running processes | `{}` |
| Network status (approval required; reveals local IPv4, gateway and DNS details) | `{}` |
| Audio endpoints and Windows audio services (approval required) | `{}` |
| Request a system speaker test tone (approval required) | `{}` |
| Media and volume control (approval required) | `{"command":"play_pause"}` (also: next, previous, volume_up, volume_down, mute) |
| Discover installed applications | `{"query":"Spotify"}` (query optional) |
| List visible application windows | `{}` |
| List a folder | `{"relative_path":"Documents"}` |
| Read a text file | `{"relative_path":"Documents/notes.md"}` |
| Write a text file | `{"relative_path":"Documents/notes.md","content":"Meeting notes","overwrite":false}` |
| Create a folder | `{"relative_path":"Documents/Project"}` |
| Copy a file | `{"source_relative_path":"Documents/notes.md","destination_relative_path":"Documents/notes-copy.md","overwrite":false}` |
| Move a file | `{"source_relative_path":"Documents/draft.md","destination_relative_path":"Documents/Project/draft.md","overwrite":false}` |
| Open an HTTPS page | `{"url":"https://example.com"}` |
| Open an installed app (approval required) | `{"application":"Spotify"}` (exact Start-app name) |
| Type into one matching visible window (approval required) | `{"expected_title":"Spotify","text":"Search for jazz"}` (include `process_id` when needed to disambiguate) |
| Capture the current virtual desktop (approval required) | `{}` |
| Click a screen point in a verified window (approval required) | `{"expected_title":"Spotify","x":420,"y":320,"button":"left","clicks":1}` |
| Send a key or shortcut to a verified window (approval required) | `{"expected_title":"Spotify","key":"L","modifiers":["CTRL"]}` |
| Scroll a verified window (approval required) | `{"expected_title":"Spotify","x":420,"y":320,"direction":"down","ticks":3}` |
| Minimize, maximize or restore a window (approval required) | `{"expected_title":"Spotify","state":"minimize"}` |
| Close a window gracefully (approval required) | `{"expected_title":"Spotify"}` |
| Read the text clipboard (approval required) | `{}` |
| Write the text clipboard (approval required) | `{"text":"copied note"}` |
| Wait during an automation (1–15 seconds) | `{"seconds":2}` |
| Run a multi-step native desktop sequence (approval required; max 12 steps) | `{"steps":[{"action":"open_app","arguments":{"application":"Spotify"}},{"action":"wait","arguments":{"seconds":2}},{"action":"capture_screen","arguments":{}}]}` |
| Run a PowerShell automation script (always approval-gated; max 12 KB, 120-second timeout) | `{"script":"Get-ChildItem $env:USERPROFILE\\Documents | Select-Object Name,Length"}` |

File operations are confined to your Windows user profile, reject paths that traverse outside it or through symbolic links/reparse points, and do not delete files. Text-file reading/writing is restricted to an approved set of text formats and size limits; likely credential files are blocked. The app launcher uses the Windows Start-app catalogue and requires an exact installed-app name; a small set of legacy aliases remains available as a fallback. Text entry is limited to one visible window matching the requested title (and optional process ID); ambiguous matches, missing windows, or failure to obtain foreground focus cause the action to fail without sending keystrokes. A screenshot is returned with the virtual desktop bounds and the resized image dimensions; Megan passes the coordinate transform into vision chat so screenshot points can be mapped back to the real desktop coordinates, including multi-monitor offsets. Screenshot previews and their results remain private to the signed-in Megan account. Clipboard operations are text-only and capped at 6000 characters. A desktop sequence contains at most 12 native actions, executes in order, and stops on the first failure; screen capture is allowed only as the final sequence step. Closing a window sends a graceful close request and never force-kills its process. Running jobs check for user cancellation between steps and while a PowerShell script is active; the script runner polls about every two seconds, stops the PowerShell pipeline when cancellation is received, and has a 120-second hard timeout. If the companion cannot verify a running task's status because its connection is interrupted or its device token is revoked, it stops the current script/sequence safely; its final status is synchronized when connectivity returns. The PowerShell action can automate other installed applications and Windows tools within the current user's permissions, including scripts and UI automation when the desktop session is available. Every script is displayed for approval before execution, runs as the signed-in user, has a 120-second timeout, and blocks common direct UAC RunAs and destructive disk-formatting commands. The agent never receives an administrator token; Windows UAC remains in force. Do not approve scripts you do not understand; review any file, network, registry, or system changes before approving. Windows security controls remain in force. Destination files are not overwritten unless the task explicitly sets `overwrite: true`, and the task still requires approval.

### Stop or remove the agent

To remove its automatic startup task, run:

```powershell
& "$env:USERPROFILE\Downloads\MeganDeviceAgent.ps1" -Uninstall
```

Then, in Megan's **Execution Center**, revoke the Windows device to invalidate its enrollment token. To remove the locally protected token and its backup files from this Windows profile, delete `$env:LOCALAPPDATA\MeganAgent` after revoking the device.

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

## Megan's neural JARVIS-style voice

The command centre uses **Kokoro 82M** through the Apache-2.0 `kokoro-js` runtime. Its default profile is **George (British English, `bm_george`)**, delivered at a measured pace. Users can switch among the supported British English voices from the command bar; each signed-in account's choice is saved separately on that device.

Speech synthesis runs in a dedicated browser worker, not on the UI thread. The quantized model is downloaded on first use and then reused from the browser's model cache. No speech-provider API key is required and Megan does not upload chat text to a separate TTS vendor for this voice. If the model cannot load or browser audio is blocked, Megan falls back to an installed British English browser voice. Microphone input is OFF by default for each signed-in user. The user must enable it with the microphone control and grant the browser's microphone permission; that choice is saved locally per account and can be disabled at any time. Voice input uses the browser's supported speech-recognition implementation where available, which may use browser/platform services; it is not an on-device wake-word detector and Megan does not claim continuous background wake-word support. The voice is an original synthetic assistant profile inspired by a composed, precise, cinematic computer-assistant style; it is not a copy of a film actor's voice performance.

For deployments that need a centrally hosted alternative, Megan can also connect to a self-hosted OpenAI-compatible `POST /audio/speech` engine. Piper can be served through compatible wrappers, with individual voice licences checked separately; OpenVoice V2 can be served behind a compatible adapter. XTTS-v2 is not offered as a default commercial engine because its model weights use the non-commercial Coqui Public Model License.
