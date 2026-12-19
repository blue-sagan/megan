import test from "node:test";
import assert from "node:assert/strict";
import { normalizePushSubscription } from "../src/security/pushSubscriptions.js";
const p256dh=Buffer.alloc(65,7).toString("base64url");const auth=Buffer.alloc(16,9).toString("base64url");
const valid={endpoint:"https://fcm.googleapis.com/fcm/send/token",expirationTime:null,keys:{p256dh,auth}};
test("accepts a valid HTTPS FCM subscription",()=>{assert.deepEqual(normalizePushSubscription(valid),valid);});
test("rejects non-HTTPS and unapproved push endpoints",()=>{assert.throws(()=>normalizePushSubscription({...valid,endpoint:"http://fcm.googleapis.com/send"}),/host/i);assert.throws(()=>normalizePushSubscription({...valid,endpoint:"https://attacker.example/push"}),/host/i);});
test("rejects endpoint credentials and non-standard ports",()=>{assert.throws(()=>normalizePushSubscription({...valid,endpoint:"https://user:pass@fcm.googleapis.com/send"}),/host/i);assert.throws(()=>normalizePushSubscription({...valid,endpoint:"https://fcm.googleapis.com:8443/send"}),/host/i);});
test("rejects malformed or oversized subscription keys and endpoints",()=>{assert.throws(()=>normalizePushSubscription({...valid,keys:{p256dh:"bad",auth}}),/keys/i);assert.throws(()=>normalizePushSubscription({...valid,endpoint:"https://fcm.googleapis.com/"+"x".repeat(2100)}),/too long/i);});
test("accepts Firefox and Apple Web Push service hostnames",()=>{assert.equal(normalizePushSubscription({...valid,endpoint:"https://updates.push.services.mozilla.com/wpush/v2/abc"}).endpoint.startsWith("https://"),true);assert.equal(normalizePushSubscription({...valid,endpoint:"https://web.push.apple.com/Q123"}).endpoint.startsWith("https://"),true);});

test("Worker push endpoints are authenticated, account-scoped and use the encrypted Web Push sender",async()=>{
  const worker=await (await import("node:fs/promises")).readFile(new URL("../worker.js",import.meta.url),"utf8");
  assert.match(worker,/async function pushApi\(request, env, url\)/);
  assert.match(worker,/const auth = await requireUser\(request, env\)/);
  assert.match(worker,/WHERE user_id = \?/);
  assert.match(worker,/buildPushPayload/);
  assert.match(worker,/VAPID_PRIVATE_KEY/);
  assert.match(worker,/redirect: "error"/);
});
test("service worker displays push payloads safely and keeps notification clicks on Megan's origin",async()=>{
  const sw=await (await import("node:fs/promises")).readFile(new URL("../public/app-sw.js",import.meta.url),"utf8");
  assert.match(sw,/addEventListener\("push"/);
  assert.match(sw,/showNotification/);
  assert.match(sw,/addEventListener\("notificationclick"/);
  assert.match(sw,/parsed\.origin === self\.location\.origin/);
});
test("notification settings UI supports permission, subscribe, unsubscribe and test delivery",async()=>{
  const ui=await (await import("node:fs/promises")).readFile(new URL("../megan-command-center/src/components/NotificationsWorkspace.tsx",import.meta.url),"utf8");
  for(const term of ["Notification.requestPermission","pushManager.subscribe","/api/push/subscribe","/api/push/test","subscription.unsubscribe"])assert.ok(ui.includes(term),"missing "+term);
});

test("Web Push sender builds an encrypted aes128gcm payload and VAPID authorization",async()=>{
  const {generateKeyPairSync,randomBytes}=await import("node:crypto");
  const {buildPushPayload}=await import("@block65/webcrypto-web-push");
  const makePair=()=>generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  const raw=key=>{const jwk=key.export({format:"jwk"});return Buffer.concat([Buffer.from([4]),Buffer.from(jwk.x,"base64url"),Buffer.from(jwk.y,"base64url")]).toString("base64url");};
  const server=makePair(),client=makePair(),privateJwk=server.privateKey.export({format:"jwk"});
  const payload=await buildPushPayload({data:{title:"Megan test",body:"Encrypted test",url:"/app"},options:{ttl:60,urgency:"normal"}},{endpoint:"https://fcm.googleapis.com/fcm/send/test",expirationTime:null,keys:{p256dh:raw(client.publicKey),auth:randomBytes(16).toString("base64url")}},{subject:"https://melyqratech.site",publicKey:raw(server.publicKey),privateKey:privateJwk.d});
  assert.equal(payload.method,"post");assert.equal(payload.headers["content-encoding"],"aes128gcm");assert.match(payload.headers.authorization,/^vapid t=/);assert.equal(payload.body.byteLength,4096);
});

test("Worker caps registered devices per account and scopes deletions to the owner",async()=>{const worker=await (await import("node:fs/promises")).readFile(new URL("../worker.js",import.meta.url),"utf8");assert.match(worker,/maximum of 10 registered devices/);assert.match(worker,/DELETE FROM push_subscriptions WHERE user_id = \? AND endpoint = \?/);});
