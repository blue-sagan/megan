import { getGoogleAccessToken } from "./google-connections.js";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

function safeLimit(value, fallback, max) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
}

function safeHeader(headers, name) {
  if (!Array.isArray(headers)) return "";
  const match = headers.find(item => String(item.name || "").toLowerCase() === name.toLowerCase());
  return typeof match?.value === "string" ? match.value.slice(0, 500) : "";
}

async function googleJson(url, accessToken, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = response.status === 401 || response.status === 403
      ? "Google denied read access. Reconnect the account and confirm the requested read-only permissions."
      : "Google could not return the requested information.";
    throw Object.assign(new Error(message), { status: response.status === 429 ? 429 : 502 });
  }
  return payload;
}

export async function listGmailMessages({ db, identity, env, fetchImpl = fetch, query = "", maxResults = 10 }) {
  const q = typeof query === "string" ? query.trim().slice(0, 300) : "";
  const limit = safeLimit(maxResults, 10, 20);
  const accessToken = await getGoogleAccessToken({ db, identity, env, fetchImpl });
  const listUrl = new URL(`${GMAIL_API}/messages`);
  listUrl.search = new URLSearchParams({ maxResults: String(limit), ...(q ? { q } : {}) }).toString();
  const listing = await googleJson(listUrl, accessToken, fetchImpl);
  const messages = Array.isArray(listing.messages) ? listing.messages.slice(0, limit) : [];
  const details = await Promise.all(messages.map(async message => {
    if (typeof message.id !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(message.id)) return null;
    const detailUrl = new URL(`${GMAIL_API}/messages/${encodeURIComponent(message.id)}`);
    detailUrl.search = new URLSearchParams({
      format: "metadata",
      metadataHeaders: ["From", "Subject", "Date"].join("&")
    }).toString().replace("metadataHeaders=From%26Subject%26Date", "metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date");
    const detail = await googleJson(detailUrl, accessToken, fetchImpl);
    return {
      id: message.id,
      thread_id: typeof detail.threadId === "string" ? detail.threadId : null,
      from: safeHeader(detail.payload?.headers, "From"),
      subject: safeHeader(detail.payload?.headers, "Subject") || "(no subject)",
      date: safeHeader(detail.payload?.headers, "Date"),
      snippet: typeof detail.snippet === "string" ? detail.snippet.slice(0, 500) : "",
      unread: Array.isArray(detail.labelIds) && detail.labelIds.includes("UNREAD")
    };
  }));
  return { messages: details.filter(Boolean), next_page_token: listing.nextPageToken || null };
}

export async function listGoogleCalendarEvents({ db, identity, env, fetchImpl = fetch, timeMin, timeMax, maxResults = 15, now = Date.now() }) {
  const start = timeMin ? Date.parse(timeMin) : now;
  const end = timeMax ? Date.parse(timeMax) : now + 7 * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 90 * 24 * 60 * 60 * 1000) {
    throw Object.assign(new Error("Calendar range must be valid and no longer than 90 days."), { status: 422 });
  }
  const limit = safeLimit(maxResults, 15, 50);
  const accessToken = await getGoogleAccessToken({ db, identity, env, fetchImpl });
  const url = new URL(CALENDAR_API);
  url.search = new URLSearchParams({
    timeMin: new Date(start).toISOString(),
    timeMax: new Date(end).toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: String(limit)
  }).toString();
  const payload = await googleJson(url, accessToken, fetchImpl);
  const events = Array.isArray(payload.items) ? payload.items.slice(0, limit) : [];
  return {
    events: events.map(event => ({
      id: typeof event.id === "string" ? event.id : null,
      summary: typeof event.summary === "string" ? event.summary.slice(0, 300) : "(untitled event)",
      start: event.start?.dateTime || event.start?.date || null,
      end: event.end?.dateTime || event.end?.date || null,
      location: typeof event.location === "string" ? event.location.slice(0, 300) : null,
      status: typeof event.status === "string" ? event.status : null,
      html_link: typeof event.htmlLink === "string" ? event.htmlLink : null
    }))
  };
}
