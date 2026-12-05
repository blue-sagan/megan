import assert from "node:assert/strict";
import { test } from "node:test";
import { beginLogin, finishLogin, exchangeDesktopCode } from "../src/session-auth.js";

function database() {
  const states = new Map(), codes = new Map(), accounts = new Map(), sessions = [];
  const db = {
    prepare(sql) {
      return { sql, values: [], bind(...values) { this.values=values; return this; },
        async run() {
          if (sql.includes("INSERT INTO m3gan_login_states")) states.set(this.values[0], { code_verifier:this.values[1], return_to:this.values[4], desktop_challenge:this.values[5] });
          if (sql.includes("INSERT INTO m3gan_desktop_auth_codes")) codes.set(this.values[0], { challenge_hash:this.values[1], user_id:this.values[2], tenant_id:this.values[3], email:this.values[4], expires_at:this.values[5] });
          if (sql.includes("INSERT INTO m3gan_sessions")) sessions.push({ token_hash:this.values[0], owner_id:this.values[1], email:this.values[2], user_id:this.values[5] });
          return {meta:{changes:1}};
        },
        async first() {
          if (sql.includes("DELETE FROM m3gan_login_states")) { const row=states.get(this.values[0]); states.delete(this.values[0]); return row||null; }
          if (sql.includes("SELECT owner_id,email FROM m3gan_google_accounts")) return accounts.get(this.values[0])||null;
          if (sql.includes("SELECT challenge_hash FROM m3gan_desktop_auth_codes")) return codes.get(this.values[0]) || null;
          if (sql.includes("DELETE FROM m3gan_desktop_auth_codes")) { const row=codes.get(this.values[0]); codes.delete(this.values[0]); return row||null; }
          return null;
        },
        async all(){return {results:[]};}
      };
    },
    async batch(statements) {
      for (const s of statements) {
        if (s.sql.includes("INSERT INTO m3gan_google_accounts")) accounts.set(s.values[0],{google_sub:s.values[0],email:s.values[1],owner_id:s.values[2]});
      }
    }
  };
  return {DB:db,codes,sessions};
}
const claims={aud:"client.apps.googleusercontent.com",iss:"https://accounts.google.com",email_verified:"true",sub:"desktop-user",email:"desktop@example.com",name:"Desktop User"};
async function completeLogin(env, challenge) {
  const start=await beginLogin(env,"/app",challenge);
  const state=new URL(start.headers.get("Location")).searchParams.get("state");
  let call=0;
  return finishLogin(new Request("https://megan.melyqratech.site/api/integrations/google/callback?code=auth-code&state="+encodeURIComponent(state)),env,async()=>++call===1?Response.json({id_token:"id"}):Response.json(claims));
}
test("desktop login stores a PKCE challenge and returns through the Megan protocol", async()=>{
  const env=database(); env.GOOGLE_CLIENT_ID="client.apps.googleusercontent.com"; env.GOOGLE_CLIENT_SECRET="secret";
  const verifier="v".repeat(43);
  const challenge=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/g,"");
  const response=await completeLogin(env,challenge);
  assert.equal(response.status,302);
  assert.match(response.headers.get("Location"),/^megan:\/\/auth\/callback\?code=/);
  assert.equal(env.codes.size,1);
  assert.equal(env.sessions.length,0);
});
test("desktop auth code is one-time and requires the matching PKCE verifier", async()=>{
  const env=database(); env.GOOGLE_CLIENT_ID="client.apps.googleusercontent.com"; env.GOOGLE_CLIENT_SECRET="secret";
  const verifier="v".repeat(43);
  const challenge=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/g,"");
  const response=await completeLogin(env,challenge);
  const code=new URL(response.headers.get("Location")).searchParams.get("code");
  await assert.rejects(()=>exchangeDesktopCode(env,code,"x".repeat(43)),/invalid or expired/i);
  const result=await exchangeDesktopCode(env,code,verifier);
  assert.ok(result.sessionToken);
  assert.equal(result.email,"desktop@example.com");
  assert.equal(env.sessions.length,1);
  await assert.rejects(()=>exchangeDesktopCode(env,code,verifier),/invalid or expired/i);
});
