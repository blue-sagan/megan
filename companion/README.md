# Cassie Windows Companion

This local bridge connects the Melyqra Jarvis dashboard to the OpenJarvis server. It must bind to loopback only.

1. Start OpenJarvis locally (default API: `http://127.0.0.1:8000`).
2. Run `scripts/run-companion.ps1` from the repository root. It creates a cryptographically random, one-session bearer token and prints it once.
3. Paste the token into the dashboard while the PowerShell window is running.

Do not bind to 0.0.0.0 or expose port 8766 publicly. Pairing and token rotation are planned.
