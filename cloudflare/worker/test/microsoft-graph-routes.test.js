import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";
test("workspace Microsoft routes require Google sign-in before outbound requests",async()=>{
 let outbound=0;
 const env={DB:{prepare:()=>({bind:()=>({first:async()=>null})})},MEGAN_INTEGRATION_ENCRYPTION_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")};
 const paths=[["/api/workspace/microsoft/status","GET"],["/api/workspace/microsoft/messages","GET"],["/api/workspace/microsoft/calendar/events","GET"],["/api/workspace/microsoft/connect","POST"],["/api/workspace/microsoft/callback?code=code&state=state","GET"],["/api/workspace/microsoft","DELETE"]];
 for(const [path,method] of paths){const response=await handleRequest(new Request("https://megan.melyqratech.site"+path,{method,...(method==="POST"?{headers:{"Content-Type":"application/json"},body:JSON.stringify({client_id:"12345678-1234-1234-1234-123456789abc",client_secret:"microsoft-secret-value",authority:"common"})}:{})}),env,{fetchImpl:async()=>{outbound++;return Response.json({});}});assert.equal(response.status,401,path+" must require Google sign-in");}
 assert.equal(outbound,0);
});
