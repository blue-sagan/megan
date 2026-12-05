import assert from "node:assert/strict";
import { test } from "node:test";
import { detectWorkspaceChatIntent, fetchWorkspaceChatContext } from "../src/workspace-chat-tools.js";

test("detects explicit read-only Notion and Slack requests", () => {
  assert.deepEqual(detectWorkspaceChatIntent("Search my Notion for the Megan roadmap"), ["notion"]);
  assert.deepEqual(detectWorkspaceChatIntent("Show me messages in Slack #general"), ["slack"]);
  assert.deepEqual(detectWorkspaceChatIntent("Send a Slack message to #general"), []);
});

test("retrieves bounded Notion search results and Slack channel context", async () => {
  const connectors = {
    notion: { search: async ({query}) => ({results:[{title:"Megan roadmap",object:"page",url:"https://www.notion.so/example"}],query}) },
    slack: {
      channels: async () => ({channels:[{id:"C12345678",name:"general",is_member:true,num_members:4}]}),
      messages: async ({channelId}) => ({messages:[{user:"U123",text:"A message in "+channelId,ts:"1796428800.0"}]})
    }
  };
  const notion = await fetchWorkspaceChatContext({
    intents:["notion"],message:"Search Notion for Megan roadmap",db:{},tenantId:"tenant-1",encryptionKey:new Uint8Array(32),connectors
  });
  assert.match(notion,/Megan roadmap/);
  const slack = await fetchWorkspaceChatContext({
    intents:["slack"],message:"Show messages in Slack #general",db:{},tenantId:"tenant-1",encryptionKey:new Uint8Array(32),connectors
  });
  assert.match(slack,/A message in C12345678/);
  assert.match(slack,/read-only/);
});
