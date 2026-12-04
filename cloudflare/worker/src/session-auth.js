import { authenticateAccessRequest } from "./access.js";
const C="__Host-m3gan_session",R="https://megan.melyqratech.site/api/integrations/google/callback",E=new TextEncoder(),B=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,""),H=async s=>B(new Uint8Array(await crypto.subtle.digest("SHA-256",E.encode(s)))),N=()=>B(crypto.getRandomValues(new Uint8Array(32)));
function readCookies(req){return (req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).filter(x=>x.startsWith(C+"=")).map(x=>x.slice(C.length+1)).filter(Boolean)}
export async function sessionIdentity(req,env,authOptions={}){if(req.headers.has("Cf-Access-Jwt-Assertion")||new URL(req.url).hostname.endsWith(".example.test"))return authenticateAccessRequest(req,env,authOptions);if(!env.DB)return null;for(const value of readCookies(req)){try{const token=decodeURIComponent(value);const r=await env.DB.prepare("SELECT owner_id,email FROM m3gan_sessions WHERE token_hash=? AND expires_at>?").bind(await H(token),new Date().toISOString()).first();if(r)return {id:r.owner_id,email:r.email};}catch{continue}}return null}
export async function beginLogin(env){if(!env.DB||!env.GOOGLE_CLIENT_ID||!env.GOOGLE_CLIENT_SECRET)return new Response("Google sign-in is not configured.",{status:503});const state=N(),verifier=N(),challenge=B(new Uint8Array(await crypto.subtle.digest("SHA-256",E.encode(verifier)))),now=new Date();await env.DB.prepare("INSERT INTO m3gan_login_states(state_hash,code_verifier,created_at,expires_at) VALUES(?,?,?,?)").bind(await H(state),verifier,now.toISOString(),new Date(now.getTime()+600000).toISOString()).run();const u=new URL("https://accounts.google.com/o/oauth2/v2/auth");Object.entries({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:R,response_type:"code",scope:"openid email profile",state,code_challenge:challenge,code_challenge_method:"S256",prompt:"select_account"}).forEach(([k,v])=>u.searchParams.set(k,v));return Response.redirect(u,302)}
export async function finishLogin(req,env,fetcher=fetch){const u=new URL(req.url),state=u.searchParams.get("state")||"",code=u.searchParams.get("code")||"";if(u.searchParams.get("error"))return Response.redirect(new URL("/", u.origin).toString(),302);if(!state||!code)return new Response("Incomplete Google callback.",{status:400});const p=await env.DB.prepare("DELETE FROM m3gan_login_states WHERE state_hash=? AND expires_at>? RETURNING code_verifier").bind(await H(state),new Date().toISOString()).first();if(!p)return new Response("Google login state expired. Try again.",{status:400});const tr=await fetcher("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,redirect_uri:R,grant_type:"authorization_code",code_verifier:p.code_verifier})});const tokenResult=await tr.json().catch(()=>({}));
if(!tr.ok){
 const providerError=typeof tokenResult.error==="string"?tokenResult.error:"unknown_error";
 const guidance={
  invalid_client:"Google rejected the OAuth client credentials. The Worker client ID and client secret must come from the same Google Cloud Web application OAuth client.",
  redirect_uri_mismatch:"Google rejected the callback URL. The authorized redirect URI must exactly match https://megan.melyqratech.site/api/integrations/google/callback.",
  invalid_grant:"Google rejected this authorization code. It may be expired, already used, or paired with a different PKCE verifier. Start a fresh sign-in; if it repeats, verify the OAuth client and callback URL."
 };
 const message=guidance[providerError]||"Google rejected the token exchange. Verify the OAuth Web application client, secret, and exact callback URL.";
 console.error("Megan Google OAuth token exchange rejected:",providerError);
 return new Response("Google token exchange failed ("+providerError+"). "+message,{status:502,headers:{"Cache-Control":"no-store","Content-Type":"text/plain; charset=utf-8"}});
}
const tok=tokenResult;if(!tok.id_token)return new Response("Google identity token missing.",{status:502});const ir=await fetcher("https://oauth2.googleapis.com/tokeninfo?id_token="+encodeURIComponent(tok.id_token));if(!ir.ok)return new Response("Google identity verification failed.",{status:401});const c=await ir.json();if(c.aud!==env.GOOGLE_CLIENT_ID||!["accounts.google.com","https://accounts.google.com"].includes(c.iss)||String(c.email_verified)!=="true"||!c.sub||!c.email)return new Response("Invalid Google identity.",{status:401});
 const email=c.email.trim().toLowerCase(),allowed=(env.MEGAN_OWNER_EMAIL||"").trim().toLowerCase();
 if(!allowed)return new Response("Megan's Google owner email is not configured.",{status:503});
 if(email!==allowed)return new Response("This Google account is not authorized for this Megan workspace.",{status:403});
 const existing=await env.DB.prepare("SELECT owner_id,email FROM m3gan_google_accounts WHERE google_sub=?").bind(c.sub).first();
 let ownerId=existing?.owner_id;
 if(existing && existing.email!==email)return new Response("Google account mapping does not match this email.",{status:403});
 if(!ownerId){
  const tables=["actions","audit_events","conversations","conversation_messages","memories","scheduled_tasks","scheduled_task_runs","google_connections","ai_usage_daily","ai_usage_minute"];
  const ids=new Set();
  for(const table of tables){const rows=await env.DB.prepare("SELECT DISTINCT owner_id FROM "+table).all();for(const row of rows.results||[])ids.add(row.owner_id);}
  if(ids.size>1)return new Response("Existing Megan data belongs to multiple workspace identities. Owner mapping needs administrator reconciliation.",{status:409});
  ownerId=ids.size===1?[...ids][0]:"google:"+c.sub;
  await env.DB.prepare("INSERT INTO m3gan_google_accounts(google_sub,email,owner_id,created_at) VALUES(?,?,?,?)").bind(c.sub,email,ownerId,new Date().toISOString()).run();
 }
 const t=N(),now=new Date().toISOString();await env.DB.prepare("INSERT INTO m3gan_sessions(token_hash,owner_id,email,created_at,expires_at) VALUES(?,?,?,?,?)").bind(await H(t),ownerId,email,now,new Date(Date.now()+604800000).toISOString()).run();return new Response(null,{status:302,headers:{Location:"/app","Set-Cookie":C+"="+encodeURIComponent(t)+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800","Cache-Control":"no-store"}})}
export async function endSession(req,env){const values=readCookies(req);for(const value of values){try{await env.DB?.prepare("DELETE FROM m3gan_sessions WHERE token_hash=?").bind(await H(decodeURIComponent(value))).run()}catch{}}return new Response(null,{status:302,headers:{Location:"/","Set-Cookie":C+"=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0","Cache-Control":"no-store"}})}
