import assert from "node:assert/strict";
import { test } from "node:test";
import { detectGoogleChatIntent, fetchGoogleChatContext } from "../src/chat-tools.js";

const scopes = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/drive.metadata.readonly"
].join(" ");

test("detects only explicit Google service requests", () => {
  assert.deepEqual(detectGoogleChatIntent("Show my unread Gmail messages"), ["gmail"]);
  assert.deepEqual(detectGoogleChatIntent("What meetings are on my calendar?"), ["calendar"]);
  assert.deepEqual(detectGoogleChatIntent("Find recent files in my Google Drive"), ["drive"]);
  assert.deepEqual(detectGoogleChatIntent("Research the latest Gmail features"), []);
  assert.deepEqual(detectGoogleChatIntent("Help me plan a project"), []);
  assert.deepEqual(detectGoogleChatIntent("Draft an email to the supplier"), []);
  assert.deepEqual(detectGoogleChatIntent("Send an email from Gmail"), []);
  assert.deepEqual(detectGoogleChatIntent("Read my latest Gmail and draft a reply"), ["gmail"]);
  assert.deepEqual(detectGoogleChatIntent("I do not want to use Gmail"), []);
  assert.deepEqual(detectGoogleChatIntent("Check my Gmail and my calendar"), ["gmail", "calendar"]);
});

test("does not access Google when no explicit Google service is requested", async () => {
  let accessed = false;
  const result = await fetchGoogleChatContext({
    intents: [],
    grantedScopes: scopes,
    getAccessToken: async () => { accessed = true; return "token"; }
  });
  assert.equal(result, "");
  assert.equal(accessed, false);
});

test("loads only explicitly requested Gmail metadata and bounds the result", async () => {
  const requests = [];
  const result = await fetchGoogleChatContext({
    intents: ["gmail"],
    message: "Show my unread Gmail messages",
    grantedScopes: scopes,
    getAccessToken: async () => "short-lived-token",
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).includes("/messages?")) return Response.json({ messages: [{ id: "message-1" }] });
      return Response.json({
        id: "message-1",
        snippet: "A short preview",
        labelIds: ["INBOX", "UNREAD"],
        payload: { headers: [{ name: "From", value: "sender@example.com" }, { name: "Subject", value: "Invoice" }] }
      });
    },
    now: new Date("2026-12-05T00:00:00Z")
  });
  assert.match(result, /AUTHORIZED GOOGLE WORKSPACE READ CONTEXT/);
  assert.match(result, /sender@example.com/);
  assert.match(result, /Invoice/);
  assert.equal(requests.length, 2);
  assert.match(requests[0].url, /is%3Aunread/);
  assert.ok(requests.every(item => item.url.startsWith("https://gmail.googleapis.com/")));
  assert.ok(requests.every(item => item.init.headers.Authorization === "Bearer short-lived-token"));
  assert.ok(requests.every(item => !item.url.includes("format=full")));
});

test("loads only Calendar when requested and does not include event descriptions", async () => {
  const requests = [];
  const result = await fetchGoogleChatContext({
    intents: ["calendar"],
    grantedScopes: scopes,
    getAccessToken: async () => "token",
    fetchImpl: async url => {
      requests.push(String(url));
      return Response.json({ items: [{ summary: "Team meeting", description: "private notes", start: { dateTime: "2026-12-06T09:00:00Z" } }] });
    },
    now: new Date("2026-12-05T00:00:00Z")
  });
  assert.match(result, /Team meeting/);
  assert.doesNotMatch(result, /private notes/);
  assert.equal(requests.length, 1);
  assert.ok(requests[0].startsWith("https://www.googleapis.com/calendar/"));
});

test("does not fetch services whose read-only scope was not granted", async () => {
  let accessed = false;
  const result = await fetchGoogleChatContext({
    intents: ["drive"],
    grantedScopes: "openid email",
    getAccessToken: async () => { accessed = true; return "token"; }
  });
  assert.match(result, /read-only permissions/);
  assert.equal(accessed, false);
});

test("does not access private data for a disconnected account", async () => {
  const result = await fetchGoogleChatContext({
    intents: ["gmail"],
    grantedScopes: "",
    getAccessToken: async () => "token"
  });
  assert.match(result, /read-only permissions/);
});
