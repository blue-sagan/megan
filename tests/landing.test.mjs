import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const worker = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
const routeLoader = readFileSync(new URL("../public/route.js", import.meta.url), "utf8");
const serviceWorkerRetirement = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const wrangler = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
const serviceWorkerUpdater = readFileSync(new URL("../public/retire-sw.js", import.meta.url), "utf8");
const dashboardApp = readFileSync(new URL("../megan-command-center/src/App.tsx", import.meta.url), "utf8");

test("the root document contains a public landing page and keeps auth outside it", () => {
  const landingStart = html.indexOf('<div id="landingPage"');
  const authStart = html.indexOf('<section id="authScreen"');
  assert.ok(landingStart >= 0 && authStart > landingStart, "a public landing page should be present before authentication");
  const landing = html.slice(landingStart, authStart);
  assert.match(landing, /<main id="landingContent"/, "the landing page should expose one semantic main landmark");
  assert.match(landing, /href="\/login"/, "landing CTAs should navigate to the login route");
  assert.doesNotMatch(landing, /googleSignIn|emailForm|emailInput/, "login controls must not appear on the landing page");
  assert.match(html, /<section id="authScreen"[^>]*hidden/, "the authentication screen should be hidden by default");
  assert.match(html, /<div id="appShell"[^>]*hidden/, "the private workspace should be hidden by default");
  assert.match(html, /<script src="\/retire-sw\.js\?v=20261209-sw-retirement" defer>/, "the landing page should check for legacy service workers");
  assert.match(html, /<script src="\/route\.js\?v=20261210-command-center-dashboard" defer>/, "the landing page should bypass stale route-loader caches");
  assert.doesNotMatch(html, /<script src="\/app\.js"/, "the public page should not download the workspace bundle");
  assert.doesNotMatch(html, /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase/, "the public landing page should not load the auth client");
  assert.match(routeLoader, /path !== "\/login" && path !== "\/app"/, "the workspace bundle should only load on authentication and app routes");
  assert.match(routeLoader, /script\.src = "\/app\.js\?v=20261210-command-center-dashboard"/, "the route loader should bypass the cached workspace bundle");
});

test("Google authentication explicitly offers account selection and returns to Megan", () => {
  assert.match(app, /prompt:\s*["']select_account["']/, "Google should show the account chooser");
  assert.match(app, /redirectTo:\s*window\.location\.origin\s*\+\s*["']\/app["']/, "Google should return to Megan's own workspace origin");
});

test("the legacy service worker unregisters and clears only Megan's previous shell caches", () => {
  assert.match(serviceWorkerRetirement, /self\.skipWaiting\(\)/, "the retirement worker should activate immediately");
  assert.match(serviceWorkerRetirement, /self\.registration\.unregister\(\)/, "the old root-scope worker should unregister itself");
  assert.match(serviceWorkerRetirement, /melyqra-jarvis-/);
  assert.match(serviceWorkerRetirement, /megan-shell-/);
  assert.match(serviceWorkerRetirement, /client\.navigate\(/, "open tabs should reload onto the new application");
  assert.doesNotMatch(serviceWorkerRetirement, /addEventListener\(["']fetch/, "the retirement worker must not keep intercepting site requests");
  assert.match(wrangler, /"\/sw\.js"/, "the worker must handle the retirement URL to force no-store headers");
});

test("new pages immediately request an update for an existing root-scope service worker", () => {
  assert.match(serviceWorkerUpdater, /getRegistration\(["']\/["']\)/);
  assert.match(serviceWorkerUpdater, /registration\.update\(\)/);
});



test("authentication state changes never bounce between /app and /login", () => {
  assert.doesNotMatch(app, /window\.location\.replace\(/,
    "session detection must not trigger full-page route redirects");
  assert.match(app, /history\.replaceState\(\{\}, "", "\/app"\)/,
    "an authenticated login route should transition to /app without reloading the page");
  assert.match(app, /if \(route === "app" \|\| route === "login"\)/,
    "unauthenticated app visits should render the sign-in screen in place");
});

test("workspace script load failures show a recoverable message without redirecting", () => {
  assert.doesNotMatch(routeLoader, /window\.location\.replace/,
    "the route loader must not redirect to another route when the app bundle fails to load");
});


test("Megan exposes a browser recovery page for stale service workers and shell caches", () => {
  const recoveryPath = new URL("../public/recover.html", import.meta.url);
  assert.ok(existsSync(recoveryPath), "the dedicated recovery page should be available outside the legacy app shell");
  const recovery = readFileSync(recoveryPath, "utf8");
  assert.match(recovery, /navigator\.serviceWorker\.getRegistrations\(\)/);
  assert.match(recovery, /registration\.unregister\(\)/);
  assert.match(recovery, /melyqra-jarvis-/);
  assert.match(recovery, /megan-shell-/);
  assert.match(recovery, /__megan_clean=37/, "the recovery link should bypass the old cache key");
  assert.doesNotMatch(recovery, /document\.cookie|localStorage\.clear|sessionStorage\.clear/,
    "browser repair must preserve authentication cookies and user data");
});


test("app connections use Composio only and do not expose custom MCP server setup", () => {
  const integrations = html.slice(html.indexOf('<section id="integrationsView"'));
  assert.match(integrations, /COMPOSIO CONNECT/);
  assert.match(integrations, /id="toolkitSlug"/);
  assert.doesNotMatch(integrations, /CUSTOM MCP|mcpServerForm|mcpServerUrl|mcpServerToken|Model Context Protocol/);
  assert.doesNotMatch(app, /loadMcpServers|mcpServerForm|\/api\/mcp\/servers/);
  assert.match(app, /\/api\/composio\/toolkits/);
});


test("AI provider setup is a single provider-and-key form with no manual model configuration", () => {
  const start = html.indexOf('<form id="providerForm"');
  const end = html.indexOf('</form>', start);
  const form = html.slice(start, end);
  assert.match(form, /id="providerChoice"/, "users should choose a known provider from one dropdown");
  assert.match(form, /id="providerKey"/, "users should only need to paste their API key");
  assert.match(form, /id="customProviderUrl"/, "custom OpenAI-compatible endpoints should remain supported");
  assert.doesNotMatch(form, /profileFast|profileReasoning|profileCoding|profileVision|discoverModels|providerId|providerProtocol|providerUrl/,
    "users must not manually enter provider metadata or model profiles");
  assert.match(form, /Connect provider/, "the form should have one clear connect action");
  assert.match(app, /\/api\/providers/, "the form should connect through the provider API");
  assert.match(worker, /discoverModels\(\{ base_url: baseUrl, api_key: apiKey, protocol \}\)/, "Megan should discover models automatically during connection");
  assert.match(worker, /inferModelProfiles\(discoveredModels\)/, "Megan should assign task profiles automatically");
});

test("authenticated workspace mounts the React command center and forwards only the active Supabase session", () => {
  assert.match(html, /id="commandCenterFrame"/, "the authenticated app should mount the selected command-center dashboard");
  assert.match(html, /data-src="\/command-center\//, "the dashboard should lazy-load only after authentication");
  assert.match(app, /dashboard-mode/, "the legacy workspace shell should not remain visible beside the new dashboard");
  assert.match(app, /MEGAN_SESSION/, "the parent auth session should be bridged into the dashboard iframe");
  assert.match(app, /accessToken: currentSession\?\.access_token \|\| null/, "sign-out must revoke the dashboard session token");
  assert.match(dashboardApp, /sessionRevisionRef/, "the dashboard must discard stale responses when the signed-in account changes");
  assert.match(app, /MEGAN_DASHBOARD_READY/, "the dashboard should request its current session when it loads");
  assert.match(app, /MEGAN_SIGNOUT/, "dashboard sign-out should use the existing Supabase auth session");
  assert.doesNotMatch(app, /Promise\.allSettled\(\[loadProviders\(\), loadThreads\(\), loadMemory\(\), loadSkills\(\), loadComposio\(\), loadVoiceSettings\(\)\]\)/, "the hidden legacy workspace must not duplicate dashboard API calls");
  assert.match(wrangler, /directory="\.\/public"/, "the command center must be deployed as part of the existing Cloudflare assets");
  assert.match(wrangler, /run_worker_first=.*\/command-center/, "the command-center route should be served through the existing Worker asset pipeline");
});

test("the React command center reads and writes real account data instead of demo operations", () => {
  for (const endpoint of ["/api/chat", "/api/models", "/api/providers", "/api/threads", "/api/memory", "/api/skills", "/api/composio/accounts", "/api/health"]) {
    assert.ok(dashboardApp.includes(endpoint), "the dashboard should use " + endpoint);
  }
  assert.match(dashboardApp, /MEGAN_SESSION/, "the dashboard must wait for the authenticated parent session");
  assert.match(dashboardApp, /MEGAN_SIGNOUT/, "sign-out should be delegated to the existing Supabase client");
  assert.doesNotMatch(dashboardApp, /INITIAL_SUBAGENTS|INITIAL_GATES|INITIAL_TASKS|INITIAL_BROWSER_SESSION/,
    "demo agent fleets, approval gates, tasks and browser sessions must not be shown as live account data");
});
