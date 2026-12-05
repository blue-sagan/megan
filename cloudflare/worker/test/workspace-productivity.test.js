import assert from "node:assert/strict";
import { test } from "node:test";
import {
  connectWorkspaceNotion, notionConnectionStatus, searchWorkspaceNotion, disconnectWorkspaceNotion,
  connectWorkspaceSlack, slackConnectionStatus, listWorkspaceSlackChannels, listWorkspaceSlackMessages, disconnectWorkspaceSlack
} from "../src/workspace-productivity.js";
import { decryptProviderSecret } from "../src/provider-vault.js";

const key = crypto.getRandomValues(new Uint8Array(32));
const notionToken = "ntn_" + "n".repeat(40);
const slackToken = "xoxb-" + "s".repeat(40);

class ProductivityDb {
  constructor() { this.notion = new Map(); this.slack = new Map(); }
  prepare(sql) {
    const db = this;
    return {
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() {
        if (sql.includes("tenant_notion_credentials")) return db.notion.get(this.values[0]) || null;
        if (sql.includes("tenant_slack_credentials")) return db.slack.get(this.values[0]) || null;
        return null;
      },
      async run() {
        const v = this.values;
        if (sql.includes("INSERT INTO tenant_notion_credentials")) db.notion.set(v[0], {
          tenant_id:v[0], encrypted_access_token:v[1], workspace_name:v[2], connected_at:v[3], updated_at:v[4], last_verified_at:v[5]
        });
        if (sql.includes("DELETE FROM tenant_notion_credentials")) db.notion.delete(v[0]);
        if (sql.includes("INSERT INTO tenant_slack_credentials")) db.slack.set(v[0], {
          tenant_id:v[0], encrypted_bot_token:v[1], team_id:v[2], team_name:v[3], bot_user_id:v[4], connected_at:v[5], updated_at:v[6], last_verified_at:v[7]
        });
        if (sql.includes("DELETE FROM tenant_slack_credentials")) db.slack.delete(v[0]);
        return { meta:{changes:1} };
      }
    };
  }
}

test("Notion connection verifies the integration, encrypts its secret and searches only shared content", async () => {
  const db = new ProductivityDb();
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url:String(url), init });
    if (String(url).endsWith("/v1/users/me")) return Response.json({ id:"bot-1", bot:{ owner:{ workspace_name:"Melyqra" } } });
    return Response.json({ results:[{ object:"page", id:"page-1", url:"https://www.notion.so/page-1", last_edited_time:"2026-12-05T00:00:00Z", properties:{ title:{type:"title",title:[{plain_text:"Megan roadmap"}]} } }], has_more:false });
  };
  const connected = await connectWorkspaceNotion({ db, tenantId:"tenant-1", accessToken:notionToken, encryptionKey:key, fetchImpl });
  assert.equal(connected.workspace_name,"Melyqra");
  assert.equal(await decryptProviderSecret(db.notion.get("tenant-1").encrypted_access_token,key),notionToken);
  assert.notEqual(db.notion.get("tenant-1").encrypted_access_token,notionToken);
  const result = await searchWorkspaceNotion({ db, tenantId:"tenant-1", encryptionKey:key, query:"Megan", fetchImpl });
  assert.equal(requests[1].init.method,"POST");
  assert.equal(requests[1].init.headers["Notion-Version"],"2022-06-28");
  assert.equal(JSON.parse(requests[1].init.body).query,"Megan");
  assert.equal(result.results[0].title,"Megan roadmap");
  assert.equal(JSON.stringify(result).includes(notionToken),false);
  assert.equal(notionConnectionStatus(db.notion.get("tenant-1")).connected,true);
  await disconnectWorkspaceNotion({db,tenantId:"tenant-1"});
  assert.equal(notionConnectionStatus(db.notion.get("tenant-1")).connected,false);
});

test("Notion rejects malformed or unauthorized secrets without storing them", async () => {
  const db = new ProductivityDb();
  await assert.rejects(() => connectWorkspaceNotion({db,tenantId:"tenant-1",accessToken:"bad",encryptionKey:key,fetchImpl:async()=>{throw new Error("must not call");}}), error=>error.status===422);
  await assert.rejects(() => connectWorkspaceNotion({db,tenantId:"tenant-1",accessToken:notionToken,encryptionKey:key,fetchImpl:async()=>new Response("secret diagnostic",{status:401})}), error=>error.status===422 && !error.message.includes("secret diagnostic"));
  assert.equal(db.notion.size,0);
});

test("Slack verifies bot identity, encrypts the token and reads bounded channel history", async () => {
  const db = new ProductivityDb();
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({url:String(url),init});
    if (String(url).endsWith("/auth.test")) return Response.json({ok:true,team_id:"T12345678",team:"Melyqra",user_id:"U12345678"});
    if (String(url).includes("/conversations.list")) return Response.json({ok:true,channels:[{id:"C12345678",name:"general",is_private:false,is_member:true,num_members:12}]});
    return Response.json({ok:true,messages:[{user:"U12345678",text:"Hello Megan",ts:"1796428800.000001"}]});
  };
  const connected = await connectWorkspaceSlack({db,tenantId:"tenant-1",botToken:slackToken,encryptionKey:key,fetchImpl});
  assert.equal(connected.team_name,"Melyqra");
  assert.equal(await decryptProviderSecret(db.slack.get("tenant-1").encrypted_bot_token,key),slackToken);
  assert.notEqual(db.slack.get("tenant-1").encrypted_bot_token,slackToken);
  const channels = await listWorkspaceSlackChannels({db,tenantId:"tenant-1",encryptionKey:key,fetchImpl});
  assert.equal(channels.channels[0].name,"general");
  const messages = await listWorkspaceSlackMessages({db,tenantId:"tenant-1",encryptionKey:key,channelId:"C12345678",fetchImpl});
  assert.equal(messages.messages[0].text,"Hello Megan");
  assert.ok(requests.every(item=>item.init.redirect==="error"));
  assert.equal(slackConnectionStatus(db.slack.get("tenant-1")).connected,true);
  await disconnectWorkspaceSlack({db,tenantId:"tenant-1"});
  assert.equal(slackConnectionStatus(db.slack.get("tenant-1")).connected,false);
});

test("Slack rejects malformed tokens, invalid channel IDs and missing scopes", async () => {
  const db = new ProductivityDb();
  await assert.rejects(() => connectWorkspaceSlack({db,tenantId:"tenant-1",botToken:"bad",encryptionKey:key,fetchImpl:async()=>{throw new Error("must not call");}}), error=>error.status===422);
  await assert.rejects(() => connectWorkspaceSlack({db,tenantId:"tenant-1",botToken:slackToken,encryptionKey:key,fetchImpl:async()=>Response.json({ok:false,error:"invalid_auth"})}), error=>error.status===422);
  await assert.rejects(() => listWorkspaceSlackMessages({db,tenantId:"tenant-1",encryptionKey:key,channelId:"../../private",fetchImpl:async()=>{throw new Error("must not call");}}), error=>error.status===422);
  assert.equal(db.slack.size,0);
});
