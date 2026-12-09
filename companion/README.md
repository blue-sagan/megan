# Megan Windows Companion

This local bridge connects the Megan dashboard to OpenJarvis and a small set of local desktop tools. It must bind to loopback only. Every tool action requires a separate explicit approval in the dashboard.

1. Start OpenJarvis locally (default API: `http://127.0.0.1:8000`).
2. Run `scripts/run-companion.ps1` from the repository root. It creates a cryptographically random, one-session bearer token and prints it once.
3. Paste the token into the Megan dashboard while the PowerShell window is running.

Available approved tools: launch Calculator/Notepad/Paint/File Explorer, open HTTP(S) URLs, list configured folders, read safe text files (up to 256 KB), and create new text files (up to 1 MB) without overwriting. Shell execution and arbitrary code execution are not available. File access defaults to Documents, Downloads, and Desktop; set `CASSIE_ALLOWED_PATHS` to a path-separated allowlist to customize it.

Do not bind to 0.0.0.0 or expose port 8766 publicly. Pairing and token rotation are planned.


## AI provider connections

Open **Model settings** in Megan after pairing the Windows companion. Add any OpenAI-compatible provider (OpenAI, Groq, OpenRouter, Together, Mistral-compatible gateways, or your own compatible endpoint), its API base URL, API key, and model IDs for fast, reasoning, coding, and vision tasks. Megan routes each prompt to the matching profile; choose **Megan · Auto-select** in the model selector.

Provider API keys are stored in the operating system credential vault through Python keyring (Windows Credential Manager on Windows), not in browser storage, the Supabase database, or the Cloudflare Worker. Provider metadata and model profile names are kept in the local user profile. Remove a provider from Model settings to delete its saved key. Use HTTPS for remote provider endpoints; plain HTTP is accepted only for loopback services.

The current provider adapter uses the OpenAI-compatible Chat Completions API. Anthropic's native Messages API and provider-specific multimodal payloads require a dedicated adapter; use an OpenAI-compatible gateway for those providers for now.

## App connections

Megan's app integrations are intended to use Composio Connect Links and connected accounts only. App OAuth credentials and refresh tokens should remain with Composio; Megan should not implement separate OAuth flows or store app tokens itself. Configure a Composio project API key and auth configurations before enabling app connections. The Composio project key is not an AI model key and is not interchangeable with provider API keys.


**Production security note:** The current local Connect Link flow verifies the signed-in Supabase user before starting authorization. Do not connect sensitive production accounts until Composio callback identity verification is configured and its verifier callback is implemented for this deployment.
