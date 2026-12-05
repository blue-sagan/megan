import assert from "node:assert/strict";
import { test } from "node:test";
import {
  completeWorkspaceMicrosoftOAuth,
  disconnectWorkspaceMicrosoft,
  listWorkspaceMicrosoftCalendarEvents,
  listWorkspaceMicrosoftContacts,
  listWorkspaceMicrosoftTodoLists,
  listWorkspaceMicrosoftTodoTasks,
  listWorkspaceMicrosoftMessages,
  startWorkspaceMicrosoftOAuth,
  workspaceMicrosoftStatus
} from "../src/microsoft-graph.js";
import { decryptProviderSecret } from "../src/provider-vault.js";

const tenant="tenant-one", user="user-one", clientId="12345678-1234-1234-1234-123456789abc";
const clientSecret="microsoft-client-secret-value";
const key=crypto.getRandomValues(new Uint8Array(32));
const scopes="openid profile email offline_access User.Read Mail.Read Calendars.ReadBasic Tasks.Read Contacts.Read";
const grantedScopes="User.Read Mail.Read Calendars.ReadBasic Tasks.Read Contacts.Read";
class MicrosoftDatabase {
  constructor(){this.apps=new Map();this.states=new Map();this.connections=new Map();}
  batch(statements){return Promise.all(statements.map(statement=>statement.run()));}
  prepare(sql){const db=this;return{values:[],bind(...v){this.values=v;return this;},async first(){
    const v=this.values;
    if(sql.includes("FROM tenant_microsoft_app_credentials"))return db.apps.get(v[0])||null;
    if(sql.startsWith("DELETE FROM tenant_microsoft_oauth_states")){const row=db.states.get(v[0]);if(!row||row.tenant_id!==v[1]||row.started_by!==v[2])return null;db.states.delete(v[0]);return row;}
    if(sql.includes("FROM tenant_microsoft_oauth_states"))return db.states.get(v[0])||null;
    if(sql.includes("FROM tenant_microsoft_connections"))return db.connections.get(v[0])||null;
    return null;
  },async run(){
    const v=this.values;
    if(sql.includes("INSERT INTO tenant_microsoft_app_credentials"))db.apps.set(v[0],{tenant_id:v[0],client_id:v[1],encrypted_client_secret:v[2],authority:v[3],redirect_uri:v[4],updated_at:v[5]});
    if(sql.includes("INSERT INTO tenant_microsoft_oauth_states"))db.states.set(v[0],{state_hash:v[0],tenant_id:v[1],started_by:v[2],encrypted_code_verifier:v[3],expires_at:v[5]});
    if(sql.includes("INSERT INTO tenant_microsoft_connections"))db.connections.set(v[0],{tenant_id:v[0],encrypted_refresh_token:v[1],display_name:v[2],email:v[3],granted_scopes:v[4],connected_at:v[5],updated_at:v[6]});
    if(sql.includes("UPDATE tenant_microsoft_connections")){const row=db.connections.get(v[2]);if(row)row.encrypted_refresh_token=v[0];}
    if(sql.includes("DELETE FROM tenant_microsoft_app_credentials"))db.apps.delete(v[0]);
    if(sql.includes("DELETE FROM tenant_microsoft_connections"))db.connections.delete(v[0]);
    if(sql.includes("DELETE FROM tenant_microsoft_oauth_states")){for(const [hash,row] of db.states){if(row.tenant_id===v[0])db.states.delete(hash);}}
    return{meta:{changes:1}};
  }};}
}
function makeResponse(url){
 const s=String(url);
 if(s.includes("/v1.0/me?"))return Response.json({id:"ms-user-123",displayName:"Outlook User",mail:"outlook@example.test",userPrincipalName:"outlook@example.test"});
 if(s.includes("/v1.0/me/messages"))return Response.json({value:[{id:"message-1",subject:"Project update",from:{emailAddress:{name:"Ada",address:"ada@example.test"}},receivedDateTime:"2026-12-05T10:00:00Z",bodyPreview:"Review the launch plan",isRead:false,webLink:"https://outlook.office.com/mail/item/message-1",body:{content:"never included"}}]});
 if(s.includes("/v1.0/me/calendarView"))return Response.json({value:[{id:"event-1",subject:"Planning",start:{dateTime:"2026-12-06T10:00:00",timeZone:"UTC"},end:{dateTime:"2026-12-06T11:00:00",timeZone:"UTC"},location:{displayName:"Teams"},webLink:"https://outlook.office.com/calendar/item/event-1",body:{content:"private body"}}]});
 if(s.includes("/v1.0/me/todo/lists/list-1/tasks"))return Response.json({value:[{id:"todo-1",title:"Prepare release",status:"notStarted",importance:"high",createdDateTime:"2026-12-05T10:00:00Z",body:{content:"private task body"}}]});
 if(s.includes("/v1.0/me/todo/lists"))return Response.json({value:[{id:"list-1",displayName:"Tasks",isOwner:true,isShared:false,wellknownListName:"defaultList"}]});
 if(s.includes("/v1.0/me/contacts"))return Response.json({value:[{id:"contact-1",displayName:"Ada Lovelace",givenName:"Ada",surname:"Lovelace",emailAddresses:[{address:"ada@example.test",name:"Ada"}],businessPhones:["+254700000000"],companyName:"Analytical Engines",jobTitle:"Engineer",personalNotes:"private notes"}]});
 throw new Error("Unexpected Microsoft Graph endpoint: "+s);
}
test("reports configured and connected Outlook status without exposing credentials",()=>{
 assert.deepEqual(workspaceMicrosoftStatus(null,null),{configured:false,connected:false,email:null,display_name:null,mode:"read_only"});
 assert.deepEqual(workspaceMicrosoftStatus({client_id:clientId,encrypted_client_secret:"encrypted-secret"},{encrypted_refresh_token:"encrypted-refresh",email:"outlook@example.test",display_name:"Outlook User"}),{configured:true,connected:true,email:"outlook@example.test",display_name:"Outlook User",mode:"read_only"});
});
test("starts Microsoft PKCE OAuth and stores the client secret encrypted per workspace",async()=>{
 const db=new MicrosoftDatabase();
 const result=await startWorkspaceMicrosoftOAuth({db,tenantId:tenant,userId:user,clientId,clientSecret,authority:"common",encryptionKey:key});
 const url=new URL(result.authorization_url);
 assert.equal(url.origin,"https://login.microsoftonline.com");
 assert.equal(url.pathname,"/common/oauth2/v2.0/authorize");
 assert.equal(url.searchParams.get("client_id"),clientId);
 assert.equal(url.searchParams.get("redirect_uri"),"https://megan.melyqratech.site/api/workspace/microsoft/callback");
 assert.equal(url.searchParams.get("code_challenge_method"),"S256");
 assert.ok(url.searchParams.get("code_challenge"));
 assert.ok(url.searchParams.get("state"));
 assert.ok(url.searchParams.get("scope").includes("Mail.Read"));
 assert.ok(url.searchParams.get("scope").includes("Calendars.ReadBasic"));
 assert.ok(url.searchParams.get("scope").includes("Tasks.Read"));
 assert.ok(url.searchParams.get("scope").includes("Contacts.Read"));
 const app=db.apps.get(tenant);
 assert.notEqual(app.encrypted_client_secret,clientSecret);
 assert.equal(await decryptProviderSecret(app.encrypted_client_secret,key),clientSecret);
 assert.equal(db.states.size,1);
 const storedState=[...db.states.values()][0];
 assert.notEqual(storedState.encrypted_code_verifier,undefined);
 assert.equal(await decryptProviderSecret(storedState.encrypted_code_verifier,key).then(v=>v.length>20),true);
 assert.equal(JSON.stringify(result).includes(clientSecret),false);
});
test("completes OAuth only for the same workspace user and encrypts the refresh token",async()=>{
 const db=new MicrosoftDatabase();
 const started=await startWorkspaceMicrosoftOAuth({db,tenantId:tenant,userId:user,clientId,clientSecret,authority:"common",encryptionKey:key});
 const state=new URL(started.authorization_url).searchParams.get("state");
 const calls=[];
 const response=await completeWorkspaceMicrosoftOAuth({
  request:new Request("https://megan.melyqratech.site/api/workspace/microsoft/callback?code=auth-code&state="+encodeURIComponent(state)),
  db,tenantId:tenant,userId:user,encryptionKey:key,
  fetchImpl:async(url,init)=>{calls.push({url:String(url),init});if(String(url).includes("/oauth2/v2.0/token"))return Response.json({access_token:"access-token",refresh_token:"refresh-token",scope:grantedScopes});return makeResponse(url);}
 });
 assert.equal(response.status,302);
 assert.equal(response.headers.get("Location"),"https://megan.melyqratech.site/app?microsoft=connected");
 assert.ok(calls.some(c=>c.url.startsWith("https://graph.microsoft.com/v1.0/me?")));
 const stored=db.connections.get(tenant);
 assert.notEqual(stored.encrypted_refresh_token,"refresh-token");
 assert.equal(await decryptProviderSecret(stored.encrypted_refresh_token,key),"refresh-token");
 assert.equal(stored.email,"outlook@example.test");
 assert.equal(db.states.size,0);
 const callsBeforeReplay=calls.length;
 await assert.rejects(()=>completeWorkspaceMicrosoftOAuth({
  request:new Request("https://megan.melyqratech.site/api/workspace/microsoft/callback?code=replay&state="+encodeURIComponent(state)),
  db,tenantId:tenant,userId:user,encryptionKey:key,
  fetchImpl:async()=>{throw new Error("replayed OAuth state must not contact Microsoft");}
 }),error=>error.status===400);
 assert.equal(calls.length,callsBeforeReplay);
});
test("rejects OAuth state from a different signed-in user before exchanging tokens",async()=>{
 const db=new MicrosoftDatabase();
 const started=await startWorkspaceMicrosoftOAuth({db,tenantId:tenant,userId:user,clientId,clientSecret,authority:"common",encryptionKey:key});
 const state=new URL(started.authorization_url).searchParams.get("state");let calls=0;
 await assert.rejects(()=>completeWorkspaceMicrosoftOAuth({request:new Request("https://megan.melyqratech.site/api/workspace/microsoft/callback?code=code&state="+state),db,tenantId:tenant,userId:"another-user",encryptionKey:key,fetchImpl:async()=>{calls++;return Response.json({});}}),e=>e.status===400);
 assert.equal(calls,0);
});
test("loads sanitized read-only Outlook messages and calendar events",async()=>{
 const db=new MicrosoftDatabase();
 await startWorkspaceMicrosoftOAuth({db,tenantId:tenant,userId:user,clientId,clientSecret,authority:"common",encryptionKey:key});
 const refresh=await import("../src/provider-vault.js").then(m=>m.encryptProviderSecret("refresh-token",key));
 db.connections.set(tenant,{tenant_id:tenant,encrypted_refresh_token:refresh,email:"outlook@example.test",display_name:"Outlook User",granted_scopes:scopes});
 const calls=[];
 const fetchImpl=async(url,init)=>{calls.push({url:String(url),init});if(String(url).includes("/oauth2/v2.0/token"))return Response.json({access_token:"access-token",scope:scopes});return makeResponse(url);};
 const messages=await listWorkspaceMicrosoftMessages({db,tenantId:tenant,encryptionKey:key,fetchImpl});
 assert.equal(messages.messages.length,1);
 assert.equal(messages.messages[0].subject,"Project update");
 assert.equal(JSON.stringify(messages).includes("never included"),false);
 const events=await listWorkspaceMicrosoftCalendarEvents({db,tenantId:tenant,encryptionKey:key,fetchImpl});
 assert.equal(events.events[0].subject,"Planning");
 assert.equal(JSON.stringify(events).includes("private body"),false);
 assert.ok(calls.every(x=>x.init.method==="GET"||x.init.method==="POST"));
 assert.ok(calls.filter(x=>x.url.startsWith("https://graph.microsoft.com")).every(x=>x.init.method==="GET"&&x.init.redirect==="error"));
});
test("isolates Outlook credentials by workspace and disconnects securely",async()=>{
 const db=new MicrosoftDatabase();
 await startWorkspaceMicrosoftOAuth({db,tenantId:tenant,userId:user,clientId,clientSecret,authority:"common",encryptionKey:key});
 db.connections.set(tenant,{tenant_id:tenant,encrypted_refresh_token:await import("../src/provider-vault.js").then(m=>m.encryptProviderSecret("refresh-token",key)),email:"outlook@example.test"});
 await assert.rejects(()=>listWorkspaceMicrosoftMessages({db,tenantId:"tenant-two",encryptionKey:key,fetchImpl:async()=>{throw new Error("should not call");}}),e=>e.status===404);
 assert.deepEqual(await disconnectWorkspaceMicrosoft({db,tenantId:tenant}),{disconnected:true});
 assert.equal(db.apps.size,0);assert.equal(db.connections.size,0);assert.equal(db.states.size,0);
});


test("loads sanitized Microsoft To Do lists and tasks without private task bodies", async () => {
 const db=new MicrosoftDatabase();
 await startWorkspaceMicrosoftOAuth({db,tenantId:tenant,userId:user,clientId,clientSecret,authority:"common",encryptionKey:key});
 const refresh=await import("../src/provider-vault.js").then(m=>m.encryptProviderSecret("refresh-token",key));
 db.connections.set(tenant,{tenant_id:tenant,encrypted_refresh_token:refresh,email:"outlook@example.test",display_name:"Outlook User",granted_scopes:scopes});
 const fetchImpl=async(url)=>String(url).includes("/oauth2/v2.0/token")?Response.json({access_token:"access-token",scope:scopes}):makeResponse(url);
 const lists=await listWorkspaceMicrosoftTodoLists({db,tenantId:tenant,encryptionKey:key,fetchImpl});
 assert.equal(lists.lists[0].display_name,"Tasks");
 const tasks=await listWorkspaceMicrosoftTodoTasks({db,tenantId:tenant,encryptionKey:key,listId:"list-1",fetchImpl});
 assert.equal(tasks.tasks[0].title,"Prepare release");
 assert.equal(tasks.tasks[0].status,"notStarted");
 assert.equal(JSON.stringify(tasks).includes("private task body"),false);
});

test("loads sanitized Outlook contacts and omits private notes", async () => {
 const db=new MicrosoftDatabase();
 await startWorkspaceMicrosoftOAuth({db,tenantId:tenant,userId:user,clientId,clientSecret,authority:"common",encryptionKey:key});
 const refresh=await import("../src/provider-vault.js").then(m=>m.encryptProviderSecret("refresh-token",key));
 db.connections.set(tenant,{tenant_id:tenant,encrypted_refresh_token:refresh,email:"outlook@example.test",display_name:"Outlook User",granted_scopes:scopes});
 const fetchImpl=async(url)=>String(url).includes("/oauth2/v2.0/token")?Response.json({access_token:"access-token",scope:scopes}):makeResponse(url);
 const result=await listWorkspaceMicrosoftContacts({db,tenantId:tenant,encryptionKey:key,fetchImpl});
 assert.equal(result.contacts[0].display_name,"Ada Lovelace");
 assert.equal(result.contacts[0].email,"ada@example.test");
 assert.equal(JSON.stringify(result).includes("private notes"),false);
});

test("rejects malformed Microsoft To Do list identifiers before making Graph requests", async () => {
 const db=new MicrosoftDatabase();
 await startWorkspaceMicrosoftOAuth({db,tenantId:tenant,userId:user,clientId,clientSecret,authority:"common",encryptionKey:key});
 const refresh=await import("../src/provider-vault.js").then(m=>m.encryptProviderSecret("refresh-token",key));
 db.connections.set(tenant,{tenant_id:tenant,encrypted_refresh_token:refresh,email:"outlook@example.test",display_name:"Outlook User",granted_scopes:scopes});
 let graphCalls=0;
 await assert.rejects(()=>listWorkspaceMicrosoftTodoTasks({db,tenantId:tenant,encryptionKey:key,listId:"../me/messages",fetchImpl:async(url)=>{if(String(url).startsWith("https://graph.microsoft.com"))graphCalls++;return Response.json({access_token:"x"});}}),e=>e.status===422);
 assert.equal(graphCalls,0);
});
