import {
  decryptProviderSecret,
  encryptProviderSecret
} from "./provider-vault.js";

const GRAPH_ORIGIN = "https://graph.facebook.com/v27.0";
const APP_ORIGIN = "https://megan.melyqratech.site";
const API_VERSION = "v27.0";
const APP_ID_PATTERN = /^\d{10,25}$/;
const GRAPH_ID_PATTERN = /^\d{8,25}$/;
const APP_SECRET_PATTERN = /^[A-Fa-f0-9]{32,128}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9._-]{32,4096}$/;
const VERIFY_TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,128}$/;
const WEBHOOK_KEY_PATTERN = /^[A-Za-z0-9_-]{40,64}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function fail(message, status) {
  return Object.assign(new Error(message), { status });
}

function validateTenant(tenantId) {
  if (typeof tenantId !== "string" || !tenantId || tenantId.length > 160) {
    throw fail("The active workspace could not be identified.", 400);
  }
}

function normalizeDigits(value, label, pattern = GRAPH_ID_PATTERN) {
  if (typeof value !== "string" || !pattern.test(value.trim())) {
    throw fail("Enter a valid " + label + ".", 422);
  }
  return value.trim();
}

function randomToken(bytes = 32) {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function toHex(bytes) {
  return [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(value) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

async function metaRequest(path, token, fetchImpl = fetch, init = {}) {
  let response;
  try {
    response = await fetchImpl(GRAPH_ORIGIN + path, {
      method: "GET",
      redirect: "error",
      ...init,
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json",
        ...(init.headers || {})
      },
      signal: AbortSignal.timeout(12000)
    });
  } catch {
    throw fail("Meta WhatsApp Cloud API could not be reached. Try again shortly.", 502);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.error) {
    const code = payload?.error?.code;
    if (response.status === 401 || code === 190) {
      throw fail("Meta rejected this access token. Check its validity and permissions.", 422);
    }
    if (response.status === 403 || code === 10 || code === 200) {
      throw fail("Meta denied access. Check whatsapp_business_management and the selected business assets.", 403);
    }
    if (response.status === 429) throw fail("Meta rate limit reached. Try again shortly.", 429);
    throw fail("Meta could not complete the WhatsApp account request.", 502);
  }
  return payload;
}

async function getCredentialByTenant(db, tenantId) {
  if (!db) throw fail("Workspace storage is unavailable.", 503);
  validateTenant(tenantId);
  const credential = await db.prepare(
    "SELECT tenant_id,app_id,encrypted_app_secret,encrypted_access_token,waba_id,phone_number_id,display_phone_number,verified_name,webhook_key_hash,encrypted_webhook_path_key,verify_token_hash,encrypted_webhook_verify_token,last_verified_at FROM tenant_whatsapp_credentials WHERE tenant_id=?"
  ).bind(tenantId).first();
  if (!credential) throw fail("Connect WhatsApp Business to this workspace first.", 404);
  return credential;
}

async function getWebhookCredential(db, webhookKey) {
  if (!db || typeof webhookKey !== "string" || !WEBHOOK_KEY_PATTERN.test(webhookKey)) {
    throw fail("WhatsApp webhook not found.", 404);
  }
  const keyHash = await sha256(webhookKey);
  const credential = await db.prepare(
    "SELECT tenant_id,app_id,encrypted_app_secret,encrypted_access_token,waba_id,phone_number_id,display_phone_number,verified_name,webhook_key_hash,encrypted_webhook_path_key,verify_token_hash,encrypted_webhook_verify_token,last_verified_at FROM tenant_whatsapp_credentials WHERE webhook_key_hash = ?"
  ).bind(keyHash).first();
  if (!credential || !constantTimeEqual(credential.webhook_key_hash, keyHash)) {
    throw fail("WhatsApp webhook not found.", 404);
  }
  return credential;
}

export async function getWorkspaceWhatsAppStatus({ db, tenantId, encryptionKey }) {
  let credential;
  try {
    credential = await getCredentialByTenant(db, tenantId);
  } catch (error) {
    if (error.status === 404) {
      return {
        configured: false,
        connected: false,
        phone_number_id: null,
        display_phone_number: null,
        verified_name: null,
        webhook_url: null,
        webhook_verify_token: null,
        mode: "approval_required"
      };
    }
    throw error;
  }
  const [webhookKey, verifyToken] = await Promise.all([
    decryptProviderSecret(credential.encrypted_webhook_path_key, encryptionKey),
    decryptProviderSecret(credential.encrypted_webhook_verify_token, encryptionKey)
  ]);
  return {
    configured: true,
    connected: true,
    phone_number_id: credential.phone_number_id,
    display_phone_number: credential.display_phone_number,
    verified_name: credential.verified_name,
    webhook_url: APP_ORIGIN + "/api/webhooks/whatsapp/" + webhookKey,
    webhook_verify_token: verifyToken,
    last_verified_at: credential.last_verified_at || null,
    mode: "approval_required"
  };
}

export async function connectWorkspaceWhatsApp({
  db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
  webhookVerifyToken, encryptionKey, fetchImpl = fetch, now = new Date()
}) {
  if (!db) throw fail("Workspace storage is unavailable.", 503);
  validateTenant(tenantId);
  const normalizedAppId = normalizeDigits(appId, "Meta App ID", APP_ID_PATTERN);
  if (typeof appSecret !== "string" || !APP_SECRET_PATTERN.test(appSecret.trim())) {
    throw fail("Enter the Meta App Secret from your app settings.", 422);
  }
  const token = typeof accessToken === "string" ? accessToken.trim() : "";
  if (!TOKEN_PATTERN.test(token)) throw fail("Enter a valid Meta system-user access token.", 422);
  const businessId = normalizeDigits(wabaId, "WhatsApp Business Account ID");
  const phoneId = normalizeDigits(phoneNumberId, "WhatsApp Phone Number ID");
  const verifyToken = typeof webhookVerifyToken === "string" ? webhookVerifyToken.trim() : "";
  if (!VERIFY_TOKEN_PATTERN.test(verifyToken)) {
    throw fail("Webhook verify token must contain 24 to 128 letters, numbers, hyphens or underscores.", 422);
  }

  const phoneQuery = new URLSearchParams({ fields: "id,display_phone_number,verified_name" });
  const phone = await metaRequest("/" + phoneId + "?" + phoneQuery.toString(), token, fetchImpl);
  if (String(phone?.id) !== phoneId) throw fail("Meta did not verify the selected phone number.", 422);

  const listQuery = new URLSearchParams({
    fields: "id,display_phone_number,verified_name",
    limit: "100"
  });
  const business = await metaRequest("/" + businessId + "/phone_numbers?" + listQuery.toString(), token, fetchImpl);
  const phoneNumbers = Array.isArray(business?.data) ? business.data : [];
  const attached = phoneNumbers.find(item => String(item?.id) === phoneId);
  if (!attached) throw fail("This phone number is not attached to the selected WhatsApp Business Account.", 422);

  const webhookKey = randomToken(32);
  const encryptedValues = await Promise.all([
    encryptProviderSecret(appSecret.trim(), encryptionKey),
    encryptProviderSecret(token, encryptionKey),
    encryptProviderSecret(webhookKey, encryptionKey),
    encryptProviderSecret(verifyToken, encryptionKey)
  ]);
  const timestamp = now.toISOString();
  await db.prepare(
    "INSERT INTO tenant_whatsapp_credentials(tenant_id,app_id,encrypted_app_secret,encrypted_access_token,waba_id,phone_number_id,display_phone_number,verified_name,webhook_key_hash,encrypted_webhook_path_key,verify_token_hash,encrypted_webhook_verify_token,connected_at,updated_at,last_verified_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET app_id=excluded.app_id,encrypted_app_secret=excluded.encrypted_app_secret,encrypted_access_token=excluded.encrypted_access_token,waba_id=excluded.waba_id,phone_number_id=excluded.phone_number_id,display_phone_number=excluded.display_phone_number,verified_name=excluded.verified_name,webhook_key_hash=excluded.webhook_key_hash,encrypted_webhook_path_key=excluded.encrypted_webhook_path_key,verify_token_hash=excluded.verify_token_hash,encrypted_webhook_verify_token=excluded.encrypted_webhook_verify_token,updated_at=excluded.updated_at,last_verified_at=excluded.last_verified_at"
  ).bind(
    tenantId, normalizedAppId, encryptedValues[0], encryptedValues[1], businessId, phoneId,
    typeof attached.display_phone_number === "string" ? attached.display_phone_number.slice(0, 80) : null,
    typeof attached.verified_name === "string" ? attached.verified_name.slice(0, 160) : null,
    await sha256(webhookKey), encryptedValues[2], await sha256(verifyToken), encryptedValues[3],
    timestamp, timestamp, timestamp
  ).run();

  return {
    connected: true,
    mode: "approval_required",
    phone_number_id: phoneId,
    display_phone_number: attached.display_phone_number || null,
    verified_name: attached.verified_name || null,
    webhook_url: APP_ORIGIN + "/api/webhooks/whatsapp/" + webhookKey,
    webhook_verify_token: verifyToken
  };
}

async function readBoundedBody(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    throw fail("WhatsApp webhook body could not be read.", 400);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function verifyMetaSignature(rawBody, signature, appSecret) {
  if (typeof signature !== "string" || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false, ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, rawBody);
  return constantTimeEqual("sha256=" + toHex(new Uint8Array(digest)), signature.toLowerCase());
}

async function storeInboundMessage({ db, tenantId, value, encryptionKey, now }) {
  const contacts = Array.isArray(value?.contacts) ? value.contacts : [];
  const messages = Array.isArray(value?.messages) ? value.messages : [];
  const contactsById = new Map(contacts.map(contact => [
    String(contact?.wa_id || ""),
    typeof contact?.profile?.name === "string" ? contact.profile.name.slice(0, 160) : null
  ]));
  for (const message of messages) {
    if (message?.type !== "text" || typeof message?.text?.body !== "string") continue;
    const waId = String(message.from || "").replace(/\D/g, "");
    const providerMessageId = typeof message.id === "string" ? message.id.slice(0, 256) : "";
    if (!/^[1-9]\d{7,14}$/.test(waId) || !providerMessageId) continue;
    const timestampSeconds = Number(message.timestamp);
    const createdAt = Number.isFinite(timestampSeconds)
      ? new Date(timestampSeconds * 1000).toISOString()
      : now.toISOString();
    const inboundText = message.text.body.slice(0, 4000);
    const preference = inboundText.trim().toLowerCase();
    if (["stop", "unsubscribe", "quit", "end", "cancel"].includes(preference)) {
      await db.prepare(
        "INSERT INTO tenant_whatsapp_optouts(tenant_id,wa_id,source_provider_message_id,opted_out_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(tenant_id,wa_id) DO UPDATE SET source_provider_message_id=excluded.source_provider_message_id,opted_out_at=excluded.opted_out_at,updated_at=excluded.updated_at"
      ).bind(tenantId, waId, providerMessageId, now.toISOString(), now.toISOString()).run();
    } else if (["start", "unstop"].includes(preference)) {
      await db.prepare("DELETE FROM tenant_whatsapp_optouts WHERE tenant_id=? AND wa_id=?").bind(tenantId, waId).run();
    }
    const encryptedText = await encryptProviderSecret(inboundText, encryptionKey);
    await db.prepare(
      "INSERT OR IGNORE INTO tenant_whatsapp_messages(id,provider_message_id,tenant_id,direction,wa_id,contact_name,encrypted_text,message_type,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(
      crypto.randomUUID(), providerMessageId, tenantId, "inbound", waId,
      contactsById.get(waId) || null, encryptedText, "text", "received",
      createdAt, now.toISOString()
    ).run();
  }
}

async function updateMessageStatuses({ db, tenantId, value, now }) {
  for (const status of (Array.isArray(value?.statuses) ? value.statuses : [])) {
    if (!status?.id || !status?.status) continue;
    const allowed = new Set(["sent", "delivered", "read", "failed"]);
    if (!allowed.has(status.status)) continue;
    await db.prepare(
      "UPDATE tenant_whatsapp_messages SET status=?,updated_at=? WHERE provider_message_id=? AND tenant_id=? AND direction='outbound'"
    ).bind(status.status, now.toISOString(), String(status.id).slice(0, 256), tenantId).run();
  }
}

export async function handleWorkspaceWhatsAppWebhook({
  request, db, webhookKey, encryptionKey, now = new Date()
}) {
  const credential = await getWebhookCredential(db, webhookKey);
  const url = new URL(request.url);
  const [verifyToken, appSecret] = await Promise.all([
    decryptProviderSecret(credential.encrypted_webhook_verify_token, encryptionKey),
    decryptProviderSecret(credential.encrypted_app_secret, encryptionKey)
  ]);

  if (request.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const supplied = url.searchParams.get("hub.verify_token") || "";
    const challenge = url.searchParams.get("hub.challenge") || "";
    const valid = mode === "subscribe" && constantTimeEqual(await sha256(supplied), credential.verify_token_hash);
    if (!valid || !constantTimeEqual(supplied, verifyToken)) return new Response("Forbidden", { status: 403 });
    return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }

  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > 128_000) return new Response("Payload too large", { status: 413 });
  const rawBody = await readBoundedBody(request, 128_000);
  if (!rawBody) return new Response("Payload too large", { status: 413 });
  const signature = request.headers.get("X-Hub-Signature-256") || "";
  if (!await verifyMetaSignature(rawBody, signature, appSecret)) {
    return new Response("Invalid signature", { status: 401 });
  }
  let payload;
  try {
    payload = JSON.parse(decoder.decode(rawBody));
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  if (payload?.object !== "whatsapp_business_account" || !Array.isArray(payload.entry)) {
    return new Response("Invalid event", { status: 400 });
  }
  for (const entry of payload.entry.slice(0, 20)) {
    if (String(entry?.id) !== credential.waba_id || !Array.isArray(entry?.changes)) continue;
    for (const change of entry.changes.slice(0, 20)) {
      if (change?.field !== "messages") continue;
      const value = change.value || {};
      if (String(value.metadata?.phone_number_id || "") !== credential.phone_number_id) continue;
      await storeInboundMessage({ db, tenantId: credential.tenant_id, value, encryptionKey, now });
      await updateMessageStatuses({ db, tenantId: credential.tenant_id, value, now });
    }
  }
  return new Response("EVENT_RECEIVED", {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
  });
}

export async function listWorkspaceWhatsAppMessages({ db, tenantId, encryptionKey, limit = 30 }) {
  if (!db) throw fail("Workspace storage is unavailable.", 503);
  validateTenant(tenantId);
  const bounded = Math.max(1, Math.min(50, Number.parseInt(limit, 10) || 30));
  const result = await db.prepare(
    "SELECT id,provider_message_id,direction,wa_id,contact_name,encrypted_text,message_type,status,created_at FROM tenant_whatsapp_messages WHERE tenant_id=? ORDER BY created_at DESC LIMIT ?"
  ).bind(tenantId, bounded).all();
  const rows = Array.isArray(result?.results) ? result.results : [];
  const messages = await Promise.all(rows.map(async row => ({
    id: row.id,
    provider_message_id: row.provider_message_id,
    direction: row.direction,
    from: row.wa_id,
    contact_name: row.contact_name || null,
    text: await decryptProviderSecret(row.encrypted_text, encryptionKey),
    message_type: row.message_type,
    status: row.status,
    created_at: row.created_at
  })));
  return { messages };
}

function normalizeRecipient(value) {
  if (typeof value !== "string") throw fail("Enter the recipient's phone number in international format.", 422);
  const digits = value.replace(/\D/g, "");
  if (!/^[1-9]\d{7,14}$/.test(digits)) throw fail("Use an international phone number with country code.", 422);
  return digits;
}

export async function sendApprovedWhatsAppText({
  db, tenantId, actionId, leaseToken, payload, encryptionKey, fetchImpl = fetch, now = new Date()
}) {
  if (typeof actionId !== "string" || !actionId || typeof leaseToken !== "string" || !leaseToken) {
    throw fail("A claimed, approved action lease is required before WhatsApp delivery.", 403);
  }
  const credential = await getCredentialByTenant(db, tenantId);
  const claimedAction = await db.prepare(
    "SELECT id FROM actions WHERE id=? AND owner_id=? AND kind='send_whatsapp_message' AND decision='requires_approval' AND status='executing' AND execution_token=?"
  ).bind(actionId, tenantId, leaseToken).first();
  if (!claimedAction) throw fail("This WhatsApp send is not backed by a current, approved action lease.", 403);
  const recipient = normalizeRecipient(payload?.to);
  const text = typeof payload?.text === "string" ? payload.text.trim() : "";
  if (!text || text.length > 4000) throw fail("WhatsApp text must contain 1 to 4000 characters.", 422);

  const optedOut = await db.prepare(
    "SELECT opted_out_at FROM tenant_whatsapp_optouts WHERE tenant_id=? AND wa_id=?"
  ).bind(tenantId, recipient).first();
  if (optedOut) throw fail("This contact has opted out of WhatsApp messages. Megan will not send to this number.", 403);

  const rateWindow = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const recipientRate = await db.prepare(
    "SELECT COUNT(*) AS count FROM tenant_whatsapp_messages WHERE tenant_id=? AND wa_id=? AND direction='outbound' AND created_at>=?"
  ).bind(tenantId, recipient, rateWindow).first();
  const workspaceRate = await db.prepare(
    "SELECT COUNT(*) AS count FROM tenant_whatsapp_messages WHERE tenant_id=? AND direction='outbound' AND created_at>=?"
  ).bind(tenantId, rateWindow).first();
  if (Number(recipientRate?.count || 0) >= 5 || Number(workspaceRate?.count || 0) >= 30) {
    throw fail("WhatsApp safety rate limit reached. Wait before sending another message.", 429);
  }

  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const recent = await db.prepare(
    "SELECT created_at FROM tenant_whatsapp_messages WHERE tenant_id=? AND wa_id=? AND direction='inbound' AND created_at>=? ORDER BY created_at DESC LIMIT 1"
  ).bind(tenantId, recipient, cutoff).first();
  if (!recent || new Date(recent.created_at).getTime() > now.getTime()) {
    throw fail("A free-form WhatsApp reply is allowed only within 24 hours of the customer's latest message. Template messaging outside that window is not enabled.", 409);
  }

  const token = await decryptProviderSecret(credential.encrypted_access_token, encryptionKey);
  const body = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "text",
    text: { preview_url: false, body: text }
  };
  let response;
  try {
    response = await fetchImpl(GRAPH_ORIGIN + "/" + credential.phone_number_id + "/messages", {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000)
    });
  } catch {
    throw fail("WhatsApp delivery outcome is unknown. Check the conversation before creating another send action.", 504);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result?.error) {
    const code = result?.error?.code;
    if (response.status === 401 || code === 190) throw fail("Meta rejected the WhatsApp access token. Reconnect the account.", 422);
    if (response.status === 429) throw fail("Meta rate limit reached. Check the WhatsApp conversation before retrying.", 429);
    throw fail("Meta did not accept the WhatsApp message. Check the account, recipient and messaging permissions.", 422);
  }
  const providerMessageId = typeof result?.messages?.[0]?.id === "string" ? result.messages[0].id : "";
  if (!providerMessageId) throw fail("Meta accepted no identifiable message. Delivery status is unknown; check the conversation before retrying.", 502);
  const timestamp = now.toISOString();
  try {
    await db.prepare(
      "INSERT OR IGNORE INTO tenant_whatsapp_messages(id,provider_message_id,tenant_id,direction,wa_id,contact_name,encrypted_text,message_type,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(
      crypto.randomUUID(), providerMessageId, tenantId, "outbound", recipient, null,
      await encryptProviderSecret(text, encryptionKey), "text",
      result?.messages?.[0]?.message_status || "accepted", timestamp, timestamp
    ).run();
  } catch {
    throw fail("Meta accepted the WhatsApp message, but Megan could not save its delivery record. Check the conversation before attempting another send.", 504);
  }
  return {
    provider_message_id: providerMessageId,
    status: result?.messages?.[0]?.message_status || "accepted",
    action_id: actionId
  };
}

export async function disconnectWorkspaceWhatsApp({ db, tenantId }) {
  if (!db) throw fail("Workspace storage is unavailable.", 503);
  validateTenant(tenantId);
  await db.prepare("DELETE FROM tenant_whatsapp_messages WHERE tenant_id=?").bind(tenantId).run();
  await db.prepare("DELETE FROM tenant_whatsapp_optouts WHERE tenant_id=?").bind(tenantId).run();
  await db.prepare("DELETE FROM tenant_whatsapp_credentials WHERE tenant_id=?").bind(tenantId).run();
  return { disconnected: true };
}
