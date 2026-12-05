import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";

function db() {
  return { prepare() { return { bind(){return this;}, async first(){return null;}, async run(){return {meta:{changes:0}};}, async all(){return {results:[]};} }; } };
}

test("Notion and Slack integration APIs require an authenticated workspace session", async () => {
  const env={DB:db()};
  const paths=[
    ["/api/workspace/notion/status","GET"],
    ["/api/workspace/notion/connect","POST"],
    ["/api/workspace/notion/search?q=roadmap","GET"],
    ["/api/workspace/notion","DELETE"],
    ["/api/workspace/slack/status","GET"],
    ["/api/workspace/slack/connect","POST"],
    ["/api/workspace/slack/channels","GET"],
    ["/api/workspace/slack/messages?channel_id=C12345678","GET"],
    ["/api/workspace/slack","DELETE"]
  ];
  for(const [path,method] of paths){
    const response=await handleRequest(new Request("https://megan.melyqratech.site"+path,{
      method,headers:{"Content-Type":"application/json"},...(method==="POST"?{body:"{}"}:{})
    }),env);
    assert.equal(response.status,401,path);
  }
});
