# Install Melyqra Jarvis on Windows

The first release uses an installable Edge/Chrome app window plus the local Cassie companion. A signed standalone EXE installer is a later release milestone.

## Prerequisites

- Windows 10 or 11
- Python 3.11–3.13
- [uv](https://docs.astral.sh/uv/)
- A local inference engine configured in OpenJarvis (for example, Ollama)

## Install the local runtime

From a PowerShell window in the repository:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\scripts\setup-windows.ps1
```

Start the configured local model engine, then start OpenJarvis:

```powershell
jarvis serve
```

Open a second PowerShell window in the repository and run:

```powershell
.\scripts\run-companion.ps1
```

Copy the one-time token printed in that window. Keep the window open while Jarvis is in use.

## Install the dashboard as a desktop app

After the dashboard is deployed to its HTTPS Cloudflare address:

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
- The first release does not expose arbitrary shell commands or arbitrary code execution.
- Native packaging, background startup, device pairing, and persistent audit history are not yet included.
