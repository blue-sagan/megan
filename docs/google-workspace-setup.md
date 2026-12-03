# Google Workspace connection setup

This change adds Google OAuth for the Megan production Worker. It requests read-only access to Gmail and Google Calendar. It does not send email, create or modify calendar events, or share data with another account.

## 1. Google Cloud project

1. Open the Google Cloud Console and select or create the project that will own Megan's OAuth client.
2. Enable **Gmail API** and **Google Calendar API**.
3. Configure the OAuth consent screen and add the Google account used to test Megan as a test user if the app is still in testing.
4. Create an OAuth client ID with application type **Web application**.
5. Add this exact authorized redirect URI:

```text
https://megan.melyqratech.site/api/connections/google/callback
```

6. Keep the client ID and client secret private. Do not commit them to GitHub or paste them into Megan chat.

## 2. Configure Worker secrets

Run these commands from `cloudflare/worker` in the Megan repository:

```powershell
npx wrangler secret put GOOGLE_CLIENT_ID --config wrangler.jsonc
npx wrangler secret put GOOGLE_CLIENT_SECRET --config wrangler.jsonc
```

Generate a 32-byte AES-GCM encryption key locally (PowerShell 7):

```powershell
$keyBytes = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
$key = [Convert]::ToBase64String($keyBytes)
$key | npx wrangler secret put GOOGLE_TOKEN_ENCRYPTION_KEY --config wrangler.jsonc
Remove-Variable key, keyBytes
```

Store a secure backup of the encryption key in an approved password manager. If this key is lost, previously encrypted Google tokens cannot be decrypted and users must reconnect. Never put the key in source control, a frontend environment variable, or a browser request.

## 3. Apply the D1 migration

The new schema is `migrations/0003_google_connections.sql`. Review the migration and confirm the target is the dedicated `megan-assistant` database from `wrangler.jsonc` before applying it:

```powershell
npx wrangler d1 migrations apply megan-assistant --remote --config wrangler.jsonc
```

Do not apply this migration to Melyqra Pay, iHotel or any other database.

## 4. Verify

After the Worker is deployed with the migration and secrets:

- Sign in to the protected Megan workspace.
- Open Connections and choose **Connect Google**.
- Review Google's consent screen and approve the read-only Gmail and Calendar scopes.
- Confirm both service cards show Connected.
- Use **Preview inbox** and **Upcoming calendar** to verify read-only access.
- Disconnect Google and confirm the status returns to Not connected.

## Security design

- OAuth state is random, hashed before storage, bound to the signed-in Cloudflare Access subject and expires after 10 minutes.
- PKCE S256 is required.
- Access and refresh tokens are encrypted with AES-GCM before D1 storage.
- Tokens are never returned by API responses or sent to the browser.
- Token refresh is server-side.
- Gmail reads message metadata and snippets only; it does not retrieve full message bodies.
- Calendar reads event summaries, times, location and provider link only; it does not return descriptions or attendee lists.
- Gmail sending and Calendar event creation/modification are not implemented.
- Google API endpoints are GET-only in this release.
- Disconnect attempts to revoke the provider refresh token, then deletes the stored encrypted credentials and outstanding OAuth states for the signed-in owner. If provider revocation fails, Megan reports that the remaining grant should be revoked from the Google Account security page.
