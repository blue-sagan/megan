# Megan AI Edge Side Panel

A Microsoft Edge Manifest V3 extension that registers a native browser side panel.

## Features

- Open the authenticated Megan workspace.
- Start a new Megan chat.
- Open Megan Notes.
- Open the Megan sign-in page.
- Create, edit, and store up to 100 local quick notes in the extension.

Workspace shortcuts open Megan in a new tab. Authentication and private account data remain on Megan's own origin. Local quick notes remain in the extension's browser storage and are not synced to the Megan account.

## Install locally in Microsoft Edge

1. Open `edge://extensions`.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Select this repository's `edge-extension` directory.
5. Pin the extension and click its toolbar icon to open the side panel.

The extension requests only the `sidePanel` permission. It does not request browsing history, cookies, page contents, microphone, or credential access.

## Publishing

This extension is separate from the Megan PWA/MSIX package. To distribute it through Microsoft Edge Add-ons, package this directory and submit it through the Edge Add-ons developer portal for review.
