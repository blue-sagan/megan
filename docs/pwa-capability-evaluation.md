# Megan PWA and Windows capability evaluation

## Implemented in the web workspace

- Installable PWA metadata with exact-size 192px and 512px PNG icons.
- File launch handling for the supported attachment MIME types.
- `web+megan` protocol launch and Web Share Target, with validated and prefilled content (never auto-sent).
- Background Sync retry signal with online retry fallback.
- Account-scoped Notes workspace (local browser storage), Markdown export, and the `note_taking.new_note_url` launch target that opens a fresh note.

## Window Controls Overlay and Tabbed Display

The manifest now declares the ordered `display_override` preference `tabbed`, `window-controls-overlay`, then `standalone`. This is a capability negotiation, not proof that a given Edge/Windows build exposes both modes. Chromium currently describes desktop PWA tab strips as an experimental mode controlled by the `#enable-desktop-pwas-tab-strip` flag; the PWABuilder report card still flags Tabbed Display as a recommendation. The user agent falls back to WCO or `standalone` when tabbed mode is unsupported. Final acceptance requires installing the generated MSIX on Windows 11 and checking the actual window chrome, title-bar safe area, tabs, resizing, maximize/restore and close controls. Do not mark either mode fully validated until that package test is recorded. Reference: https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/flag_descriptions.h

## Edge Side Panel

A separate Manifest V3 Edge extension is included under `edge-extension/`. It uses the `sidePanel` permission only, opens Megan in a new tab, and provides a small local quick-note surface. It must be loaded unpacked or packaged and installed in Edge before the user can use it. The older PWA `edge_side_panel` manifest opt-in is deliberately not declared: Microsoft marked that PWA sidebar feature as deprecated in July 2026. The extension Side Panel API is the supported implementation path for this checklist.

## Windows Widgets

A Windows 11 PWA-driven **Megan Quick Actions** widget is implemented using Microsoft's Edge PWA widget model. The manifest declares the widget and points to its Adaptive Card template and JSON data; `app-sw.js` handles widget install/resume/uninstall, refreshes the card, routes the three widget actions into Megan, and registers daily Periodic Background Sync when the browser permits it. The card contains no private account data. A 600 by 400 card preview image is included in the manifest. This PWA route does not require a separate C#/C++ provider or Visual Studio toolchain.

Remaining validation: install Megan as a PWA in Edge on Windows 11, add Megan Quick Actions from the Widgets Board, test all three actions, and confirm periodic sync registration on a device/browser profile that grants it. Microsoft documents the PWA widget route and service-worker lifecycle in its [Edge PWA widget guide](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/widgets).

## Push Notifications

The Web Push pipeline is implemented: a VAPID P-256 key pair is generated; the private key is stored as a Cloudflare Worker secret; the public key is exposed to the authenticated client; D1 stores subscriptions by Supabase user ID; the Worker encrypts and sends RFC 8291 payloads using `@block65/webcrypto-web-push`; the service worker displays notifications and validates click-through URLs; and the Notifications workspace supports enable, test and disable. Push payloads contain generic alerts only, not chat or file content. A test send from a real signed-in Edge device is still required to prove delivery through the browser's push service.

## Periodic Background Sync

The PWA widget registers a daily Periodic Background Sync task on widget installation and unregisters it on widget removal. The service worker refreshes the Adaptive Card when the periodic event is delivered. Registration is best-effort because browser engagement and permission rules can deny it. The existing message Background Sync and online retry fallback remain in place.

## Scope Extensions and related application

The app remains on the single `megan.melyqratech.site` origin, so cross-origin scope extensions are not needed. Microsoft Store related-app metadata is present. If the product later spans additional origins, each origin needs an explicit association and Windows package verification.

## MSIX packaging and Windows installation

The live PWABuilder report card validates the manifest and recognizes the implemented capabilities, but its Windows package endpoint `https://pwabuilder-windows-docker.azurewebsites.net/msix/generatezip` returned HTTP 202 with the generic Azure App Service Container startup page on five consecutive POST attempts. No package archive was returned. This is an upstream service outage, not a manifest validation error. The PWABuilder Windows package generator source confirms modern Store packages depend on Microsoft's private `pwa_builder.exe`, which is not publicly available for an independent local build; the web UI, CLI and GitHub Action all call the same hosted generator. See https://github.com/pwa-builder/PWABuilder/issues/5974. Retry package generation when the service recovers; do not substitute an unverified classic package for the modern Windows 11 package.

## Screenshot and package evidence

A genuine authenticated workspace screenshot has now been captured from the signed-in Megan desktop session. The account identity was redacted, and the 1280 x 720 PNG is stored at `public/screenshots/megan-workspace-desktop.png` and declared as a wide top-level manifest screenshot. This source change is merged to `main` but is not yet deployed: the production manifest still lacks the screenshot entry, and the new image URL currently falls through to the SPA HTML shell. PWABuilder and MSIX validation must use the production origin and the actual Partner Center identity. After a real package is generated, install it on the target Windows edition and verify file/protocol/share launch, Widgets Board integration, WCO/tabbed behavior and push delivery before calling Store readiness complete.


## Current verification - 19 December 2026

Production was checked from the connected Windows PC over HTTPS:

- `/manifest.webmanifest`, `/app-sw.js`, `/megan-icon-192.png`, and `/megan-icon-512.png` all returned HTTP 200.
- The live manifest contains the improved Megan AI Workspace name and description, both PNG icon sizes, file handlers, share target, `web+megan` protocol handler, note-taking launch URL, and the Quick Actions widget.
- The live service worker contains widget lifecycle and refresh handlers, Periodic Background Sync, Background Sync, push delivery, and notification-click routing.
- Cloudflare confirms the `VAPID_PRIVATE_KEY` secret binding exists. The D1 `push_subscriptions` table and `0001_create_push_subscriptions.sql` migration are present. The table currently has zero subscriptions, so a real push delivery test still needs a signed-in device to enable notifications.
- Latest source verification on `main` (`e490d9320c34d1eef999fac9d8752a1aed532de0`): **524 tests passed, 0 failed**; both GitHub Actions workflows passed. The React production build completed after transforming 2,230 modules; it emitted a non-fatal import.meta/IIFE warning from the Kokoro dependency. Browser app and Worker syntax checks passed.
- The Edge extension is source-complete and covered by CI, but has not yet been installed through Edge's Extensions UI or submitted to Edge Add-ons.
- The source manifest now includes one genuine authenticated desktop workspace screenshot (1280 x 720, wide). It is not yet present in production because the source change has not been deployed. The widget preview remains a separate asset and is not counted as a workspace screenshot.
- The connected PC reports Edge 159.0.4402.55 and has the Windows Web Experience package installed. A package inventory found iHotel Africa installed but no Megan MSIX package or Megan Start-menu shortcut. The authenticated workspace was observed in Brave; Edge PWA installation and Edge-specific authentication remain unverified. OS product-name and build metadata are inconsistent, so the Windows 11 Widgets Board and packaged-app checks are not marked complete.

## Remaining release acceptance

1. Deploy the merged screenshot/manifest change, then verify the live manifest and PNG response content type.
2. Install the PWA in Edge on the target Windows edition and verify file, protocol, share, Notes, Widgets Board, Window Controls Overlay, and Tabbed Display behavior.
3. Install the Edge side-panel extension in Edge and test all shortcuts and local quick notes.
4. Enable push notifications on a signed-in device and verify an actual delivered notification and click-through.
5. Generate and inspect the Windows MSIX using the exact Partner Center identity; install and test it before Store submission.

Do not claim full Microsoft Store readiness until these device- and package-level checks have passed. Production deployment remains manual; no deployment is triggered automatically by these checks.
