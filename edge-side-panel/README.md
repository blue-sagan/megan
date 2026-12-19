# Megan AI — Microsoft Edge Side Panel

This is a lightweight Manifest V3 browser extension that registers a **real Microsoft Edge Side Panel**. It provides safe shortcuts into Megan without embedding the authenticated application in a third-party frame.

## Shortcuts

- Open workspace: `https://megan.melyqratech.site/app`
- New chat: `/app?megan_action=new_chat`
- Notes: `/app?megan_action=notes`
- Sign in: `/login`

Each action opens a new Megan tab. Authentication and all private data remain inside Megan's normal origin and sign-in flow.

## Install locally in Microsoft Edge

1. Open `edge://extensions`.
2. Turn on **Developer mode**.
3. Select **Load unpacked**.
4. Select this repository's `edge-side-panel` directory.
5. Pin or open the Megan extension, then choose the Side Panel icon.

The extension requires only the `sidePanel` permission. It does not request access to browsing history, cookies, page contents, microphone, or credentials.

## Publishing

This companion is separate from the Megan PWA/MSIX package. To distribute it through Microsoft Edge Add-ons, submit the `edge-side-panel` directory as an Edge extension package and complete Microsoft's extension review. It is not automatically installed by the PWA or Microsoft Store package.
