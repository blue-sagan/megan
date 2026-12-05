# Megan AI for Windows

Megan Desktop is a standalone Windows x64 application. It opens the existing Megan Cloudflare workspace in its own Electron desktop window; it does not open a normal browser tab and does not install a local AI model.

## Sign in

1. Install and launch Megan AI.
2. Choose Continue with Google.
3. Complete Google sign-in in your default browser.
4. The browser returns a short-lived, one-use authorization code to Megan Desktop. The desktop app exchanges it using PKCE and stores the resulting secure, HTTP-only session cookie in its own application session.
5. Megan opens your workspace in its own window.

Google sign-in is deliberately completed in the system browser rather than an embedded web view. The OAuth handoff code expires quickly, is single-use, and is bound to a verifier held only by the desktop process.

## Voice

The desktop window requests microphone access only for https://megan.melyqratech.site. Megan's Cloudflare Whisper endpoint performs speech transcription; spoken replies use the desktop Chromium speech-synthesis engine.

## Security

- Electron context isolation, sandboxing, disabled Node integration and web security are enabled.
- Renderer code receives only one narrow IPC action: start Google sign-in.
- The desktop main process validates the Megan custom protocol callback and exchanges a PKCE-protected one-time code.
- No API keys are embedded in the installer.
- The app connects to the existing Cloudflare service; it does not copy customer data into a local database.
- The installer is not code-signed in this initial release. Do not disable Windows Defender or SmartScreen to install it.

## Build locally

From this folder, using Node.js 22:

```powershell
npm install
npm test
npm run dist
```

The installer is written to dist/Megan-Setup-1.0.0-win-x64.exe.

## Scope

This package is a standalone desktop client, not yet a privileged Windows automation companion. It does not execute PowerShell, inspect local files, control other applications, or bypass Megan's approval and security policies.
