# Megan Windows companion

The companion is Megan's paired, native Windows control agent. It connects to the Cloudflare Worker over HTTPS and accepts only typed, validated operations from the authenticated workspace. It is deliberately not an unrestricted remote shell.

## Pair this computer

1. Sign in to Megan with Google and open **Connections → Windows companion**.
2. Generate a one-time pairing code for this computer. The code expires after ten minutes and can be used once.
3. Download and run `Megan-Windows-Companion.exe --pair` on the Windows computer.
4. Paste the pairing code at the secure prompt. The device credential is stored using Windows DPAPI for the current Windows user; it is not printed or passed in command-line arguments.
5. Keep the companion running while Megan needs to control the PC. Close the companion to stop polling.
6. In Megan's paired-device list, choose the execution mode for that computer. The selected mode is persisted in the workspace database and returned to the companion on every claim.

## Execution modes

- **X-Mode:** routine, supported local PC operations can run immediately on that paired computer.
- **Work Mode:** every PC operation must be approved in Megan's approval inbox before the companion can claim it.
- In both modes, deleting a file and closing a window always require explicit approval.
- A mode change applies to future task claims. A task already executing may finish; revoke the device to stop future claims immediately.

## Use it from Megan chat or voice

After pairing and selecting a mode, give Megan direct commands such as “Open Word”, “Open Downloads folder”, “List files in Documents”, “Search for invoice in Downloads”, “Take a screenshot”, “Set volume to 35%”, or “Type into active window: Hello”. Megan turns supported explicit requests into typed operations and reports the queued/approval state. The actual result appears in the activity log after the companion reports completion. You can also submit operations from the Connections page.

## Supported Windows operations

- Launch the fixed application allowlist: Notepad, Calculator, File Explorer, Visual Studio Code, Microsoft Edge, Google Chrome, Word, Excel, PowerPoint and Outlook.
- Open HTTP/HTTPS websites in the default browser.
- List folders, search file names, read text files up to 1 MB, create folders, create new text files up to 1 MB, copy files and move files.
- Delete an individual file only after approval. Folder deletion and recursive deletion are not supported.
- File access is confined to the current Windows user's Desktop, Documents, Downloads, Pictures, Music and Videos folders. Path traversal and symlinks resolving outside those roots are rejected. Existing files are not overwritten by the create operation.
- Type text into the focused window; send a limited allowlist of keyboard shortcuts; click screen coordinates; scroll; focus a window by title; close a window only after approval.
- Capture the screen and save the image under `Pictures\Megan`.
- Read system telemetry, query Windows audio input/output device counts, set output volume, and play local WAV/MIDI files within the allowed user folders.

Arbitrary PowerShell, CMD, shell commands, arbitrary executables, software installation, credential extraction, unrestricted folder access, recursive deletion and silent overwrites are not exposed. The server checks the device mode and action decision; the companion independently checks the mode and sensitive-action approval before performing an operation. All claimed actions use a one-time server lease and return a result to Megan's audit trail.

## Run options

```powershell
Megan-Windows-Companion.exe --pair
Megan-Windows-Companion.exe --once
Megan-Windows-Companion.exe --poll-seconds 8
```

The default API is `https://megan.melyqratech.site`. HTTP and local API URLs are rejected. Credentials are stored beneath the current user's `%LOCALAPPDATA%\Megan` directory protected by DPAPI. Revoke a device in **Connections** to block future claims.
