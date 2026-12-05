import { createPkcePair } from "./google-oauth.js";
import { decryptProviderSecret, encryptProviderSecret } from "./provider-vault.js";

const APP_ORIGIN = "https://megan.melyqratech.site";
const REDIRECT_URI = APP_ORIGIN + "/api/workspace/microsoft/callback";
const GRAPH_ORIGIN = "https://graph.microsoft.com/v1.0";
const MICROSOFT_SCOPES = Object.freeze([
  "openid", "profile", "email", "offline_access", "User.Read", "Mail.Read", "Calendars.ReadBasic", "Tasks.Read", "Contacts.Read"
]);
const CLIENT_ID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const TENANT_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const AUTHORITY_ALIASES = new Set(["common", "organizations", "consumers"]);
const fail = (message, status) => Object.assign(new Error(message), { status });

function validateTenantId(value) {
  if (typeof value !== "string" || !value || value.length > 160) throw fail("The active workspace could not be identified.", 400);
}

function validateClientId(value) {
  if (typeof value !== "string" || !CLIENT_ID_PATTERN.test(value.trim())) {
    throw fail("Enter the Microsoft Entra application (client) ID as a GUID.", 422);
  }
  return value.trim().toLowerCase();
}

function validateClientSecret(value) {
  if (typeof value !== "string" || value.trim().length < 8 || value.trim().length > 512) {
    throw fail("Enter a valid Microsoft Entra client secret value.", 422);
  }
  return value.trim();
}

function validateAuthority(value) {
  const authority = typeof value === "string" && value.trim() ? value.trim().toLowerCase() : "common";
  if (!AUTHORITY_ALIASES.has(authority) && !TENANT_PATTERN.test(authority)) {
    throw fail("Choose common, organizations, consumers or a valid Microsoft tenant ID.", 422);
  }
  return authority;
}

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function hashState(value) {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

function newState() {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function microsoftAuthUrl({ authority, clientId, state, challenge }) {
  const url = new URL("https://login.microsoftonline.com/" + authority + "/oauth2/v2.0/authorize");
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    response_mode: "query",
    scope: MICROSOFT_SCOPES.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account"
  }).toString();
  return url.toString();
}

async function tokenRequest({ authority, form, fetchImpl }) {
  let response;
  try {
    response = await fetchImpl(
      "https://login.microsoftonline.com/" + authority + "/oauth2/v2.0/token",
      {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams(form),
        signal: AbortSignal.timeout(12000)
      }
    );
  } catch {
    throw fail("Microsoft identity could not be reached. Try again shortly.", 502);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.access_token !== "string" || !payload.access_token) {
    if (payload.error === "invalid_grant" || payload.error === "invalid_client") {
      throw fail("Microsoft rejected the OAuth code or app credentials. Check the client secret and redirect URI.", 422);
    }
    throw fail("Microsoft authorization could not be completed.", 502);
  }
  return payload;
}

async function graphRequest(path, accessToken, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(GRAPH_ORIGIN + path, {
      method: "GET",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + accessToken,
        Accept: "application/json",
        Prefer: 'outlook.timezone="UTC"'
      },
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw fail("Microsoft Graph could not be reached. Try again shortly.", 502);
  }
  if (!response.ok) {
    if (response.status === 401) throw fail("Microsoft authorization expired. Reconnect Outlook.", 401);
    if (response.status === 403) throw fail("Microsoft denied access. Reconnect and grant Mail.Read, Calendars.ReadBasic, Tasks.Read and Contacts.Read.", 403);
    if (response.status === 429) throw fail("Microsoft Graph rate limit reached. Try again shortly.", 429);
    throw fail("Microsoft Graph could not complete the read-only request.", 502);
  }
  const payload = await response.json().catch(() => null);
  if (!payload || typeof payload !== "object") throw fail("Microsoft Graph returned an unexpected response.", 502);
  return payload;
}

export function workspaceMicrosoftStatus(app, connection) {
  const configured = Boolean(app && typeof app.client_id === "string" && typeof app.encrypted_client_secret === "string");
  const connected = Boolean(connection && typeof connection.encrypted_refresh_token === "string" && connection.encrypted_refresh_token.length > 0);
  return {
    configured,
    connected,
    email: connected && typeof connection.email === "string" ? connection.email : null,
    display_name: connected && typeof connection.display_name === "string" ? connection.display_name : null,
    mode: "read_only"
  };
}

export async function startWorkspaceMicrosoftOAuth({
  db, tenantId, userId, clientId, clientSecret, authority = "common", encryptionKey, now = new Date()
}) {
  if (!db) throw fail("Workspace storage is unavailable.", 503);
  validateTenantId(tenantId);
  if (typeof userId !== "string" || !userId) throw fail("The signed-in workspace user could not be identified.", 401);
  const normalizedClientId = validateClientId(clientId);
  const secret = validateClientSecret(clientSecret);
  const normalizedAuthority = validateAuthority(authority);
  const encryptedSecret = await encryptProviderSecret(secret, encryptionKey);
  const timestamp = now.toISOString();
  await db.prepare(
    "INSERT INTO tenant_microsoft_app_credentials(tenant_id,client_id,encrypted_client_secret,authority,redirect_uri,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET client_id=excluded.client_id,encrypted_client_secret=excluded.encrypted_client_secret,authority=excluded.authority,redirect_uri=excluded.redirect_uri,updated_at=excluded.updated_at"
  ).bind(tenantId, normalizedClientId, encryptedSecret, normalizedAuthority, REDIRECT_URI, timestamp).run();

  const state = newState();
  const pkce = await createPkcePair();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
  const encryptedVerifier = await encryptProviderSecret(pkce.verifier, encryptionKey);
  await db.prepare(
    "INSERT INTO tenant_microsoft_oauth_states(state_hash,tenant_id,started_by,encrypted_code_verifier,created_at,expires_at) VALUES(?,?,?,?,?,?)"
  ).bind(await hashState(state), tenantId, userId, encryptedVerifier, timestamp, expiresAt).run();

  return {
    authorization_url: microsoftAuthUrl({
      authority: normalizedAuthority,
      clientId: normalizedClientId,
      state,
      challenge: pkce.challenge
    }),
    redirect_uri: REDIRECT_URI
  };
}

export async function completeWorkspaceMicrosoftOAuth({
  request, db, tenantId, userId, encryptionKey, fetchImpl = fetch, now = new Date()
}) {
  if (!db) throw fail("Workspace storage is unavailable.", 503);
  validateTenantId(tenantId);
  const url = new URL(request.url);
  if (url.origin !== APP_ORIGIN || url.pathname !== "/api/workspace/microsoft/callback") {
    throw fail("Microsoft OAuth callback hostname or path is invalid.", 403);
  }
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const providerError = url.searchParams.get("error");
  if (!state || state.length > 256) throw fail("Microsoft OAuth state is missing or invalid.", 400);
  const stateHash = await hashState(state);
  const pending = await db.prepare(
    "DELETE FROM tenant_microsoft_oauth_states WHERE state_hash=? AND tenant_id=? AND started_by=? AND expires_at>? RETURNING tenant_id,started_by,encrypted_code_verifier,expires_at"
  ).bind(stateHash, tenantId, userId, now.toISOString()).first();
  if (!pending) throw fail("Microsoft OAuth state is invalid, expired, already used or belongs to another signed-in user. Start the connection again.", 400);

  if (providerError) return Response.redirect(APP_ORIGIN + "/app?microsoft=denied", 302);
  if (!code || code.length > 4096) throw fail("Microsoft OAuth callback is missing the authorization code.", 400);
  const app = await db.prepare(
    "SELECT client_id,encrypted_client_secret,authority,redirect_uri FROM tenant_microsoft_app_credentials WHERE tenant_id=?"
  ).bind(tenantId).first();
  if (!app?.client_id || !app?.encrypted_client_secret || !app?.authority || app.redirect_uri !== REDIRECT_URI) {
    throw fail("Microsoft app registration is not configured for this workspace.", 503);
  }
  const clientSecret = await decryptProviderSecret(app.encrypted_client_secret, encryptionKey);
  const tokens = await tokenRequest({
    authority: app.authority,
    fetchImpl,
    form: {
      client_id: app.client_id,
      client_secret: clientSecret,
      code,
      redirect_uri: REDIRECT_URI,
      grant_type: "authorization_code",
      code_verifier: await decryptProviderSecret(pending.encrypted_code_verifier, encryptionKey),
      scope: MICROSOFT_SCOPES.join(" ")
    }
  });
  const granted = new Set(String(tokens.scope || "").split(/\s+/).filter(Boolean));
  if (!granted.has("Mail.Read") || !granted.has("Calendars.ReadBasic")) {
    throw fail("Microsoft did not grant the required read-only Mail.Read and Calendars.ReadBasic permissions.", 403);
  }
  if (typeof tokens.refresh_token !== "string" || !tokens.refresh_token) {
    throw fail("Microsoft did not return a refresh token. Confirm offline_access is enabled in the app registration.", 409);
  }

  const profile = await graphRequest("/me?$select=id,displayName,mail,userPrincipalName", tokens.access_token, fetchImpl);
  const email = typeof profile.mail === "string" ? profile.mail.slice(0, 320)
    : typeof profile.userPrincipalName === "string" ? profile.userPrincipalName.slice(0, 320) : null;
  const displayName = typeof profile.displayName === "string" ? profile.displayName.slice(0, 160) : null;
  const encryptedRefresh = await encryptProviderSecret(tokens.refresh_token, encryptionKey);
  const connectedAt = now.toISOString();
  await db.prepare(
    "INSERT INTO tenant_microsoft_connections(tenant_id,encrypted_refresh_token,display_name,email,granted_scopes,connected_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET encrypted_refresh_token=excluded.encrypted_refresh_token,display_name=excluded.display_name,email=excluded.email,granted_scopes=excluded.granted_scopes,updated_at=excluded.updated_at"
  ).bind(tenantId, encryptedRefresh, displayName, email, tokens.scope, connectedAt, connectedAt).run();
  return Response.redirect(APP_ORIGIN + "/app?microsoft=connected", 302);
}

async function getMicrosoftAccessToken({ db, tenantId, encryptionKey, fetchImpl }) {
  if (!db) throw fail("Workspace storage is unavailable.", 503);
  validateTenantId(tenantId);
  const [app, connection] = await Promise.all([
    db.prepare("SELECT client_id,encrypted_client_secret,authority FROM tenant_microsoft_app_credentials WHERE tenant_id=?").bind(tenantId).first(),
    db.prepare("SELECT encrypted_refresh_token FROM tenant_microsoft_connections WHERE tenant_id=?").bind(tenantId).first()
  ]);
  if (!app?.client_id || !app?.encrypted_client_secret || !app?.authority || !connection?.encrypted_refresh_token) {
    throw fail("Connect a Microsoft Outlook account to this workspace first.", 404);
  }
  const [clientSecret, refreshToken] = await Promise.all([
    decryptProviderSecret(app.encrypted_client_secret, encryptionKey),
    decryptProviderSecret(connection.encrypted_refresh_token, encryptionKey)
  ]);
  const tokens = await tokenRequest({
    authority: app.authority,
    fetchImpl,
    form: {
      client_id: app.client_id,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
      scope: ["User.Read", "Mail.Read", "Calendars.ReadBasic", "Tasks.Read", "Contacts.Read"].join(" ")
    }
  });
  if (typeof tokens.refresh_token === "string" && tokens.refresh_token) {
    const encryptedRefresh = await encryptProviderSecret(tokens.refresh_token, encryptionKey);
    await db.prepare(
      "UPDATE tenant_microsoft_connections SET encrypted_refresh_token=?,updated_at=? WHERE tenant_id=?"
    ).bind(encryptedRefresh, new Date().toISOString(), tenantId).run();
  }
  return tokens.access_token;
}

function sanitizeMessage(value) {
  const sender = value?.from?.emailAddress || {};
  return {
    id: typeof value?.id === "string" ? value.id.slice(0, 256) : "",
    subject: typeof value?.subject === "string" ? value.subject.slice(0, 300) : "(No subject)",
    from: typeof sender.address === "string" ? sender.address.slice(0, 320) : null,
    sender_name: typeof sender.name === "string" ? sender.name.slice(0, 160) : null,
    received_at: typeof value?.receivedDateTime === "string" ? value.receivedDateTime.slice(0, 40) : null,
    preview: typeof value?.bodyPreview === "string" ? value.bodyPreview.slice(0, 600) : "",
    is_read: Boolean(value?.isRead),
    web_link: typeof value?.webLink === "string" && value.webLink.startsWith("https://outlook.office.com/") ? value.webLink : null
  };
}

function sanitizeEvent(value) {
  return {
    id: typeof value?.id === "string" ? value.id.slice(0, 256) : "",
    subject: typeof value?.subject === "string" ? value.subject.slice(0, 300) : "(No subject)",
    start: typeof value?.start?.dateTime === "string" ? value.start.dateTime.slice(0, 40) : null,
    end: typeof value?.end?.dateTime === "string" ? value.end.dateTime.slice(0, 40) : null,
    time_zone: typeof value?.start?.timeZone === "string" ? value.start.timeZone.slice(0, 80) : "UTC",
    location: typeof value?.location?.displayName === "string" ? value.location.displayName.slice(0, 200) : null,
    web_link: typeof value?.webLink === "string" && value.webLink.startsWith("https://outlook.office.com/") ? value.webLink : null,
    cancelled: Boolean(value?.isCancelled)
  };
}

function sanitizeTodoList(value) {
  return {
    id: typeof value?.id === "string" ? value.id.slice(0, 256) : "",
    display_name: typeof value?.displayName === "string" ? value.displayName.slice(0, 160) : "(Unnamed list)",
    is_owner: Boolean(value?.isOwner),
    is_shared: Boolean(value?.isShared),
    well_known_name: typeof value?.wellknownListName === "string" ? value.wellknownListName.slice(0, 80) : null
  };
}

function sanitizeTodoTask(value) {
  return {
    id: typeof value?.id === "string" ? value.id.slice(0, 256) : "",
    title: typeof value?.title === "string" ? value.title.slice(0, 300) : "(Untitled task)",
    status: typeof value?.status === "string" ? value.status.slice(0, 40) : "unknown",
    importance: typeof value?.importance === "string" ? value.importance.slice(0, 20) : "normal",
    due_at: typeof value?.dueDateTime?.dateTime === "string" ? value.dueDateTime.dateTime.slice(0, 40) : null,
    created_at: typeof value?.createdDateTime === "string" ? value.createdDateTime.slice(0, 40) : null,
    updated_at: typeof value?.lastModifiedDateTime === "string" ? value.lastModifiedDateTime.slice(0, 40) : null,
    reminder_enabled: Boolean(value?.isReminderOn)
  };
}

function sanitizeContact(value) {
  const firstEmail = Array.isArray(value?.emailAddresses)
    ? value.emailAddresses.find(item => typeof item?.address === "string")?.address
    : null;
  const phones = Array.isArray(value?.businessPhones)
    ? value.businessPhones.filter(phone => typeof phone === "string").slice(0, 3).map(phone => phone.slice(0, 40))
    : [];
  return {
    id: typeof value?.id === "string" ? value.id.slice(0, 256) : "",
    display_name: typeof value?.displayName === "string" ? value.displayName.slice(0, 160) : "(Unnamed contact)",
    given_name: typeof value?.givenName === "string" ? value.givenName.slice(0, 80) : null,
    surname: typeof value?.surname === "string" ? value.surname.slice(0, 80) : null,
    email: typeof firstEmail === "string" ? firstEmail.slice(0, 320) : null,
    business_phones: phones,
    company: typeof value?.companyName === "string" ? value.companyName.slice(0, 160) : null,
    job_title: typeof value?.jobTitle === "string" ? value.jobTitle.slice(0, 120) : null
  };
}

export async function listWorkspaceMicrosoftMessages({
  db, tenantId, encryptionKey, top = 10, fetchImpl = fetch
}) {
  const accessToken = await getMicrosoftAccessToken({ db, tenantId, encryptionKey, fetchImpl });
  const count = Math.max(1, Math.min(20, Number.parseInt(top, 10) || 10));
  const query = new URLSearchParams({
    "$top": String(count),
    "$orderby": "receivedDateTime desc",
    "$select": "id,subject,from,receivedDateTime,bodyPreview,isRead,webLink"
  });
  const payload = await graphRequest("/me/messages?" + query.toString(), accessToken, fetchImpl);
  if (!Array.isArray(payload.value)) throw fail("Microsoft Graph returned an unexpected messages list.", 502);
  return { messages: payload.value.slice(0, count).map(sanitizeMessage) };
}

export async function listWorkspaceMicrosoftCalendarEvents({
  db, tenantId, encryptionKey, days = 30, fetchImpl = fetch, now = new Date()
}) {
  const accessToken = await getMicrosoftAccessToken({ db, tenantId, encryptionKey, fetchImpl });
  const range = Math.max(1, Math.min(90, Number.parseInt(days, 10) || 30));
  const start = now.toISOString();
  const end = new Date(now.getTime() + range * 86400000).toISOString();
  const query = new URLSearchParams({
    startDateTime: start,
    endDateTime: end,
    "$top": "20",
    "$orderby": "start/dateTime",
    "$select": "id,subject,start,end,location,webLink,isCancelled"
  });
  const payload = await graphRequest("/me/calendarView?" + query.toString(), accessToken, fetchImpl);
  if (!Array.isArray(payload.value)) throw fail("Microsoft Graph returned an unexpected calendar list.", 502);
  return { events: payload.value.slice(0, 20).map(sanitizeEvent) };
}

export async function listWorkspaceMicrosoftTodoLists({
  db, tenantId, encryptionKey, top = 30, fetchImpl = fetch
}) {
  const accessToken = await getMicrosoftAccessToken({ db, tenantId, encryptionKey, fetchImpl });
  const count = Math.max(1, Math.min(50, Number.parseInt(top, 10) || 30));
  const query = new URLSearchParams({ "$top": String(count), "$select": "id,displayName,isOwner,isShared,wellknownListName" });
  const payload = await graphRequest("/me/todo/lists?" + query.toString(), accessToken, fetchImpl);
  if (!Array.isArray(payload.value)) throw fail("Microsoft Graph returned an unexpected To Do lists response.", 502);
  return { lists: payload.value.slice(0, count).map(sanitizeTodoList) };
}

export async function listWorkspaceMicrosoftTodoTasks({
  db, tenantId, encryptionKey, listId, top = 30, fetchImpl = fetch
}) {
  if (typeof listId !== "string" || !/^[A-Za-z0-9._~!:=+-]{1,256}$/.test(listId)) {
    throw fail("A valid Microsoft To Do list identifier is required.", 422);
  }
  const accessToken = await getMicrosoftAccessToken({ db, tenantId, encryptionKey, fetchImpl });
  const count = Math.max(1, Math.min(50, Number.parseInt(top, 10) || 30));
  const query = new URLSearchParams({ "$top": String(count), "$select": "id,title,status,importance,dueDateTime,createdDateTime,lastModifiedDateTime,isReminderOn" });
  const payload = await graphRequest("/me/todo/lists/" + encodeURIComponent(listId) + "/tasks?" + query.toString(), accessToken, fetchImpl);
  if (!Array.isArray(payload.value)) throw fail("Microsoft Graph returned an unexpected To Do tasks response.", 502);
  return { tasks: payload.value.slice(0, count).map(sanitizeTodoTask) };
}

export async function listWorkspaceMicrosoftContacts({
  db, tenantId, encryptionKey, top = 30, fetchImpl = fetch
}) {
  const accessToken = await getMicrosoftAccessToken({ db, tenantId, encryptionKey, fetchImpl });
  const count = Math.max(1, Math.min(50, Number.parseInt(top, 10) || 30));
  const query = new URLSearchParams({ "$top": String(count), "$select": "id,displayName,givenName,surname,emailAddresses,businessPhones,companyName,jobTitle" });
  const payload = await graphRequest("/me/contacts?" + query.toString(), accessToken, fetchImpl);
  if (!Array.isArray(payload.value)) throw fail("Microsoft Graph returned an unexpected contacts response.", 502);
  return { contacts: payload.value.slice(0, count).map(sanitizeContact) };
}

export async function disconnectWorkspaceMicrosoft({ db, tenantId }) {
  if (!db) throw fail("Workspace storage is unavailable.", 503);
  validateTenantId(tenantId);
  await db.batch([
    db.prepare("DELETE FROM tenant_microsoft_oauth_states WHERE tenant_id=?").bind(tenantId),
    db.prepare("DELETE FROM tenant_microsoft_connections WHERE tenant_id=?").bind(tenantId),
    db.prepare("DELETE FROM tenant_microsoft_app_credentials WHERE tenant_id=?").bind(tenantId)
  ]);
  return { disconnected: true };
}
