import assert from "node:assert/strict";
import { test } from "node:test";
import { webcrypto } from "node:crypto";
import { encryptSecret } from "../src/google-oauth.js";
import { listGmailMessages, listGoogleCalendarEvents } from "../src/google-api.js";

const cryptoImpl = webcrypto;
const key = Buffer.from(cryptoImpl.getRandomValues(new Uint8Array(32))).toString("base64");
const env = {
  GOOGLE_CLIENT_ID: "client-id",
  GOOGLE_CLIENT_SECRET: "client-secret",
  GOOGLE_TOKEN_ENCRYPTION_KEY: key
};

async function fixtureDb() {
  const encrypted = await encryptSecret("valid-access-token", key, cryptoImpl);
  return {
    prepare(sql) {
      assert.match(sql, /FROM google_connections/);
      return {
        bind(owner) {
          assert.equal(owner, "owner-123");
          return {
            first: async () => ({
              encrypted_access_token: encrypted,
              encrypted_refresh_token: "unused-while-access-token-valid",
              access_token_expires_at: new Date(Date.now() + 10 * 60_000).toISOString()
            })
          };
        }
      };
    }
  };
}

test("lists Gmail message metadata without retrieving or returning message bodies", async () => {
  const db = await fixtureDb();
  const urls = [];
  const fetchImpl = async (url, options) => {
    urls.push(new URL(url));
    assert.equal(options.headers.Authorization, "Bearer valid-access-token");
    if (String(url).endsWith("/messages?maxResults=5&q=is%3Aunread")) {
      return Response.json({ messages: [{ id: "message_1" }] });
    }
    assert.equal(new URL(url).searchParams.get("format"), "metadata");
    assert.deepEqual(new URL(url).searchParams.getAll("metadataHeaders"), ["From", "Subject", "Date"]);
    return Response.json({
      id: "message_1",
      threadId: "thread_1",
      snippet: "Meeting details",
      labelIds: ["INBOX", "UNREAD"],
      payload: { headers: [
        { name: "From", value: "Person <person@example.test>" },
        { name: "Subject", value: "Meeting tomorrow" },
        { name: "Date", value: "Thu, 3 Dec 2026 10:00:00 +0000" }
      ], body: { data: "should-not-be-requested" } }
    });
  };
  const result = await listGmailMessages({
    db, identity: { id: "owner-123" }, env, fetchImpl, query: "is:unread", maxResults: 5
  });
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].subject, "Meeting tomorrow");
  assert.equal(result.messages[0].unread, true);
  assert.equal(result.messages[0].snippet, "Meeting details");
  assert.equal(JSON.stringify(result).includes("should-not-be-requested"), false);
  assert.equal(urls.length, 2);
});

test("lists bounded upcoming Google Calendar events in a safe response shape", async () => {
  const db = await fixtureDb();
  let requested;
  const fetchImpl = async (url, options) => {
    requested = new URL(url);
    assert.equal(options.headers.Authorization, "Bearer valid-access-token");
    return Response.json({ items: [{
      id: "event_1",
      summary: "Project review",
      description: "Private description should not be returned",
      start: { dateTime: "2026-12-04T09:00:00+03:00" },
      end: { dateTime: "2026-12-04T10:00:00+03:00" },
      location: "Nairobi",
      status: "confirmed",
      htmlLink: "https://calendar.google.com/calendar/event?eid=abc",
      attendees: [{ email: "other@example.test" }]
    }] });
  };
  const result = await listGoogleCalendarEvents({
    db,
    identity: { id: "owner-123" },
    env,
    fetchImpl,
    timeMin: "2026-12-03T00:00:00.000Z",
    timeMax: "2026-12-10T00:00:00.000Z",
    maxResults: 10,
    now: Date.parse("2026-12-03T00:00:00.000Z")
  });
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].summary, "Project review");
  assert.equal(result.events[0].location, "Nairobi");
  assert.equal(requested.searchParams.get("singleEvents"), "true");
  assert.equal(requested.searchParams.get("orderBy"), "startTime");
  assert.equal(JSON.stringify(result).includes("Private description"), false);
  assert.equal(JSON.stringify(result).includes("other@example.test"), false);
});

test("rejects invalid or excessively wide calendar ranges without making a provider request", async () => {
  const db = await fixtureDb();
  let fetchCalls = 0;
  const fetchImpl = async () => { fetchCalls += 1; return Response.json({ items: [] }); };
  await assert.rejects(() => listGoogleCalendarEvents({
    db, identity: { id: "owner-123" }, env, fetchImpl,
    timeMin: "2026-01-01T00:00:00Z", timeMax: "2026-06-01T00:00:00Z"
  }), /no longer than 90 days/);
  assert.equal(fetchCalls, 0);
});
