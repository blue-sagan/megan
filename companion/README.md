# Cassie Windows Companion

This local bridge connects the Melyqra Jarvis dashboard to the OpenJarvis server. It must bind to loopback only.

1. Start OpenJarvis locally (default API: `http://127.0.0.1:8000`).
2. Generate a private token in PowerShell:
   ```powershell
   $env:CASSIE_API_TOKEN = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()
   ```
3. Install and run:
   ```powershell
   uv sync
   uv run uvicorn cassie_companion.app:app --host 127.0.0.1 --port 8766
   ```
4. Paste the token into the dashboard.

Do not bind to 0.0.0.0 or expose port 8766 publicly. Pairing and token rotation are planned.
