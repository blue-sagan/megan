import { decryptProviderSecret, encryptProviderSecret } from "./provider-vault.js";

const NOTION_ORIGIN = "https://api.notion.com";
const SLACK_ORIGIN = "https://slack.com/api";
const NOTION_TOKEN = /^(?:ntn_|secret_)[A-Za-z0-9_-]{24,240}$/;
const SLACK_TOKEN = /^xoxb-[A-Za-z0-9-]{30,240}$/;

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
function tenant(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 160) throw fail("The active workspace could not be identified.", 400);
  return value;
}
function clean(value, max = 200) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, max) : "";
}
async function parseResponse(response, provider) {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw fail(provider + " rejected this token or its permissions.", 422);
    if (response.status === 429) throw fail(provider + " rate limit reached. Try again shortly.", 429);
    throw fail(provider + " could not complete the request.", 502);
  }
  if (!body || typeof body !== "object") throw fail(provider + " returned an unexpected response.", 502);
  return body;
}
async function notionRequest(path, token, fetchImpl, method = "GET", body) {
  let response;
  try {
    response = await fetchImpl(NOTION_ORIGIN + path, {
      method, redirect: "error",
      headers: { Authorization: "Bearer " + token, "Notion-Version": "2022-06-28", Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10000)
    });
  } catch { throw fail("Notion could not be reached. Try again shortly.", 502); }
  return parseResponse(response, "Notion");
}
async function slackRequest(path, token, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(SLACK_ORIGIN + path, {
      method: "GET", redirect: "error",
      headers: { Authorization: "Bearer " + token, Accept: "application/json" },
      signal: AbortSignal.timeout(10000)
    });
  } catch { throw fail("Slack could not be reached. Try again shortly.", 502); }
  const payload = await parseResponse(response, "Slack");
  if (payload.ok !== true) {
    const error = payload.error === "missing_scope"
      ? "Slack token is missing the required read-only scopes."
      : payload.error === "invalid_auth" || payload.error === "token_revoked"
        ? "Slack rejected this token."
        : "Slack could not complete the requested read-only operation.";
    throw fail(error, payload.error === "ratelimited" ? 429 : 422);
  }
  return payload;
}
async function notionCredential({ db, tenantId, encryptionKey }) {
  const row = await db.prepare("SELECT encrypted_access_token FROM tenant_notion_credentials WHERE tenant_id=?").bind(tenant(tenantId)).first();
  if (!row?.encrypted_access_token) throw fail("Connect Notion to this workspace first.", 404);
  return decryptProviderSecret(row.encrypted_access_token, encryptionKey);
}
async function slackCredential({ db, tenantId, encryptionKey }) {
  const row = await db.prepare("SELECT encrypted_bot_token FROM tenant_slack_credentials WHERE tenant_id=?").bind(tenant(tenantId)).first();
  if (!row?.encrypted_bot_token) throw fail("Connect Slack to this workspace first.", 404);
  return decryptProviderSecret(row.encrypted_bot_token, encryptionKey);
}
function pageTitle(page) {
  if (Array.isArray(page?.title)) return page.title.map(part => part?.plain_text || "").join("").slice(0, 300);
  for (const property of Object.values(page?.properties || {})) {
    if (property?.type === "title" && Array.isArray(property.title)) return property.title.map(part => part?.plain_text || "").join("").slice(0, 300);
  }
  return "Untitled";
}
function sanitizeNotionResult(item) {
  return {
    id: clean(item?.id, 80),
    object: item?.object === "database" ? "database" : "page",
    title: pageTitle(item),
    url: typeof item?.url === "string" && item.url.startsWith("https://www.notion.so/") ? item.url : null,
    last_edited_time: clean(item?.last_edited_time, 40) || null
  };
}

export function notionConnectionStatus(row) {
  const connected = Boolean(row?.encrypted_access_token);
  return { connected, mode: "read_only", workspace_name: connected ? clean(row.workspace_name, 120) || null : null, last_verified_at: connected ? row.last_verified_at || null : null };
}
export async function connectWorkspaceNotion({ db, tenantId, accessToken, encryptionKey, fetchImpl = fetch, now = new Date().toISOString() }) {
  tenant(tenantId);
  if (typeof accessToken !== "string" || !NOTION_TOKEN.test(accessToken.trim())) throw fail("A valid Notion internal integration secret is required.", 422);
  const token = accessToken.trim();
  const identity = await notionRequest("/v1/users/me", token, fetchImpl);
  const workspaceName = clean(identity?.bot?.owner?.workspace_name || identity?.bot?.owner?.workspace?.name, 120) || null;
  const encrypted = await encryptProviderSecret(token, encryptionKey);
  await db.prepare("INSERT INTO tenant_notion_credentials(tenant_id,encrypted_access_token,workspace_name,connected_at,updated_at,last_verified_at) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET encrypted_access_token=excluded.encrypted_access_token,workspace_name=excluded.workspace_name,updated_at=excluded.updated_at,last_verified_at=excluded.last_verified_at")
    .bind(tenantId, encrypted, workspaceName, now, now, now).run();
  return { connected: true, mode: "read_only", workspace_name: workspaceName };
}
export async function searchWorkspaceNotion({ db, tenantId, encryptionKey, query = "", fetchImpl = fetch }) {
  const token = await notionCredential({ db, tenantId, encryptionKey });
  const search = clean(query, 100);
  const payload = await notionRequest("/v1/search", token, fetchImpl, "POST", { query: search, page_size: 30, sort: { direction: "descending", timestamp: "last_edited_time" } });
  if (!Array.isArray(payload.results)) throw fail("Notion returned an unexpected search response.", 502);
  return { results: payload.results.slice(0, 30).map(sanitizeNotionResult), has_more: payload.has_more === true };
}
export async function disconnectWorkspaceNotion({ db, tenantId }) {
  await db.prepare("DELETE FROM tenant_notion_credentials WHERE tenant_id=?").bind(tenant(tenantId)).run();
  return { disconnected: true };
}

export function slackConnectionStatus(row) {
  const connected = Boolean(row?.encrypted_bot_token);
  return { connected, mode: "read_only", team_id: connected ? clean(row.team_id, 40) || null : null, team_name: connected ? clean(row.team_name, 120) || null : null, last_verified_at: connected ? row.last_verified_at || null : null };
}
export async function connectWorkspaceSlack({ db, tenantId, botToken, encryptionKey, fetchImpl = fetch, now = new Date().toISOString() }) {
  tenant(tenantId);
  if (typeof botToken !== "string" || !SLACK_TOKEN.test(botToken.trim())) throw fail("A valid Slack Bot User OAuth Token beginning with xoxb- is required.", 422);
  const token = botToken.trim();
  const identity = await slackRequest("/auth.test", token, fetchImpl);
  const teamId = clean(identity.team_id, 40);
  if (!teamId) throw fail("Slack did not return the authenticated workspace identity.", 502);
  const encrypted = await encryptProviderSecret(token, encryptionKey);
  await db.prepare("INSERT INTO tenant_slack_credentials(tenant_id,encrypted_bot_token,team_id,team_name,bot_user_id,connected_at,updated_at,last_verified_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET encrypted_bot_token=excluded.encrypted_bot_token,team_id=excluded.team_id,team_name=excluded.team_name,bot_user_id=excluded.bot_user_id,updated_at=excluded.updated_at,last_verified_at=excluded.last_verified_at")
    .bind(tenantId, encrypted, teamId, clean(identity.team, 120), clean(identity.user_id, 40), now, now, now).run();
  return { connected: true, mode: "read_only", team_id: teamId, team_name: clean(identity.team, 120) };
}
export async function listWorkspaceSlackChannels({ db, tenantId, encryptionKey, fetchImpl = fetch }) {
  const token = await slackCredential({ db, tenantId, encryptionKey });
  const payload = await slackRequest("/conversations.list?limit=200&exclude_archived=true&types=public_channel,private_channel", token, fetchImpl);
  return { channels: (Array.isArray(payload.channels) ? payload.channels : []).slice(0, 200).map(channel => ({
    id: clean(channel.id, 40), name: clean(channel.name, 100), is_private: channel.is_private === true, is_member: channel.is_member === true, num_members: Number.isInteger(channel.num_members) ? channel.num_members : null
  })) };
}
export async function listWorkspaceSlackMessages({ db, tenantId, encryptionKey, channelId, fetchImpl = fetch }) {
  if (typeof channelId !== "string" || !/^[A-Z0-9]{8,32}$/.test(channelId)) throw fail("Choose a valid Slack channel.", 422);
  const token = await slackCredential({ db, tenantId, encryptionKey });
  const payload = await slackRequest("/conversations.history?channel=" + encodeURIComponent(channelId) + "&limit=30", token, fetchImpl);
  return { messages: (Array.isArray(payload.messages) ? payload.messages : []).slice(0, 30).map(message => ({
    user: clean(message.user, 40), text: clean(message.text, 3000), ts: clean(message.ts, 30)
  })) };
}
export async function disconnectWorkspaceSlack({ db, tenantId }) {
  await db.prepare("DELETE FROM tenant_slack_credentials WHERE tenant_id=?").bind(tenant(tenantId)).run();
  return { disconnected: true };
}
