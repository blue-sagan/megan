import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
  MEGAN_ENCRYPTION_KEY: "a".repeat(64)
};
const runId = "123e4567-e89b-42d3-a456-426614174000";

test("authenticated user can cancel only their own active agent run", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({url,init});
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({id:"user-123"}));
    if (url.pathname === "/rest/v1/agent_runs" && (!init.method || init.method === "GET")) {
      return new Response(JSON.stringify([{id:runId,status:"running"}]));
    }
    if (url.pathname === "/rest/v1/agent_runs" && init.method === "PATCH") {
      return new Response(JSON.stringify([{id:runId,status:"cancelled"}]),{status:200});
    }
    if (url.pathname === "/rest/v1/pending_tool_calls" && init.method === "PATCH") {
      return new Response(null,{status:204});
    }
    throw new Error("Unexpected fetch: "+url.toString());
  };
  try {
    const response = await worker.fetch(new Request("https://megan.test/api/agent/runs/"+runId+"/cancel",{
      method:"POST",
      headers:{authorization:"Bearer user-token","content-type":"application/json"},
      body:"{}"
    }),env);
    const data=await response.json();
    assert.equal(response.status,200);
    assert.equal(data.status,"cancelled");
    assert.equal(data.run_id,runId);
    assert.ok(calls.some(call=>call.url.pathname==="/rest/v1/pending_tool_calls"));
    assert.ok(calls.every(call=>call.url.searchParams.get("user_id")==="eq.user-123" || call.url.pathname==="/auth/v1/user"));
  } finally { globalThis.fetch=originalFetch; }
});

test("cancellation does not reveal or change a run owned by another user", async () => {
  const originalFetch=globalThis.fetch;
  let patchCount=0;
  globalThis.fetch=async input=>{
    const url=new URL(input);
    if(url.pathname==="/auth/v1/user")return new Response(JSON.stringify({id:"user-123"}));
    if(url.pathname==="/rest/v1/agent_runs")return new Response("[]");
    if(url.pathname==="/rest/v1/pending_tool_calls"){patchCount++;return new Response(null,{status:204});}
    throw new Error("Unexpected fetch: "+url.toString());
  };
  try{
    const response=await worker.fetch(new Request("https://megan.test/api/agent/runs/"+runId+"/cancel",{
      method:"POST",headers:{authorization:"Bearer user-token","content-type":"application/json"},body:"{}"
    }),env);
    const data=await response.json();
    assert.equal(response.status,404);
    assert.match(data.error,/not found/i);
    assert.equal(patchCount,0);
  }finally{globalThis.fetch=originalFetch;}
});
