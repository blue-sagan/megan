# Install Melyqra Jarvis on Windows

Melyqra Jarvis has two Windows entry points: a native Tauri desktop app built from the pinned OpenJarvis frontend, and an installable Cloudflare PWA dashboard. A native installer build script is included; its Windows CI build is still being validated. Code signing and public release distribution are not configured yet.

## Prerequisites

- Windows 10 or 11
- Python 3.11–3.13
- [uv](https://docs.astral.sh/uv/)
- A local inference engine configured in OpenJarvis (for example, Ollama)
- For the native desktop build: Node.js 22.22+, npm 11.19+, Rust/MSVC, Visual Studio C++ Build Tools, and WebView2 Runtime

## Install the local runtime

From a PowerShell window in the repository:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\scripts\setup-windows.ps1
```

Start the configured local model engine, then start OpenJarvis:

```powershell
scripts/run-openjarvis.ps1
```

Open a second PowerShell window in the repository and run:

```powershell
.\scripts\run-companion.ps1
```

Copy the one-time token printed in that window. Keep the window open while Jarvis is in use.

## Build the native desktop installer

Install Node.js 22.22+, npm 11.19+, Rust/MSVC, Visual Studio C++ Build Tools, and WebView2 Runtime. Then run:

```powershell
.\scripts\build-desktop.ps1
```

Install the generated MSI or NSIS package from `upstream/OpenJarvis/frontend/src-tauri/target/release/bundle/`. The branding overlay changes the submodule working tree; do not commit those changes inside the upstream submodule.

## Install the dashboard as a desktop app

After the dashboard is deployed to `https://jarvis.melyqratech.site`:

1. Open the address in Microsoft Edge.
2. Select **Settings and more (…) → Apps → Install this site as an app**.
3. Pin Melyqra Jarvis to Start or the taskbar.
4. Open the installed app and paste the companion token.
5. Choose one of the models discovered from OpenJarvis.

The browser may ask permission to connect to the local companion and to use the microphone. Allow microphone access only if you want voice input.

## Desktop action approvals

When Jarvis wants to launch an approved app, open a URL, list a folder, read a text file, or create a new text file, it shows the requested action and arguments. Nothing runs until you choose **Approve**. Choose **Deny** to reject it.

File access is read/write-limited to Documents, Downloads, and Desktop by default. Existing files cannot be overwritten. You can configure additional approved roots with `CASSIE_ALLOWED_PATHS`.

## Important

- Keep the companion bound to `127.0.0.1`; never expose port 8766 to the internet or a LAN.
- The token is generated for the current companion session and is not persisted by the dashboard.
- The Cassie companion does not expose arbitrary shell commands or arbitrary code execution. Review the upstream OpenJarvis agent/tool policy before enabling code-execution tools in the native app.
- Code signing, background startup, device pairing, persistent audit history, and production Cloudflare deployment are not yet configured.
