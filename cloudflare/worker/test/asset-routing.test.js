import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { smokeSite } from "../scripts/smoke-production.mjs";

// Use the actual Worker and Cloudflare's local asset runtime, not a mock fetch:
// HTML canonicalization in the asset binding was the source of the redirect loop.
test("landing, Google sign-in and authenticated dashboard use real asset routing without redirect loops", async (t) => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  // Inject only Google's responses; all routing, sessions and assets are real.
  const bundle = await build({
    stdin: {
      contents: `import { handleRequest } from ${JSON.stringify(fileURLToPath(new URL("../src/index.js", import.meta.url)))};
        export default { fetch(request, env) {
          return handleRequest(request, env, { fetchImpl: async (url) => {
            if (String(url) === "https://oauth2.googleapis.com/token") return Response.json({ id_token: "test-id-token" });
            if (String(url).startsWith("https://oauth2.googleapis.com/tokeninfo?")) return Response.json({ aud: "test-client", iss: "https://accounts.google.com", email_verified: true, sub: "test-owner", email: "owner@example.com" });
            throw new Error("Unexpected provider request");
          }});
        }};`,
      resolveDir: fileURLToPath(new URL("..", import.meta.url)),
      sourcefile: "test-entry.js"
    },
    bundle: true, format: "esm", platform: "browser", write: false
  });
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: config.compatibility_date,
    assets: {
      directory: fileURLToPath(new URL("../../../apps/web/", import.meta.url)),
      binding: config.assets.binding,
      run_worker_first: config.assets.run_worker_first,
      routerConfig: { has_user_worker: true },
      assetConfig: {
        html_handling: config.assets.html_handling,
        not_found_handling: config.assets.not_found_handling
      }
    },
    d1Databases: { DB: "test-database" },
    bindings: { GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test-secret", MEGAN_PLATFORM_OWNER_EMAIL: "owner@example.com" }
  }));
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  await db.exec(await readFile(new URL("../migrations/0007_google_sessions.sql", import.meta.url), "utf8"));
  await db.exec("CREATE TABLE actions (owner_id TEXT, created_at TEXT);");
  await db.exec("CREATE TABLE memories (owner_id TEXT, created_at TEXT);");
  await db.exec("CREATE TABLE conversations (owner_id TEXT, created_at TEXT);");
  await db.exec("CREATE TABLE google_connections (owner_id TEXT, connected_at TEXT);");
  await db.exec("CREATE TABLE scheduled_tasks (owner_id TEXT, created_at TEXT);");
  for (const table of ["audit_events", "conversation_messages", "scheduled_task_runs", "ai_usage_daily", "ai_usage_minute"]) {
    await db.exec(`CREATE TABLE ${table} (owner_id TEXT);`);
  }
  const tenantMigration = (await readFile(new URL("../migrations/0008_multi_tenant.sql", import.meta.url), "utf8"))
    .replace(/^\s*--.*$/gm, "");
  for (const statement of tenantMigration.split(";").map(value => value.trim()).filter(Boolean)) {
    await db.prepare(statement).run();
  }
  const workspaceMigration = (await readFile(new URL("../migrations/0009_workspace_invitations.sql", import.meta.url), "utf8"))
    .replace(/^\\s*--.*$/gm, "");
  for (const statement of workspaceMigration.split(";").map(value => value.trim()).filter(Boolean)) {
    await db.prepare(statement).run();
  }
  const desktopAuthMigration = (await readFile(new URL("../migrations/0010_desktop_auth_handoff.sql", import.meta.url), "utf8"))
    .replace(/^\\s*--.*$/gm, "");
  for (const statement of desktopAuthMigration.split(";").map(value => value.trim()).filter(Boolean)) {
    await db.prepare(statement).run();
  }
  const origin = "https://megan.melyqratech.site";
  const request = (path, options = {}) => mf.dispatchFetch(`${origin}${path}`, { redirect: "manual", ...options });

  for (const path of ["/", "/landing", "/landing/"]) {
    const response = await request(path);
    assert.equal(response.status, 200, `${path}: ${response.status} ${response.headers.get("location")} ${await response.clone().text()}`);
    const landingHtml = await response.text();
    assert.match(landingHtml, /Megan-Setup-1\.0\.0-win-x64\.exe/, "landing page should expose the Windows installer download");
    assert.match(landingHtml, /Download Windows app/i);
    assert.match(landingHtml, /href="\/auth\/google"/);
    assert.match(landingHtml, /src="\/m3gan-logo\.svg"/);
  }
  for (const [path, title] of [["/privacy.html", "Privacy Policy"], ["/terms.html", "Terms of Service"], ["/legal-notice.html", "Legal Notice"], ["/refund-policy.html", "Refund Policy"], ["/legal.css", null]]) {
    const response = await request(path);
    assert.equal(response.status, 200, `${path}: public legal asset should not require sign-in`);
    if (title) assert.match(await response.text(), new RegExp(`<title>[^<]*${title}[^<]*</title>`, "i"));
    else assert.match(response.headers.get("content-type"), new RegExp("text/css"));
  }
  const appLogo = await request("/m3gan-app-logo.webp");
  assert.equal(appLogo.status, 200, "the app logo should be publicly accessible without a session");
  assert.match(appLogo.headers.get("content-type"), /image\/webp/);
  const appLogoBytes = new Uint8Array(await appLogo.arrayBuffer());
  assert.equal(new TextDecoder().decode(appLogoBytes.slice(0, 4)), "RIFF");
  assert.equal(new TextDecoder().decode(appLogoBytes.slice(8, 12)), "WEBP");
  const declaredRiffSize = new DataView(appLogoBytes.buffer, appLogoBytes.byteOffset, appLogoBytes.byteLength).getUint32(4, true);
  assert.equal(appLogoBytes.byteLength, declaredRiffSize + 8, "the app logo must be a complete WebP image");
  for (const path of ["/", "/landing", "/landing/"]) {
    const response = await request(path, { method: "HEAD" });
    assert.equal(response.status, 200, path);
  }
  const legacy = await request("/login");
  assert.equal(legacy.status, 302);
  assert.equal(new URL(legacy.headers.get("location"), origin).pathname, "/");

  let state;
  for (const path of ["/auth/google", "/app", "/app/"]) {
    const response = await request(path);
    assert.equal(response.status, 302, path + ": " + await response.clone().text());
    const destination = new URL(response.headers.get("location"));
    assert.equal(destination.origin, "https://accounts.google.com");
    assert.equal(destination.pathname, "/o/oauth2/v2/auth");
    assert.ok(destination.searchParams.get("state"));
    if (path === "/auth/google") state = destination.searchParams.get("state");
  }

  const callback = await request(`/api/integrations/google/callback?state=${encodeURIComponent(state)}&code=test-code`);
  assert.equal(callback.status, 302, await callback.clone().text());
  assert.equal(callback.headers.get("location"), "/app");
  const cookie = callback.headers.get("set-cookie").split(";")[0];
  assert.match(cookie, /^__Host-m3gan_session=/);
  for (const path of ["/app", "/app/"]) {
    const response = await request(path, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200, `${path}: ${response.status} ${response.headers.get("location")}`);
    const appHtml = await response.text();
    assert.match(appHtml, /<title>.*M[3E]GAN/i);
    assert.match(appHtml, /href="\/m3gan-app-logo\.webp"/);
    assert.match(appHtml, /src="\/m3gan-app-logo\.webp"/);
  }
  for (const path of ["/app/activity", "/app/approvals"]) {
    const deepAppRoute = await request(path, { headers: { Cookie: cookie } });
    assert.equal(deepAppRoute.status, 200, path + " must resolve to the authenticated app shell");
    assert.match(await deepAppRoute.text(), /data-app-root/);
  }

  const appShell = await request("/app", { headers: { Cookie: cookie } });
  const shellHtml = await appShell.text();
  assert.match(shellHtml, /id="account-menu"/, "account menu should own secondary workspace destinations");
  assert.match(shellHtml, /id="sidebar-collapse-toggle"/, "sidebar should have a desktop collapse control");
  assert.match(shellHtml, /assets\/app-bootstrap\.js/, "app views should load as separate modules");
  assert.doesNotMatch(shellHtml, /id="activity"|id="schedules"|id="connections"|id="memory"/, "view content must not be embedded in the app shell");
  const primaryStart = shellHtml.indexOf('<nav class="main-nav"');
  const primaryEnd = shellHtml.indexOf("</nav>", primaryStart);
  const primaryNavigation = shellHtml.slice(primaryStart, primaryEnd);
  assert.doesNotMatch(primaryNavigation, /Activity log|Scheduled research|Connections|Memory/);
  for (const path of ["/app/approvals", "/app/activity", "/app/schedules", "/app/connections", "/app/memory"]) {
    assert.ok(shellHtml.includes('href="' + path + '"'), "account menu should link to " + path);
  }

  for (const view of ["overview", "approvals", "activity", "schedules", "connections", "memory", "workspace"]) {
    const response = await request("/assets/views/" + view + ".html");
    assert.equal(response.status, 200, view + " view fragment should be independently served");
    assert.match(response.headers.get("content-type"), /text\/html/);
    const fragment = await response.text();
    assert.match(fragment, new RegExp('data-app-view="' + view + '"'));
    const expectedSection = { overview:"voice-console", approvals:"approvals", activity:"activity", schedules:"schedules", connections:"connections", memory:"memory", workspace:"workspace-panel" }[view];
    assert.ok(fragment.includes('id="' + expectedSection + '"'), view + " fragment should contain its own view section");
  }

  const head = await request("/app", { method: "HEAD", headers: { Cookie: cookie } });
  assert.equal(head.status, 200);
  const js = await request("/assets/app.js");
  assert.equal(js.status, 200);
  assert.match(js.headers.get("content-type"), /javascript/);
  const jarvisTheme = await request("/assets/jarvis-theme.css");
  assert.equal(jarvisTheme.status, 200);
  assert.match(jarvisTheme.headers.get("content-type"), /text\/css/);
  assert.match(await jarvisTheme.text(), /\.command-core/);
  const missing = await request("/does-not-exist", { headers: { Cookie: cookie } });
  assert.equal(missing.status, 404);
  await smokeSite(origin, (url, options) => mf.dispatchFetch(url.toString(), options));
  const logout = await request("/auth/logout", { headers: { Cookie: cookie } });
  assert.equal(logout.status, 302);
  assert.equal(logout.headers.get("location"), "/");
  const afterLogout = await request("/app", { headers: { Cookie: cookie } });
  assert.equal(new URL(afterLogout.headers.get("location")).origin, "https://accounts.google.com");
});
