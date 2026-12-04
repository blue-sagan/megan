import assert from "node:assert/strict";
import { test } from "node:test";
import { handleRequest } from "../src/index.js";
import { encryptSecret } from "../src/google-oauth.js";
import { createAccessFixture } from "./helpers.js";

class GoogleDatabase {
  constructor(encryptedToken) {
    this.encryptedToken = encryptedToken;
    this.owners = [];
  }
  prepare(sql) {
    const db = this;
    return {
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() {
        if (sql.includes("SELECT granted_scopes")) {
          return {
            granted_scopes: db.driveScopes || "",
            refresh_token_encrypted: db.encryptedToken
          };
        }
        if (sql.includes("SELECT refresh_token_encrypted")) {
          db.owners.push(this.values[0]);
          return { refresh_token_encrypted: db.encryptedToken };
        }
        return null;
      }
    };
  }
}

async function setup() {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const key = crypto.getRandomValues(new Uint8Array(32));
  const encryptedToken = await encryptSecret("refresh-token", key);
  const db = new GoogleDatabase(encryptedToken);
  const env = {
    ...fixture.env,
    DB: db,
    GOOGLE_CLIENT_ID: "client-id",
    GOOGLE_CLIENT_SECRET: "client-secret",
    GOOGLE_TOKEN_ENCRYPTION_KEY: Buffer.from(key).toString("base64url")
  };
  return { fixture, token, db, env };
}

test("Gmail read endpoint refreshes credentials and returns only message metadata", async () => {
  const { fixture, token, db, env } = await setup();
  const urls = [];
  const response = await handleRequest(
    new Request("https://agent.example.test/api/integrations/google/gmail/messages?maxResults=1", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    env,
    {
      fetchImpl: async (url, init) => {
        const target = String(url);
        if (target.includes("/cdn-cgi/access/certs")) return fixture.fetchImpl(url, init);
        urls.push(target);
        if (target === "https://oauth2.googleapis.com/token") {
          return Response.json({ access_token: "short-lived-token" });
        }
        if (target.includes("/messages?")) {
          return Response.json({ messages: [{ id: "message-1" }], resultSizeEstimate: 1 });
        }
        if (target.includes("/messages/message-1?")) {
          return Response.json({
            id: "message-1",
            threadId: "thread-1",
            snippet: "Hello Megan",
            payload: { headers: [
              { name: "From", value: "sender@example.com" },
              { name: "Subject", value: "Hello" }
            ] }
          });
        }
        throw new Error("Unexpected Google API URL: " + target);
      }
    }
  );
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.messages[0].subject, "Hello");
  assert.equal(data.messages[0].snippet, "Hello Megan");
  assert.ok(urls.some(url => url.includes("gmail.googleapis.com")));
  assert.deepEqual(db.owners, ["user-subject-123"]);
});

test("Calendar read endpoint validates the time window before contacting Google", async () => {
  const { fixture, token, env } = await setup();
  let requests = 0;
  const response = await handleRequest(
    new Request("https://agent.example.test/api/integrations/google/calendar/events?timeMin=bad&timeMax=also-bad", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    env,
    { fetchImpl: async (url, init) => {
      if (String(url).includes("/cdn-cgi/access/certs")) return fixture.fetchImpl(url, init);
      requests += 1; return Response.json({});
    } }
  );
  assert.equal(response.status, 422);
  assert.equal(requests, 0);
  assert.match((await response.json()).detail, /valid dates/);
});

test("Calendar read endpoint returns bounded primary-calendar event fields", async () => {
  const { fixture, token, db, env } = await setup();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/integrations/google/calendar/events", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    env,
    {
      fetchImpl: async (url, init) => {
        const target = String(url);
        if (target.includes("/cdn-cgi/access/certs")) return fixture.fetchImpl(url, init);
        if (target === "https://oauth2.googleapis.com/token") {
          return Response.json({ access_token: "short-lived-token" });
        }
        if (target.includes("calendar/v3/calendars/primary/events")) {
          return Response.json({ items: [{
            id: "event-1",
            summary: "Planning",
            start: { dateTime: "2026-12-04T09:00:00Z" },
            end: { dateTime: "2026-12-04T10:00:00Z" },
            htmlLink: "https://calendar.google.com/calendar/event?eid=abc"
          }] });
        }
        throw new Error("Unexpected Google API URL: " + target);
      }
    }
  );
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.events[0].summary, "Planning");
  assert.equal(data.events[0].start, "2026-12-04T09:00:00Z");
  assert.deepEqual(db.owners, ["user-subject-123"]);
});

test("onboards a new verified Google account into its own isolated workspace", async () => {
  const { finishLogin } = await import("../src/session-auth.js");
  let sessionValues = null;
  let batchValues = [];
  const db = {
    prepare(sql) {
      return {
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          if (sql.startsWith("DELETE FROM m3gan_login_states")) return { code_verifier: "pkce-verifier" };
          if (sql.startsWith("SELECT owner_id,email FROM m3gan_google_accounts")) return null;
          return null;
        },
        async run() {
          if (sql.startsWith("INSERT INTO m3gan_sessions")) sessionValues = this.values;
          return {};
        }
      };
    },
    async batch(statements) { batchValues = statements.map(statement => ({ sql: statement.sql, values: statement.values })); return []; }
  };
  const response = await finishLogin(
    new Request("https://megan.melyqratech.site/api/integrations/google/callback?state=state&code=authorization-code"),
    { DB: db, GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret" },
    async url => {
      if (String(url).includes("/tokeninfo")) {
        return Response.json({
          aud: "client-id", iss: "https://accounts.google.com", email_verified: true,
          sub: "new-google-subject", email: "new-user@example.com", name: "New User"
        });
      }
      return Response.json({ id_token: "verified-id-token" });
    }
  );
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), "/app");
  assert.ok(response.headers.get("Set-Cookie").includes("HttpOnly"));
  assert.equal(batchValues.length, 4);
  assert.equal(batchValues[0].values[0], "new-google-subject");
  assert.equal(batchValues[1].values[0], "workspace:new-google-subject");
  assert.equal(batchValues[2].values[0], "workspace:new-google-subject");
  assert.equal(batchValues[2].values[1], "new-google-subject");
  assert.equal(batchValues[3].values[2], "workspace:new-google-subject");
  assert.equal(sessionValues[1], "workspace:new-google-subject");
  assert.equal(sessionValues[5], "new-google-subject");
});

test("capability manifest lists requested integrations without claiming they are connected", async () => {
  const fixture = await createAccessFixture();
  const token = await fixture.signToken();
  const response = await handleRequest(
    new Request("https://agent.example.test/api/capabilities", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    { ...fixture.env, DB: { prepare() { return { bind() { return this; }, async first() { return null; } }; } } },
    { fetchImpl: fixture.fetchImpl }
  );
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.integrations.github, "not_connected");
  assert.equal(data.integrations.cloudflare, "not_connected");
  assert.equal(data.integrations.supabase, "not_connected");
  assert.equal(data.integrations.gmail, "not_connected");
  assert.equal(data.integrations.google_calendar, "not_connected");
  assert.equal(data.integrations.outlook, "not_connected");
  assert.equal(data.integrations.google_drive, "not_connected");
  assert.equal(data.integrations.whatsapp, "not_connected");
  assert.equal(data.integrations.websites_apis, "not_configured");
  assert.equal(data.local_companion, "deferred");
});


test("Google Drive endpoint lists bounded file metadata only when read-only scope is granted", async () => {
  const { fixture, token, db, env } = await setup();
  db.driveScopes = "openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/drive.metadata.readonly";
  const urls = [];
  const response = await handleRequest(
    new Request("https://agent.example.test/api/integrations/google/drive/files?pageSize=2", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    env,
    {
      fetchImpl: async (url, init) => {
        const target = String(url);
        if (target.includes("/cdn-cgi/access/certs")) return fixture.fetchImpl(url, init);
        urls.push(target);
        if (target === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "short-lived-token" });
        if (target.startsWith("https://www.googleapis.com/drive/v3/files?")) {
          return Response.json({ files: [{
            id: "file-1", name: "Project brief", mimeType: "application/pdf",
            modifiedTime: "2026-12-04T05:00:00Z", webViewLink: "https://drive.google.com/file/d/file-1/view"
          }], nextPageToken: "next-page" });
        }
        throw new Error("Unexpected Google API URL: " + target);
      }
    }
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.files[0].name, "Project brief");
  assert.equal(payload.files[0].web_view_link, "https://drive.google.com/file/d/file-1/view");
  assert.equal(payload.next_page_token, "next-page");
  const driveUrl = new URL(urls.find(url => url.startsWith("https://www.googleapis.com/drive/v3/files?")));
  assert.equal(driveUrl.searchParams.get("pageSize"), "2");
  assert.equal(driveUrl.searchParams.get("q"), "trashed = false");
  assert.deepEqual(db.owners, ["user-subject-123"]);
});

test("Google Drive endpoint rejects missing Drive scope before calling Google", async () => {
  const { fixture, token, env } = await setup();
  let providerRequests = 0;
  const response = await handleRequest(
    new Request("https://agent.example.test/api/integrations/google/drive/files", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }),
    env,
    { fetchImpl: async (url, init) => {
      if (String(url).includes("/cdn-cgi/access/certs")) return fixture.fetchImpl(url, init);
      providerRequests += 1;
      return Response.json({});
    } }
  );
  assert.equal(response.status, 403);
  assert.equal(providerRequests, 0);
  assert.match((await response.json()).detail, /Drive read-only permission/);
});
