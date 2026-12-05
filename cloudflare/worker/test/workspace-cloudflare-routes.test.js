import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";

test("workspace Cloudflare routes require Google sign-in before contacting Cloudflare", async () => {
  let outbound=0;
  const env={DB:{prepare:()=>({bind:()=>({first:async()=>null})})},MEGAN_INTEGRATION_ENCRYPTION_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")};
  const paths=[
    ["/api/workspace/cloudflare/status","GET"],
    ["/api/workspace/cloudflare/workers","GET"],
    ["/api/workspace/cloudflare/deployments?script=worker","GET"],
    ["/api/workspace/cloudflare/connect","POST"],
    ["/api/workspace/cloudflare","DELETE"]
  ];
  for(const [path,method] of paths){
    const response=await handleRequest(new Request("https://megan.melyqratech.site"+path,{
      method,
      ...(method==="POST"?{headers:{"Content-Type":"application/json"},body:JSON.stringify({account_id:"1234567890abcdef1234567890abcdef",access_token:"cf_"+"a".repeat(48)})}:{})
    }),env,{fetchImpl:async()=>{outbound+=1;return Response.json({success:true,result:[]});}});
    assert.equal(response.status,401,path+" must require Google sign-in");
  }
  assert.equal(outbound,0,"unauthenticated requests must not contact Cloudflare");
});
