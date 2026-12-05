import assert from "node:assert/strict";
import { test } from "node:test";
import { beginLogin, finishLogin } from "../src/session-auth.js";

function createDatabase() {
  const states = new Map();
  const accounts = new Map();
  const users = new Map();
  const tenants = new Map();
  const memberships = new Map();
  const sessions = [];
  const db = {
    prepare(sql) {
      return {
        sql,
        values: [],
        bind(...values) { this.values = values; return this; },
        async run() {
          if (sql.includes("INSERT INTO m3gan_login_states")) states.set(this.values[0], { code_verifier:this.values[1], return_to:this.values[4] });
          if (sql.includes("INSERT INTO m3gan_sessions")) sessions.push({
            token_hash: this.values[0], owner_id: this.values[1], email: this.values[2], user_id: this.values[5]
          });
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes("DELETE FROM m3gan_login_states")) {
            const verifier = states.get(this.values[0]);
            states.delete(this.values[0]);
            return verifier || null;
          }
          if (sql.includes("SELECT owner_id,email FROM m3gan_google_accounts")) return accounts.get(this.values[0]) || null;
          return null;
        }
      };
    },
    async batch(statements) {
      for (const statement of statements) {
        const [a,b,c,d,e] = statement.values;
        if (statement.sql.includes("INSERT INTO users")) users.set(a, { id:a,email:b,display_name:c });
        if (statement.sql.includes("INSERT INTO tenants")) tenants.set(a, { id:a,name:b });
        if (statement.sql.includes("INSERT INTO tenant_memberships")) memberships.set(a+":"+b, { tenant_id:a,user_id:b,role:"owner" });
        if (statement.sql.includes("INSERT INTO m3gan_google_accounts")) accounts.set(a, { google_sub:a,email:b,owner_id:c });
      }
      return [];
    }
  };
  return { db, accounts, users, tenants, memberships, sessions };
}

async function signIn(db, claims, returnTo = "/app") {
  const env = { DB: db, GOOGLE_CLIENT_ID: "megan-client.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "secret" };
  const start = await beginLogin(env, returnTo);
  const state = new URL(start.headers.get("Location")).searchParams.get("state");
  let call = 0;
  const response = await finishLogin(
    new Request("https://megan.melyqratech.site/api/integrations/google/callback?code=auth-code&state="+encodeURIComponent(state)),
    env,
    async () => {
      call += 1;
      return call === 1
        ? Response.json({ id_token:"signed-google-id-token" })
        : Response.json(claims);
    }
  );
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), (returnTo.startsWith("/app?workspace_invite=") || ["/app/approvals","/app/activity","/app/schedules","/app/connections","/app/memory","/app/workspace"].includes(returnTo)) ? returnTo : "/app");
}

test("creates a separate personal workspace for each verified Google user", async () => {
  const state = createDatabase();
  await signIn(state.db, { aud:"megan-client.apps.googleusercontent.com",iss:"https://accounts.google.com",email_verified:"true",sub:"google-user-one",email:"one@example.com",name:"One" });
  await signIn(state.db, { aud:"megan-client.apps.googleusercontent.com",iss:"https://accounts.google.com",email_verified:"true",sub:"google-user-two",email:"two@example.com",name:"Two" });
  assert.equal(state.users.size, 2);
  assert.equal(state.tenants.size, 2);
  assert.equal(state.memberships.size, 2);
  const [first,second] = [...state.sessions];
  assert.notEqual(first.owner_id, second.owner_id);
  assert.equal(first.owner_id, "workspace:google-user-one");
  assert.equal(second.owner_id, "workspace:google-user-two");
  assert.equal(first.user_id, "google-user-one");
  assert.equal(second.user_id, "google-user-two");
});

test("keeps an existing Google account attached to its original tenant", async () => {
  const state = createDatabase();
  state.accounts.set("google-existing", { google_sub:"google-existing",email:"existing@example.com",owner_id:"legacy-personal-workspace" });
  state.users.set("google-existing", { id:"google-existing",email:"existing@example.com" });
  state.tenants.set("legacy-personal-workspace", { id:"legacy-personal-workspace" });
  await signIn(state.db, { aud:"megan-client.apps.googleusercontent.com",iss:"https://accounts.google.com",email_verified:"true",sub:"google-existing",email:"existing@example.com",name:"Existing" });
  assert.equal(state.tenants.size, 1);
  assert.equal(state.sessions[0].owner_id, "legacy-personal-workspace");
  assert.equal(state.sessions[0].user_id, "google-existing");
});

test("preserves a workspace invitation through Google login without allowing open redirects", async () => {
  const state = createDatabase();
  const token = "A".repeat(43);
  await signIn(
    state.db,
    { aud:"megan-client.apps.googleusercontent.com",iss:"https://accounts.google.com",email_verified:"true",sub:"google-invitee",email:"invitee@example.com",name:"Invitee" },
    "/app?workspace_invite=" + token
  );
  const stateKey = [...state.sessions][0];
  assert.ok(stateKey);
  const env = { DB: state.db, GOOGLE_CLIENT_ID: "megan-client.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "secret" };
  const start = await beginLogin(env, "https://evil.example/steal");
  const stateValue = new URL(start.headers.get("Location")).searchParams.get("state");
  let call = 0;
  const response = await finishLogin(
    new Request("https://megan.melyqratech.site/api/integrations/google/callback?code=auth-code&state="+encodeURIComponent(stateValue)),
    env,
    async () => {
      call += 1;
      return call === 1
        ? Response.json({ id_token:"signed-google-id-token" })
        : Response.json({ aud:"megan-client.apps.googleusercontent.com",iss:"https://accounts.google.com",email_verified:"true",sub:"google-invitee",email:"invitee@example.com",name:"Invitee" });
    }
  );
  assert.equal(response.headers.get("Location"), "/app");
});

test("preserves the dedicated approvals page through Google sign-in", async () => {
  const state = createDatabase();
  await signIn(
    state.db,
    { aud:"megan-client.apps.googleusercontent.com",iss:"https://accounts.google.com",email_verified:"true",sub:"google-page-user",email:"pages@example.com",name:"Pages" },
    "/app/approvals"
  );
  assert.equal(state.sessions[0].owner_id, "workspace:google-page-user");
});
