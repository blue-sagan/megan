import assert from "node:assert/strict";
import { test } from "node:test";
import {
  connectWorkspaceWhatsApp,
  disconnectWorkspaceWhatsApp,
  getWorkspaceWhatsAppStatus,
  handleWorkspaceWhatsAppWebhook,
  listWorkspaceWhatsAppMessages,
  sendApprovedWhatsAppText
} from "../src/whatsapp-cloud.js";
import { decryptProviderSecret } from "../src/provider-vault.js";

const tenantId = "tenant-one";
const accessToken = "EAAG" + "a".repeat(56);
const appSecret = "a".repeat(32);
const appId = "123456789012345";
const wabaId = "123456789012345";
const phoneNumberId = "987654321098765";
const verifyToken = "megan-whatsapp-verify-token-2026";
const encryptionKey = crypto.getRandomValues(new Uint8Array(32));
const now = new Date("2026-12-05T12:00:00.000Z");

class WhatsAppDatabase {
  constructor() {
    this.credential = null;
    this.messages = new Map();
    this.statements = [];
    this.action = null;
    this.optedOut = new Set();
    this.failOutboundInsert = false;
  }
  prepare(sql) {
    const db = this;
    return {
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() {
        db.statements.push({ sql, values: this.values });
        const v = this.values;
        if (sql.includes("SELECT opted_out_at FROM tenant_whatsapp_optouts")) {
          return db.optedOut.has(v[1]) ? { opted_out_at: now.toISOString() } : null;
        }
        if (sql.includes("SELECT COUNT(*) AS count FROM tenant_whatsapp_messages")) {
          const since = sql.includes("wa_id=?") ? v[2] : v[1];
          const recipient = sql.includes("wa_id=?") ? v[1] : null;
          const count = [...db.messages.values()].filter(message =>
            message.tenant_id === v[0] && message.direction === "outbound" &&
            (!recipient || message.wa_id === recipient) && message.created_at >= since
          ).length;
          return { count };
        }
        if (sql.includes("FROM actions") && sql.includes("execution_token=?")) {
          const [actionId, ownerId, leaseToken] = v;
          const action = db.action;
          return action?.id === actionId && action.owner_id === ownerId &&
            action.kind === "send_whatsapp_message" && action.decision === "requires_approval" &&
            action.status === "executing" && action.execution_token === leaseToken ? action : null;
        }
        if (sql.includes("webhook_key_hash = ?")) {
          return db.credential?.webhook_key_hash === v[0] ? db.credential : null;
        }
        if (sql.includes("FROM tenant_whatsapp_credentials") && sql.includes("tenant_id=?")) {
          return db.credential?.tenant_id === v[0] ? db.credential : null;
        }
        if (sql.includes("tenant_whatsapp_messages") && sql.includes("direction='inbound'")) {
          return [...db.messages.values()].filter(m =>
            m.tenant_id === v[0] && m.wa_id === v[1] && m.direction === "inbound" && m.created_at >= v[2]
          ).sort((a,b) => b.created_at.localeCompare(a.created_at))[0] || null;
        }
        return null;
      },
      async all() {
        db.statements.push({ sql, values: this.values });
        const [owner, limit] = this.values;
        const results = [...db.messages.values()].filter(m => m.tenant_id === owner)
          .sort((a,b) => b.created_at.localeCompare(a.created_at)).slice(0, Number(limit) || 30);
        return { results };
      },
      async run() {
        db.statements.push({ sql, values: this.values });
        const v = this.values;
        if (sql.includes("INSERT INTO tenant_whatsapp_credentials")) {
          db.credential = {
            tenant_id: v[0], app_id: v[1], encrypted_app_secret: v[2],
            encrypted_access_token: v[3], waba_id: v[4], phone_number_id: v[5],
            display_phone_number: v[6], verified_name: v[7],
            webhook_key_hash: v[8], encrypted_webhook_path_key: v[9],
            verify_token_hash: v[10], encrypted_webhook_verify_token: v[11],
            connected_at: v[12], updated_at: v[13], last_verified_at: v[14]
          };
        }
        if (sql.includes("INSERT INTO tenant_whatsapp_optouts")) db.optedOut.add(v[1]);
        if (sql.includes("DELETE FROM tenant_whatsapp_optouts")) {
          if (v.length === 1) db.optedOut.clear();
          else db.optedOut.delete(v[1]);
        }
        if (sql.includes("DELETE FROM tenant_whatsapp_messages")) db.messages.clear();
        if (sql.includes("INSERT OR IGNORE INTO tenant_whatsapp_messages")) {
          if (v[3] === "outbound" && db.failOutboundInsert) throw new Error("simulated D1 write failure");
          const key = v[1];
          if (!db.messages.has(key)) {
            db.messages.set(key, {
              id: v[0], provider_message_id: key, tenant_id: v[2], direction: v[3],
              wa_id: v[4], contact_name: v[5], encrypted_text: v[6], message_type: v[7],
              status: v[8], created_at: v[9], updated_at: v[10]
            });
          }
        }
        if (sql.includes("INSERT INTO tenant_whatsapp_optouts")) db.optedOut.add(v[1]);
        if (sql.includes("DELETE FROM tenant_whatsapp_optouts")) {
          if (v.length === 1) db.optedOut.clear();
          else db.optedOut.delete(v[1]);
        }
        if (sql.includes("DELETE FROM tenant_whatsapp_credentials")) db.credential = null;
        if (sql.includes("UPDATE tenant_whatsapp_messages")) {
          const row = db.messages.get(v[2]);
          if (row && row.tenant_id === v[3]) { row.status = v[0]; row.updated_at = v[1]; }
        }
        return { meta: { changes: 1 } };
      }
    };
  }
}

function metaResponse(url) {
  const value = String(url);
  if (value.endsWith("/" + phoneNumberId + "?fields=id%2Cdisplay_phone_number%2Cverified_name")) {
    return Response.json({ id: phoneNumberId, display_phone_number: "+1 555 0100", verified_name: "Megan Support" });
  }
  if (value.endsWith("/" + wabaId + "/phone_numbers?fields=id%2Cdisplay_phone_number%2Cverified_name&limit=100")) {
    return Response.json({ data: [
      { id: phoneNumberId, display_phone_number: "+1 555 0100", verified_name: "Megan Support" }
    ] });
  }
  if (value.endsWith("/" + phoneNumberId + "/messages")) {
    return Response.json({ messaging_product: "whatsapp", contacts: [{ input: "15551234567", wa_id: "15551234567" }], messages: [{ id: "wamid.outbound-1", message_status: "accepted" }] });
  }
  throw new Error("Unexpected Meta Graph API URL: " + value);
}

async function hmacSignature(secret, body) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {
    name: "HMAC", hash: "SHA-256"
  }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  return "sha256=" + [...signature].map(v => v.toString(16).padStart(2,"0")).join("");
}

test("reports WhatsApp connected only for an encrypted workspace credential", async () => {
  const db = new WhatsAppDatabase();
  assert.deepEqual(await getWorkspaceWhatsAppStatus({ db, tenantId, encryptionKey }), {
    configured: false, connected: false, phone_number_id: null,
    display_phone_number: null, verified_name: null, webhook_url: null, webhook_verify_token: null,
    mode: "approval_required"
  });
});

test("verifies WhatsApp account and phone ownership before encrypting workspace credentials", async () => {
  const db = new WhatsAppDatabase();
  const requests = [];
  const result = await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      return metaResponse(url);
    }, now
  });
  assert.deepEqual(requests.map(r => r.url), [
    "https://graph.facebook.com/v27.0/" + phoneNumberId + "?fields=id%2Cdisplay_phone_number%2Cverified_name",
    "https://graph.facebook.com/v27.0/" + wabaId + "/phone_numbers?fields=id%2Cdisplay_phone_number%2Cverified_name&limit=100"
  ]);
  assert.ok(requests.every(r => r.init.method === "GET" && r.init.redirect === "error"));
  assert.ok(requests.every(r => r.init.headers.Authorization === "Bearer " + accessToken));
  assert.notEqual(db.credential.encrypted_app_secret, appSecret);
  assert.notEqual(db.credential.encrypted_access_token, accessToken);
  assert.equal(await decryptProviderSecret(db.credential.encrypted_app_secret, encryptionKey), appSecret);
  assert.equal(await decryptProviderSecret(db.credential.encrypted_access_token, encryptionKey), accessToken);
  assert.equal(result.connected, true);
  assert.equal(result.phone_number_id, phoneNumberId);
  assert.equal(result.webhook_url.startsWith("https://megan.melyqratech.site/api/webhooks/whatsapp/"), true);
  assert.equal(JSON.stringify(result).includes(accessToken), false);
});

test("rejects a phone number that is not attached to the selected WABA", async () => {
  const db = new WhatsAppDatabase();
  await assert.rejects(() => connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId: "111111111111111",
    webhookVerifyToken: verifyToken, encryptionKey,
    fetchImpl: async url => String(url).includes("/phone_numbers?")
      ? Response.json({ data: [{ id: "222222222222222" }] })
      : Response.json({ id: "111111111111111", display_phone_number: "+1 555 0100", verified_name: "Test" }),
    now
  }), error => error.status === 422);
  assert.equal(db.credential, null);
});

test("validates Meta webhook challenge only for the saved verify token", async () => {
  const db = new WhatsAppDatabase();
  const connected = await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  const key = connected.webhook_url.split("/").pop();
  const challenge = await handleWorkspaceWhatsAppWebhook({
    request: new Request(connected.webhook_url + "?hub.mode=subscribe&hub.verify_token=" +
      encodeURIComponent(verifyToken) + "&hub.challenge=challenge-123", { method: "GET" }),
    db, webhookKey: key, encryptionKey
  });
  assert.equal(challenge.status, 200);
  assert.equal(await challenge.text(), "challenge-123");
  const invalid = await handleWorkspaceWhatsAppWebhook({
    request: new Request(connected.webhook_url + "?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=challenge", { method: "GET" }),
    db, webhookKey: key, encryptionKey
  });
  assert.equal(invalid.status, 403);
});

test("verifies X-Hub-Signature-256, stores inbound text encrypted and deduplicates provider retries", async () => {
  const db = new WhatsAppDatabase();
  const connected = await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  const webhookKey = connected.webhook_url.split("/").pop();
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{
      id: wabaId,
      changes: [{
        field: "messages",
        value: {
          metadata: { phone_number_id: phoneNumberId },
          contacts: [{ wa_id: "15551234567", profile: { name: "Alex" } }],
          messages: [{
            id: "wamid.inbound-1", from: "15551234567", timestamp: String(Math.floor(now.getTime()/1000)),
            type: "text", text: { body: "Hello Megan" }
          }]
        }
      }]
    }]
  });
  const signature = await hmacSignature(appSecret, body);
  for (let i=0;i<2;i++) {
    const response = await handleWorkspaceWhatsAppWebhook({
      request: new Request(connected.webhook_url, {
        method: "POST", headers: { "X-Hub-Signature-256": signature, "Content-Type": "application/json" }, body
      }),
      db, webhookKey, encryptionKey, now
    });
    assert.equal(response.status, 200);
  }
  assert.equal(db.messages.size, 1);
  const stored = [...db.messages.values()][0];
  assert.notEqual(stored.encrypted_text, "Hello Megan");
  assert.equal(await decryptProviderSecret(stored.encrypted_text, encryptionKey), "Hello Megan");
  assert.equal(stored.contact_name, "Alex");
});

test("rejects oversized webhook bodies while reading the request stream", async () => {
  const db = new WhatsAppDatabase();
  const connected = await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  const webhookKey = connected.webhook_url.split("/").pop();
  const response = await handleWorkspaceWhatsAppWebhook({
    request: new Request(connected.webhook_url, {
      method: "POST",
      headers: { "X-Hub-Signature-256": "sha256=" + "a".repeat(64) },
      body: "x".repeat(128_001)
    }),
    db, webhookKey, encryptionKey, now
  });
  assert.equal(response.status, 413);
  assert.equal(db.messages.size, 0);
});

test("rejects an invalid webhook signature without storing the message", async () => {
  const db = new WhatsAppDatabase();
  const connected = await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  const webhookKey = connected.webhook_url.split("/").pop();
  const response = await handleWorkspaceWhatsAppWebhook({
    request: new Request(connected.webhook_url, { method: "POST", headers: { "X-Hub-Signature-256": "sha256=bad" }, body: "{}" }),
    db, webhookKey, encryptionKey, now
  });
  assert.equal(response.status, 401);
  assert.equal(db.messages.size, 0);
});

test("lists decrypted bounded inbound messages only for the active workspace", async () => {
  const db = new WhatsAppDatabase();
  const connected = await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  const webhookKey = connected.webhook_url.split("/").pop();
  const body = JSON.stringify({ object:"whatsapp_business_account", entry:[{id:wabaId,changes:[{field:"messages",value:{
    metadata:{phone_number_id:phoneNumberId},contacts:[{wa_id:"15551234567",profile:{name:"Alex"}}],
    messages:[{id:"wamid.inbound-2",from:"15551234567",timestamp:String(Math.floor(now.getTime()/1000)),type:"text",text:{body:"Need help"}}]
  }}]}]});
  await handleWorkspaceWhatsAppWebhook({request:new Request(connected.webhook_url,{method:"POST",headers:{"X-Hub-Signature-256":await hmacSignature(appSecret,body)},body}),db,webhookKey,encryptionKey,now});
  const result=await listWorkspaceWhatsAppMessages({db,tenantId,encryptionKey});
  assert.equal(result.messages.length,1);
  assert.equal(result.messages[0].text,"Need help");
  assert.equal(result.messages[0].from,"15551234567");
  assert.deepEqual(await listWorkspaceWhatsAppMessages({db,tenantId:"other-tenant",encryptionKey}),{messages:[]});
});

test("sends free-form text only within the inbound 24-hour window", async () => {
  const db = new WhatsAppDatabase();
  await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  db.messages.set("wamid.latest-in", {
    id:"row-in",provider_message_id:"wamid.latest-in",tenant_id:tenantId,direction:"inbound",
    wa_id:"15551234567",contact_name:"Alex",
    encrypted_text:await import("../src/provider-vault.js").then(m=>m.encryptProviderSecret("Hi",encryptionKey)),
    message_type:"text",status:"received",created_at:new Date(now.getTime()-60*60*1000).toISOString()
  });
  db.action = {
    id:"action-approved-1", owner_id:tenantId, kind:"send_whatsapp_message",
    decision:"requires_approval", status:"executing", execution_token:"approved-whatsapp-lease"
  };
  let captured;
  const result = await sendApprovedWhatsAppText({
    db, tenantId, actionId:"action-approved-1", leaseToken:"approved-whatsapp-lease",
    payload:{to:"+1 (555) 123-4567",text:"Hello Alex"}, encryptionKey, now,
    fetchImpl:async(url,init)=>{captured={url:String(url),init};return metaResponse(url);}
  });
  assert.equal(captured.url,"https://graph.facebook.com/v27.0/"+phoneNumberId+"/messages");
  assert.equal(captured.init.method,"POST");
  assert.equal(captured.init.redirect,"error");
  const requestBody=JSON.parse(captured.init.body);
  assert.equal(requestBody.to,"15551234567");
  assert.equal(requestBody.text.body,"Hello Alex");
  assert.equal(result.provider_message_id,"wamid.outbound-1");
  assert.equal(result.status,"accepted");
});

test("does not send outside the customer-service window or without a recent inbound message", async () => {
  const db = new WhatsAppDatabase();
  await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  db.action = {
    id:"action-closed-window", owner_id:tenantId, kind:"send_whatsapp_message",
    decision:"requires_approval", status:"executing", execution_token:"lease-closed-window"
  };
  let calls=0;
  await assert.rejects(()=>sendApprovedWhatsAppText({
    db,tenantId,actionId:"action-closed-window",leaseToken:"lease-closed-window",
    payload:{to:"15551234567",text:"Hello"},encryptionKey,now,
    fetchImpl:async()=>{calls++;return metaResponse("send");}
  }),error=>error.status===409);
  assert.equal(calls,0);
});

test("disconnect removes workspace WhatsApp credentials and encrypted message history", async () => {
  const db = new WhatsAppDatabase();
  await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  assert.deepEqual(await disconnectWorkspaceWhatsApp({db,tenantId}),{disconnected:true});
  assert.equal(db.credential,null);
  assert.equal(db.optedOut.size,0);
});


test("blocks sends after a contact opts out", async () => {
  const db = new WhatsAppDatabase();
  await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  db.optedOut.add("15551234567");
  db.action = {
    id:"action-opted-out", owner_id:tenantId, kind:"send_whatsapp_message",
    decision:"requires_approval", status:"executing", execution_token:"lease-opted-out"
  };
  db.messages.set("wamid.optout-window", {
    id:"row-in",provider_message_id:"wamid.optout-window",tenant_id:tenantId,direction:"inbound",
    wa_id:"15551234567",contact_name:"Alex",encrypted_text:"unused",message_type:"text",
    status:"received",created_at:new Date(now.getTime()-60*60*1000).toISOString()
  });
  let calls=0;
  await assert.rejects(() => sendApprovedWhatsAppText({
    db, tenantId, actionId:"action-opted-out", leaseToken:"lease-opted-out",
    payload:{to:"15551234567",text:"Please reply"}, encryptionKey, now,
    fetchImpl:async()=>{calls++;return metaResponse("send");}
  }), error => error.status === 403);
  assert.equal(calls,0);
});

test("requires a current tenant-owned approved action lease before contacting Meta", async () => {
  const db = new WhatsAppDatabase();
  await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  let calls=0;
  await assert.rejects(() => sendApprovedWhatsAppText({
    db, tenantId, actionId:"unapproved-action", leaseToken:"invented-lease",
    payload:{to:"15551234567",text:"Hello"}, encryptionKey, now,
    fetchImpl:async()=>{calls++;return metaResponse("send");}
  }), error => error.status === 403);
  assert.equal(calls,0);
});

test("marks accepted sends with failed local delivery logging as uncertain and never retries automatically", async () => {
  const db = new WhatsAppDatabase();
  await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  db.messages.set("wamid.latest-db-failure", {
    id:"row-in",provider_message_id:"wamid.latest-db-failure",tenant_id:tenantId,direction:"inbound",
    wa_id:"15551234567",contact_name:"Alex",encrypted_text:"unused",message_type:"text",
    status:"received",created_at:new Date(now.getTime()-60*60*1000).toISOString()
  });
  db.action = {
    id:"action-db-failure", owner_id:tenantId, kind:"send_whatsapp_message",
    decision:"requires_approval", status:"executing", execution_token:"lease-db-failure"
  };
  db.failOutboundInsert = true;
  let calls = 0;
  await assert.rejects(() => sendApprovedWhatsAppText({
    db, tenantId, actionId:"action-db-failure", leaseToken:"lease-db-failure",
    payload:{to:"15551234567",text:"Hello"}, encryptionKey, now,
    fetchImpl:async(url,init)=>{calls++;return metaResponse(url,init);}
  }), error => error.status === 504 && /Check the conversation/.test(error.message));
  assert.equal(calls, 1, "Meta is contacted only once");
  assert.equal([...db.messages.values()].filter(message => message.direction === "outbound").length, 0,
    "failed local write is not reported as a stored outbound message");
});


test("retains contact opt-outs when a workspace disconnects and reconnects", async () => {
  const db = new WhatsAppDatabase();
  await connectWorkspaceWhatsApp({
    db, tenantId, appId, appSecret, accessToken, wabaId, phoneNumberId,
    webhookVerifyToken: verifyToken, encryptionKey, fetchImpl: metaResponse, now
  });
  db.optedOut.add("15551234567");
  await disconnectWorkspaceWhatsApp({ db, tenantId });
  assert.equal(db.credential, null);
  assert.equal(db.optedOut.has("15551234567"), true);
});
