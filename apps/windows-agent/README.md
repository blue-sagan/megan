# Megan Windows companion

The companion is an optional native Windows process that connects to the Megan Cloudflare Worker over HTTPS. It is **not** an unrestricted remote shell.

## Pair this computer

1. Sign in to Megan with Google and open **Connections → Windows companion**.
2. Enter a friendly device name and select **Generate one-time pairing code**. The code expires after ten minutes and works once.
3. Download and run `Megan-Windows-Companion.exe --pair` on the Windows computer.
4. Paste the pairing code at the secure prompt. The executable stores the returned device credential using Windows DPAPI for the current Windows user. The credential is not written in plaintext, printed, or passed in command-line arguments.
5. Keep the companion running when you want Megan to receive approved app-launch requests. Close the console to stop polling.

If the credential is lost, generate a new pairing code. Revoke a device from **Connections → Windows companion** to stop its future API access.

## Current allowlist and approval boundary

The only supported actions are launches of Notepad, Calculator, File Explorer and Visual Studio Code (when `code` is on PATH). Every launch request is sent to the Megan approval inbox and is not claimed until a workspace user approves it. The device then claims it with a one-time server lease and reports the result.

There is no PowerShell, shell command, arbitrary executable, file read/write, keyboard/mouse automation, software installation, payment, or unattended task execution. The server rejects unknown action types and app identifiers. Revoking a device prevents subsequent claims; a program that has already been launched cannot be remotely terminated by this initial release.

## Run options

```powershell
Megan-Windows-Companion.exe --pair
Megan-Windows-Companion.exe --once
Megan-Windows-Companion.exe --poll-seconds 8
```

The default API is `https://megan.melyqratech.site`. HTTP and local API URLs are rejected. Credentials are stored beneath the current user's `%LOCALAPPDATA%\Megan` directory protected by DPAPI.
