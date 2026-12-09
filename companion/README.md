# Cassie Windows Companion

This local bridge connects the Melyqra Jarvis dashboard to OpenJarvis and a small set of local desktop tools. It must bind to loopback only. Every tool action requires a separate explicit approval in the dashboard.

1. Start OpenJarvis locally (default API: `http://127.0.0.1:8000`).
2. Run `scripts/run-companion.ps1` from the repository root. It creates a cryptographically random, one-session bearer token and prints it once.
3. Paste the token into the dashboard while the PowerShell window is running.

Available approved tools: launch Calculator/Notepad/Paint/File Explorer, open HTTP(S) URLs, list configured folders, read safe text files (up to 256 KB), and create new text files (up to 1 MB) without overwriting. Shell execution and arbitrary code execution are not available. File access defaults to Documents, Downloads, and Desktop; set `CASSIE_ALLOWED_PATHS` to a path-separated allowlist to customize it.

Do not bind to 0.0.0.0 or expose port 8766 publicly. Pairing and token rotation are planned.
