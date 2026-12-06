# Megan Google OAuth Verification Demo

## Purpose

Prepare a genuine screen recording for Google's OAuth verification review. This is a recording runbook, not fabricated evidence. Record the real Megan application and real Google consent flow using an authorized test Google account.

## Repository and safety

- Application: `blue-sagan/megan`
- Production URL: `https://megan.melyqratech.site`
- Do not record an unverified-scope consent flow against production traffic.
- Use a dedicated staging deployment and a dedicated Google OAuth Web client/project for the recording.
- Keep staging D1 and R2 isolated from production.
- Never place client secrets, refresh tokens, access tokens, session cookies, or personal inbox contents in the recording.
- Use a test Google account containing only deliberately created demo messages, calendar events, and Drive files.
- The Google unverified-app warning/interstitial is expected for the authorized test account and should be shown as Google instructs.

## Scope inventory verified against the current Worker source

The current authorization URL requests these five scopes:

| Scope | Why Megan requests it | Demonstration |
|---|---|---|
| `openid` | Authenticate the Google identity using OpenID Connect | Complete Google sign-in and show Megan recognizes the signed-in account |
| `email` | Associate the authenticated account with its Megan workspace | Show the connected account identity in Megan (mask part of the address if desired) |
| `https://www.googleapis.com/auth/gmail.readonly` | Retrieve Gmail messages for inbox summaries and message context | Open Megan's Gmail integration and display a demo message's sender, subject and snippet |
| `https://www.googleapis.com/auth/calendar.readonly` | Retrieve calendar events for schedule awareness and planning | Open Megan's Calendar integration and display a deliberately created demo event |
| `https://www.googleapis.com/auth/drive.metadata.readonly` | List Drive file metadata so Megan can find and reference user files without reading or editing file contents through this scope | Open Megan's Drive integration and display demo file names, types and modified dates |

**Important:** The current code also requests the Drive metadata scope. Do not omit it from the Google verification submission or the video if it remains enabled in the deployed OAuth client. Confirm the final requested-scope list in Google Cloud Console before recording.

## Staging prerequisites

1. Create a separate Google Cloud project for OAuth verification testing, or a separate OAuth Web client that is restricted to the staging redirect URI.
2. Configure the OAuth consent screen with Megan's exact product name, logo, homepage, privacy policy and terms URLs.
3. Add the recording account as a test user while the app is in Testing.
4. Register the exact staging callback URL in Authorized redirect URIs. Do not reuse the production callback.
5. Configure staging Worker secrets independently: Google client ID, Google client secret, and a fresh 32-byte token-encryption key. Set secrets through Cloudflare's secret manager, never commit them.
6. Set the staging Worker redirect URI to its own callback URL and confirm the preview/staging D1 and R2 bindings point only to staging resources.
7. Verify that the staging build displays Megan branding and that the Gmail, Calendar and Drive metadata read features are working before recording.
8. Confirm the Google Cloud Console scope list matches the five scopes above. If any scope is not genuinely used by the shipped app, remove it from the authorization request and verification submission rather than demonstrating a placeholder.

## Recording storyboard and spoken narration

Record in 16:9 landscape at 1080p or the highest practical screen-capture quality. Keep browser zoom at 100%, close unrelated tabs and notifications, and use a clean test account. Do not edit out the consent flow or warning screen.

### 1. Introduce Megan

**On screen:** Megan staging URL, landing page, then app dashboard. Show the application name and that this is the staging environment.

**Narration:** “This is Megan, an AI assistant developed by Melyqra Tech. This demonstration shows how Megan uses the Google permissions requested for its Google Workspace integration.”

### 2. Start Google sign-in

**On screen:** Click the real Google sign-in control. Show the Google account chooser and select the designated test account.

**Narration:** “Megan uses Google sign-in to authenticate the user and associate the Google account with the correct Megan workspace.”

### 3. Show the unverified-app warning and consent screen

**On screen:** Show the Google unverified-app interstitial for the test account, then proceed using the authorized test account. Show the full consent screen and all requested permissions. Do not hide or crop the scope descriptions.

**Narration:** “The Google consent screen lists the permissions Megan is requesting. The identity scopes are used for sign-in and account association. The remaining permissions are read-only access to Gmail, Calendar and Drive file metadata.”

### 4. Demonstrate Gmail

**On screen:** Return to Megan, open the Gmail integration, refresh or load the test inbox, and open a deliberately created test message. Show sender, subject and snippet. Do not send, delete, label or modify any message.

**Narration:** “Megan uses the Gmail read-only permission to retrieve message information so the user can ask for inbox summaries and context. Megan does not use this permission to send or modify email.”

### 5. Demonstrate Calendar

**On screen:** Open Megan's Calendar integration and load a deliberately created test event. Show its title and start/end times. Do not create, edit or delete events.

**Narration:** “Megan uses the Calendar read-only permission to retrieve events and help the user understand their schedule. This integration does not create or change calendar events.”

### 6. Demonstrate Drive metadata

**On screen:** Open Megan's Drive integration and list a deliberately created test file. Show only metadata returned by the integration, such as file name, MIME type and modified date. Do not open or download file contents in this scope demonstration.

**Narration:** “Megan uses the Drive metadata read-only permission to list and identify files, allowing the user to find relevant documents. This scope is limited to file metadata and does not grant Megan permission to edit Drive files.”

### 7. Close with least-privilege explanation

**On screen:** Return to Megan's integrations page and show Google connected. Do not display tokens, secrets or account security details.

**Narration:** “Megan requests only the Google permissions needed for these demonstrated features. Gmail and Calendar access is read-only, and Drive access is limited to file metadata. Users authorize the connection through Google's own consent screen.”

## Final quality and submission checklist

- [ ] Staging URL and staging OAuth client are used; production remains unchanged.
- [ ] Google branding, consent screen and unverified-app warning are shown in the actual recording.
- [ ] All requested scopes are visible on the consent screen.
- [ ] The test account is listed as an authorized test user.
- [ ] Gmail read-only functionality is demonstrated with a real test message.
- [ ] Calendar read-only functionality is demonstrated with a real test event.
- [ ] Drive metadata read-only functionality is demonstrated with a real test file.
- [ ] The identity scopes are explained in the sign-in sequence.
- [ ] No fabricated UI, simulated API responses, secrets, tokens or unrelated personal data appear.
- [ ] Video narration accurately describes the actual implemented behavior.
- [ ] The final video is reviewed from beginning to end before upload to Google Cloud Console.

## Recording limitation

A genuine OAuth consent screen requires an interactive Google account session and Google's live consent UI. It cannot be truthfully recreated with generated footage. Capture the actual browser session with a screen recorder, then edit only for clarity (trim dead time, add captions, and preserve the complete consent and feature-demonstration evidence).
