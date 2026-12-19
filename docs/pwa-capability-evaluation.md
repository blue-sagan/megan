# Megan PWA and Windows capability evaluation

## Implemented in the web workspace

- Installable PWA metadata with exact-size 192px and 512px PNG icons.
- File launch handling for the supported attachment MIME types.
- `web+megan` protocol launch and Web Share Target, with validated and prefilled content (never auto-sent).
- Background Sync retry signal with online retry fallback.
- Account-scoped Notes workspace (local browser storage), Markdown export, and the `note_taking.new_note_url` launch target that opens a fresh note.

## Window Controls Overlay and Tabbed Display

The manifest now declares the ordered `display_override` preference `tabbed`, `window-controls-overlay`, then `standalone`. This is a capability negotiation, not proof that a given Edge/Windows build exposes both modes. The user agent falls back to `standalone` when a requested mode is unsupported. Final acceptance requires installing the generated MSIX on Windows 11 and checking the actual window chrome, title-bar safe area, tabs, resizing, maximize/restore and close controls. Do not mark either mode fully validated until that package test is recorded.

## Edge Side Panel

A separate Manifest V3 Edge extension is included under `edge-extension/`. It uses the `sidePanel` permission only, opens Megan in a new tab, and provides a small local quick-note surface. It must be loaded unpacked or packaged and installed in Edge before the user can use it. The older PWA `edge_side_panel` manifest opt-in is deliberately not declared: Microsoft marked that PWA sidebar feature as deprecated in July 2026. The extension Side Panel API is the supported implementation path for this checklist.

## Windows Widgets

A Windows 11 PWA-driven **Megan Quick Actions** widget is implemented using Microsoft's Edge PWA widget model. The manifest declares the widget and points to its Adaptive Card template and JSON data; `app-sw.js` handles widget install/resume/uninstall, refreshes the card, routes the three widget actions into Megan, and registers daily Periodic Background Sync when the browser permits it. The card contains no private account data. A 600×400 card preview image is included in the manifest. This PWA route does not require a separate C#/C++ provider or Visual Studio toolchain.

Remaining validation: install Megan as a PWA in Edge on Windows 11, add Megan Quick Actions from the Widgets Board, test all three actions, and confirm periodic sync registration on a device/browser profile that grants it. Microsoft documents the PWA widget route and service-worker lifecycle in its [Edge PWA widget guide](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/widgets).

## Push Notifications

The Web Push pipeline is implemented: a VAPID P-256 key pair is generated; the private key is stored as a Cloudflare Worker secret; the public key is exposed to the authenticated client; D1 stores subscriptions by Supabase user ID; the Worker encrypts and sends RFC 8291 payloads using `@block65/webcrypto-web-push`; the service worker displays notifications and validates click-through URLs; and the Notifications workspace supports enable, test and disable. Push payloads contain generic alerts only, not chat or file content. A test send from a real signed-in Edge device is still required to prove delivery through the browser's push service.

## Periodic Background Sync

The PWA widget registers a daily Periodic Background Sync task on widget installation and unregisters it on widget removal. The service worker refreshes the Adaptive Card when the periodic event is delivered. Registration is best-effort because browser engagement and permission rules can deny it. The existing message Background Sync and online retry fallback remain in place.

## Scope Extensions and related application

The app remains on the single `megan.melyqratech.site` origin, so cross-origin scope extensions are not needed. Microsoft Store related-app metadata is present. If the product later spans additional origins, each origin needs an explicit association and Windows package verification.

## Screenshot and package evidence

A genuine authenticated workspace screenshot must be captured from a signed-in Megan session. The current desktop browser was showing ChatGPT during the capture check, so no fabricated or unauthenticated image is accepted as a Megan workspace screenshot. PWABuilder and MSIX validation must use the production origin and the actual Partner Center identity.
