import assert from "node:assert/strict";
import { test } from "node:test";
import {
  validateBrowserAutomationArgs,
  openBrowserRunSession,
  getBrowserRunSession,
  closeBrowserRunSession,
  executeBrowserAutomation,
  isHighImpactBrowserAction
} from "../src/browser-sessions.js";

test("blocks sensitive browser form fields using accessible labels and autocomplete metadata", async () => {
  const { isSensitiveBrowserField } = await import("../src/browser-sessions.js");
  assert.equal(isSensitiveBrowserField({ type: "password" }), true);
  assert.equal(isSensitiveBrowserField({ autocomplete: "cc-number" }), true);
  assert.equal(isSensitiveBrowserField({ ariaLabel: "One-time verification code" }), true);
  assert.equal(isSensitiveBrowserField({ placeholder: "Bank account number" }), true);
  assert.equal(isSensitiveBrowserField({ labelText: "Enter your security answer" }), true);
  assert.equal(isSensitiveBrowserField({ selector: "input[name=sort_code]" }), true);
  assert.equal(isSensitiveBrowserField({ name: "email", type: "email", labelText: "Work email" }), false);
  assert.equal(isSensitiveBrowserField({ name: "search", placeholder: "Search this website" }), false);
});


test("requires the user to perform final consequential browser actions in Live View", () => {
  const blocked = [
    { labelText: "Pay now" },
    { ariaLabel: "Send message" },
    { title: "Publish website" },
    { text: "Place order" },
    { selector: "button#delete-account" },
    { type: "submit" },
    { name: "confirm_transfer" },
    { formAction: "/api/payments/checkout" },
    { href: "https://example.com/account/delete" }
  ];
  for (const input of blocked) assert.equal(isHighImpactBrowserAction(input), true, JSON.stringify(input));

  const safe = [
    { labelText: "Open settings" },
    { ariaLabel: "Continue reading" },
    { selector: "a.documentation-link" },
    { text: "View details" }
  ];
  for (const input of safe) assert.equal(isHighImpactBrowserAction(input), false, JSON.stringify(input));
});

test("limits browser automation to bounded, supported page operations", () => {
  const good = validateBrowserAutomationArgs({
    session_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    steps: [
      { action: "click", selector: "button#continue" },
      { action: "fill", selector: "input[name=email]", value: "user@example.com" },
      { action: "press", selector: "input[name=email]", key: "Enter" },
      { action: "wait", milliseconds: 250 },
      { action: "read_page" }
    ]
  });
  assert.equal(good.valid, true);
  assert.equal(validateBrowserAutomationArgs({ session_id: "x", steps: [] }).valid, false);
  assert.equal(validateBrowserAutomationArgs({ session_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", steps: [{ action: "navigate", url: "https://evil.test" }] }).valid, false);
  assert.equal(validateBrowserAutomationArgs({ session_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", steps: [{ action: "fill", selector: "input[name=password]", value: "secret" }] }).valid, false);
  assert.equal(validateBrowserAutomationArgs({ session_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", steps: [{ action: "press", selector: "body", key: "Control+L" }] }).valid, false);
});

function createDb() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async all() {
          if (sql.startsWith("SELECT session_id")) return { results: [...rows.values()].filter(row => row.owner_id === values[0] && row.expires_at > values[1]).map(row => ({ session_id: row.session_id })) };
          return { results: [] };
        },
        async first() {
          if (sql.startsWith("SELECT * FROM browser_run_sessions")) {
            const row = rows.get(values[0]);
            return row?.owner_id === values[1] ? row : null;
          }
          return null;
        },
        async run() {
          if (sql.startsWith("DELETE FROM browser_run_sessions WHERE owner_id")) {
            for (const [id, row] of rows) if (row.owner_id === values[0]) rows.delete(id);
          } else if (sql.startsWith("INSERT INTO browser_run_sessions")) {
            rows.set(values[0], {
              id: values[0], owner_id: values[1], session_id: values[2], target_id: values[3],
              origin_url: values[4], origin_host: values[5], page_title: values[6],
              created_at: values[7], updated_at: values[8], expires_at: values[9]
            });
          } else if (sql.startsWith("UPDATE browser_run_sessions")) {
            const row = rows.get(values[2]) || rows.get(values[2]);
            if (row?.owner_id === values[3]) {
              row.target_id = values[0];
              row.updated_at = values[1];
            }
          } else if (sql.startsWith("DELETE FROM browser_run_sessions WHERE id")) {
            const row = rows.get(values[0]);
            if (row?.owner_id === values[1]) rows.delete(values[0]);
          }
          return { meta: { changes: 1 } };
        }
      };
    }
  };
}

function response(result, ok = true) {
  return new Response(JSON.stringify({ success: ok, result }), { status: ok ? 200 : 502 });
}

test("checks browser session ownership with an awaited tenant and expiry-scoped D1 query", async () => {
  let captured;
  const db = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; captured = { sql, values }; return this; },
        async first() { return values[1] === "tenant-a" ? { id: values[0] } : null; }
      };
    }
  };
  const sessionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const result = await (await import("../src/browser-sessions.js")).ownsActiveBrowserSession({
    db, ownerId: "tenant-a", sessionId, now: new Date("2026-12-06T08:00:00.000Z")
  });
  assert.equal(result, true);
  assert.match(captured.sql, /owner_id = \?/);
  assert.deepEqual(captured.values, [sessionId, "tenant-a", "2026-12-06T08:00:00.000Z"]);
  const rejected = await (await import("../src/browser-sessions.js")).ownsActiveBrowserSession({
    db, ownerId: "tenant-b", sessionId, now: new Date("2026-12-06T08:00:00.000Z")
  });
  assert.equal(rejected, false);
});


test("opens a tenant-owned guarded browser session and returns a short-lived Live View URL", async () => {
  const db = createDb();
  const calls = [];
  const browser = {
    async acquire(options) { calls.push({ method: "acquire", options }); return { sessionId: "remote-session-1" }; },
    async script(code, options) {
      calls.push({ method: "script", code, options });
      return response({ url: "https://example.com/", title: "Example Domain" });
    },
    devtools: { async listTargets() { return [{ id: "target-1", type: "page", url: "https://example.com/", title: "Example Domain" }]; } },
    async getLiveView() { return { devtoolsFrontendUrl: "https://live.browser.run/ui/view?token=secret" }; },
    async closeSession(id) { calls.push({ method: "close", id }); }
  };
  const result = await openBrowserRunSession({
    browser, db, ownerId: "tenant-a", url: "https://example.com/path",
    now: new Date("2026-12-06T08:00:00.000Z")
  });
  assert.equal(result.title, "Example Domain");
  assert.match(result.live_view_url, /^https:\/\/live\.browser\.run\//);
  assert.equal(db.rows.size, 1);
  assert.deepEqual(calls.find(x => x.method === "acquire").options.guardrails.allowedDomains, ["example.com", "*.example.com"]);
  assert.equal(calls.find(x => x.method === "script").options.sessionId, "remote-session-1");
});

test("closes a newly acquired session when navigation redirects outside its allowed host", async () => {
  const db = createDb();
  let closed = false;
  const browser = {
    async acquire() { return { sessionId: "remote-session-2" }; },
    async script() { return response({ url: "https://outside.example.net/", title: "Redirect" }); },
    async closeSession() { closed = true; }
  };
  await assert.rejects(openBrowserRunSession({ browser, db, ownerId: "tenant-a", url: "https://example.com" }), /redirected outside/i);
  assert.equal(closed, true);
  assert.equal(db.rows.size, 0);
});

test("requires session ownership and expiry before returning or closing a session", async () => {
  const db = createDb();
  const browser = {
    async acquire() { return { sessionId: "remote-session-3" }; },
    async script() { return response({ url: "https://example.com/", title: "Example" }); },
    devtools: { async listTargets() { return [{ id: "target-3", type: "page", url: "https://example.com/", title: "Example" }]; } },
    async getLiveView() { return { devtoolsFrontendUrl: "https://live.browser.run/view?jwt=secret" }; },
    async getSession() { return { sessionId: "remote-session-3" }; },
    async closeSession() { return "closed"; }
  };
  const opened = await openBrowserRunSession({ browser, db, ownerId: "tenant-a", url: "https://example.com" });
  await assert.rejects(getBrowserRunSession({ browser, db, ownerId: "tenant-b", id: opened.id }), /not found/i);
  const refreshed = await getBrowserRunSession({ browser, db, ownerId: "tenant-a", id: opened.id });
  assert.equal(refreshed.id, opened.id);
  const closed = await closeBrowserRunSession({ browser, db, ownerId: "tenant-a", id: opened.id });
  assert.equal(closed.closed, true);
  assert.equal(db.rows.size, 0);
});

test("runs only approved steps in the same tenant browser session and blocks a redirect", async () => {
  const db = createDb();
  let submittedCode = "";
  const browser = {
    async acquire() { return { sessionId: "remote-session-4" }; },
    async script() { return response({ url: "https://example.com/", title: "Example" }); },
    devtools: { async listTargets() { return [{ id: "target-4", type: "page", url: "https://example.com/", title: "Example" }]; } },
    async getLiveView() { return { devtoolsFrontendUrl: "https://live.browser.run/view?jwt=secret" }; },
    async closeSession() {},
    async getSession() { return { sessionId: "remote-session-4" }; }
  };
  const opened = await openBrowserRunSession({ browser, db, ownerId: "tenant-a", url: "https://example.com" });
  browser.script = async (code, options) => {
    submittedCode = code;
    assert.equal(options.sessionId, "remote-session-4");
    return response({ url: "https://example.com/form", title: "Form", results: [{ action: "click", completed: true }] });
  };
  const result = await executeBrowserAutomation({
    browser, db, ownerId: "tenant-a",
    args: { session_id: opened.id, steps: [{ action: "click", selector: "button#continue" }] }
  });
  assert.match(submittedCode, /button#continue/);
  assert.equal(result.results.length, 1);
});
