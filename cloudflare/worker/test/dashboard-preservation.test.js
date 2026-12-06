import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const read = (path) => readFile(resolve(process.cwd(), "../../apps/web", path), "utf8");
const [bootstrap, index, overview, approvals, workspace, connections, activity, schedules, memory, app, chat, voice, voiceCore, dashboard, theme] = await Promise.all([
  read("app-bootstrap.js"), read("index.html"), read("views/overview.html"),
  read("views/approvals.html"), read("views/workspace.html"), read("views/connections.html"),
  read("views/activity.html"), read("views/schedules.html"), read("views/memory.html"),
  read("app.js"), read("chat.js"), read("voice.js"), read("voice-core.js"),
  read("dashboard.js"), read("jarvis-theme.css")
]);

test("the restored command dashboard keeps the original Megan application routes mounted", () => {
  for (const view of ["overview", "approvals", "schedules", "connections", "workspace", "memory", "activity"]) {
    assert.ok(bootstrap.includes('"'+view+'"'), "bootstrap must continue loading the " + view + " view");
  }
  for (const route of ["/app", "/app/approvals", "/app/activity", "/app/schedules", "/app/connections", "/app/workspace", "/app/memory"]) {
    assert.ok(bootstrap.includes(route), "route must remain addressable: " + route);
  }
  assert.match(bootstrap, /await loadViews\(\)[\s\S]*await loadScripts\(\)/);
  assert.match(bootstrap, /window\.addEventListener\("popstate"/);
  assert.match(bootstrap, /document\.addEventListener\("click"/);
  assert.match(index, /id="app-view-container"/);
});

test("the restored command dashboard preserves the complete voice-to-chat conversation path", () => {
  assert.match(overview, /id="voice-toggle"/);
  assert.match(overview, /id="voice-status"/);
  assert.match(overview, /id="chat-form"/);
  assert.match(overview, /id="chat-input"/);
  assert.match(voice, /button\.addEventListener\("click"/);
  assert.match(voice, /form\.requestSubmit\(\)/);
  assert.match(voice, /window\.addEventListener\("megan:reply"/);
  assert.match(voice, /window\.addEventListener\("megan:chat-error"/);
  assert.match(chat, /fetch\("\/api\/chat"/);
  assert.match(chat, /window\.dispatchEvent\(new CustomEvent\("megan:reply"/);
  assert.match(voiceCore, /fetchTranscriptionWithRetry/);
  assert.match(voice, /\/api\/voice\/transcribe/);
  assert.match(voice, /\/api\/voice\/synthesize/);
  assert.doesNotMatch(overview.match(/<button[^>]*id="voice-toggle"[^>]*>/)?.[0] || "", /disabled|inert/);
});

test("existing account, task approval and audit workflows remain mounted", () => {
  for (const id of ["task-modal", "task-form", "task-kind", "task-summary", "task-details", "approval-list", "approval-count", "activity-rows", "view-all"]) {
    assert.ok(index.includes('id="'+id+'"') || approvals.includes('id="'+id+'"') || activity.includes('id="'+id+'"'), "missing retained workflow element: " + id);
  }
  assert.match(app, /function createTask/);
  assert.match(app, /function handleApproval/);
  assert.match(app, /\/api\/actions/);
  assert.match(app, /\/api\/summary/);
  assert.match(app, /\/api\/usage/);
  assert.match(index, /id="account-menu-toggle"/);
  assert.match(index, /href="\/auth\/logout"/);
});

test("all connected-service and productivity panels remain available on their original routes", () => {
  for (const id of ["ai-provider-form", "cloud-browser-form", "gmail-connection-status", "calendar-connection-status", "workspace-notion-connect-form", "workspace-slack-connect-form", "workspace-whatsapp-status", "workspace-whatsapp-connect-form", "workspace-github-status", "workspace-cloudflare-status", "workspace-microsoft-status", "supabase-connection-status"]) {
    assert.ok(connections.includes('id="'+id+'"'), "missing connection control: " + id);
  }
  for (const id of ["workspace-invite-form", "workspace-selector", "workspace-members", "schedule-form", "schedule-list", "memory-form", "memory-list"]) {
    assert.ok(workspace.includes('id="'+id+'"') || schedules.includes('id="'+id+'"') || memory.includes('id="'+id+'"'), "missing productivity control: " + id);
  }
  for (const moduleName of ["google-connections.js", "workspace-whatsapp-connections.js", "workspace-github-connections.js", "workspace-cloudflare-connections.js", "workspace-microsoft-connections.js", "supabase-connections.js", "schedules.js", "memory.js"]) {
    assert.ok(bootstrap.includes('"'+moduleName+'"'), "bootstrap must load " + moduleName);
  }
});

test("the restored command dashboard no longer applies hologram-only layout overrides", () => {
  assert.match(overview, /data-megan-dashboard/);
  assert.doesNotMatch(overview, /megan-hologram|holographic voice assistant/i);
  assert.doesNotMatch(theme, /body:has\(\.megan-reference-view/);
  assert.doesNotMatch(theme, /\.megan-avatar-settings|\.megan-hologram-image/);
  assert.match(theme, /\.sidebar/);
  assert.match(theme, /\.topbar/);
  for (const view of [approvals, workspace, connections, activity, schedules, memory]) {
    assert.match(view, /class="app-view"[^>]*hidden/);
  }
  assert.match(dashboard, /\/api\/health/);
  assert.doesNotMatch(dashboard, /megan:avatar-change|megan-hologram-avatar/);
});
