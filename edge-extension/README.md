# Megan AI Edge Side Panel

This is a separate Microsoft Edge Manifest V3 extension. It is not bundled into the PWA manifest.

## Install for local testing

1. Open `edge://extensions` in Microsoft Edge.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Select this `edge-extension` directory.
5. Pin the extension and click its toolbar icon to open the side panel.
6. Test the Open App link and create/edit quick notes.

The extension requests only the `sidePanel` permission. Quick notes are stored in the extension's local browser storage and are separate from Notes in the Megan workspace. No remote site host permissions are requested. For production distribution, package and submit the extension through the Microsoft Edge Add-ons portal separately.
