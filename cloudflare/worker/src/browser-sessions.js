import { normalizePublicPageUrl } from "./browser-mode.js";

const SESSION_TTL_MS = 10 * 60 * 1000;
const LIVE_VIEW_TTL_MS = 5 * 60 * 1000;
const SAFE_PRESS_KEYS = new Set(["Enter", "Tab", "Escape", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Space"]);
const SENSITIVE_SELECTOR = /(?:password|passwd|secret|token|api.?key|otp|totp|one.?time|verification|credit.?card|debit.?card|card.?number|cc.?number|cc.?csc|cc.?exp|cc.?name|cvv|cvc|security.?code|pin|sort.?code|routing.?number|account.?number|iban|bank.?account|security.?question|security.?answer|passkey|social.?security|ssn|tax.?id)/i;

export function isSensitiveBrowserField({
  selector = "",
  type = "",
  name = "",
  id = "",
  autocomplete = "",
  ariaLabel = "",
  placeholder = "",
  title = "",
  labelText = ""
} = {}) {
  const combined = [selector, type, name, id, autocomplete, ariaLabel, placeholder, title, labelText].join(" ");
  return String(type).toLowerCase() === "password" || SENSITIVE_SELECTOR.test(combined);
}

const HIGH_IMPACT_ACTION = /(?:\bpay(?:ment)?\b|\bpurchase\b|\bbuy(?:\s+now)?\b|\bcheckout\b|\bplace[\s_-]*order\b|\border[\s_-]*now\b|\btransfer\b|\bsend\b|\bpublish\b|\bdelete\b|\bremove\b|\bcancel\b|\bbook\b|\breserve\b|\bsubmit\b|\bconfirm\b|\bfinali[sz]e\b|\bunsubscribe\b|\binvite\b|\bshare\b|\bpost\b|\brefund\b|\bwithdraw\b|\bapprove\b)/i;

export function isHighImpactBrowserAction({
  selector = "",
  type = "",
  name = "",
  id = "",
  ariaLabel = "",
  title = "",
  labelText = "",
  text = "",
  value = "",
  formAction = ""
} = {}) {
  const combined = [selector, type, name, id, ariaLabel, title, labelText, text, value, formAction].join(" ");
  return String(type).toLowerCase() === "submit" || HIGH_IMPACT_ACTION.test(combined);
}

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function tenant(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(value)) throw fail("An authenticated workspace is required.", 401);
  return value;
}

function parseJsonResponse(response, message) {
  return response.json().catch(() => { throw fail(message, 502); });
}

function sameAllowedHost(url, hostname) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const actual = parsed.hostname.toLowerCase();
    return actual === hostname || actual.endsWith("." + hostname);
  } catch {
    return false;
  }
}

function buildAutomationScript(steps) {
  return `async ({ page }) => {
    const steps = ${JSON.stringify(steps)};
    const results = [];
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index];
      if (step.action === "wait") {
        await page.waitForTimeout(step.milliseconds);
        results.push({ index, action: step.action, completed: true });
        continue;
      }
      if (step.action === "read_page") {
        results.push({ index, action: step.action, url: page.url(), title: await page.title(), text: (await page.locator("body").innerText({ timeout: 5000 })).slice(0, 6000) });
        continue;
      }
      const locator = page.locator(step.selector).first();
      const count = await page.locator(step.selector).count();
      if (!count) throw new Error("Step " + (index + 1) + ": the requested element was not found.");
      if (step.action === "click") {
        const actionDetails = await locator.evaluate(node => {
          const form = node.form || node.closest("form");
          return {
            type: node.getAttribute("type") || "",
            name: node.getAttribute("name") || "",
            id: node.id || "",
            ariaLabel: node.getAttribute("aria-label") || "",
            title: node.getAttribute("title") || "",
            labelText: node.innerText || node.textContent || "",
            value: node.getAttribute("value") || "",
            formAction: form?.getAttribute("action") || ""
          };
        });
        const actionText = [step.selector, ...Object.values(actionDetails)].join(" ");
        if (actionDetails.type.toLowerCase() === "submit" || new RegExp("(?:\\bpay(?:ment)?\\b|\\bpurchase\\b|\\bbuy(?:\\s+now)?\\b|\\bcheckout\\b|\\bplace[\\s_-]*order\\b|\\border[\\s_-]*now\\b|\\btransfer\\b|\\bsend\\b|\\bpublish\\b|\\bdelete\\b|\\bremove\\b|\\bcancel\\b|\\bbook\\b|\\breserve\\b|\\bsubmit\\b|\\bconfirm\\b|\\bfinali[sz]e\\b|\\bunsubscribe\\b|\\binvite\\b|\\bshare\\b|\\bpost\\b|\\brefund\\b|\\bwithdraw\\b|\\bapprove\\b)", "i").test(actionText)) {
          throw new Error("Step " + (index + 1) + ": final payment, purchase, message, publish, booking, deletion and other consequential actions must be completed manually by the user in Live View.");
        }
        await locator.click({ timeout: 10000 });
      } else if (step.action === "fill" || step.action === "select") {
        const sensitiveField = await locator.evaluate(node => {
          const labels = node.labels ? Array.from(node.labels).map(label => label.innerText || "").join(" ") : "";
          const metadata = [
            node.getAttribute("type"),
            node.getAttribute("name"),
            node.id,
            node.getAttribute("autocomplete"),
            node.getAttribute("aria-label"),
            node.getAttribute("placeholder"),
            node.getAttribute("title"),
            labels
          ].filter(Boolean).join(" ");
          return { type: node.getAttribute("type") || "", metadata };
        });
        if (sensitiveField.type.toLowerCase() === "password" || new RegExp(${JSON.stringify(SENSITIVE_SELECTOR.source)}, "i").test((step.selector || "") + " " + sensitiveField.metadata)) {
          throw new Error("Step " + (index + 1) + ": credential, verification, banking and payment fields must be completed directly by the user in Live View.");
        }
        if (step.action === "fill") await locator.fill(step.value, { timeout: 10000 });
        else await locator.selectOption(step.value, { timeout: 10000 });
      } else if (step.action === "press") {
        if (step.key === "Enter") {
          const formState = await locator.evaluate(node => Boolean(node.form || node.closest("form")));
          if (formState) {
            throw new Error("Step " + (index + 1) + ": submitting forms must be completed manually by the user in Live View.");
          }
        }
        await locator.press(step.key, { timeout: 10000 });
      } else if (step.action === "extract") {
        results.push({ index, action: step.action, text: (await locator.innerText({ timeout: 5000 })).slice(0, 4000) });
        continue;
      }
      results.push({ index, action: step.action, completed: true });
    }
    return { url: page.url(), title: await page.title(), results };
  }`;
}

export function validateBrowserAutomationArgs(args = {}) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return { valid: false, reason: "Browser automation arguments must be an object." };
  if (typeof args.session_id !== "string" || !/^[a-f0-9-]{36}$/i.test(args.session_id)) return { valid: false, reason: "A valid active browser session is required." };
  if (!Array.isArray(args.steps) || args.steps.length < 1 || args.steps.length > 8) return { valid: false, reason: "Provide between one and eight browser steps." };
  for (let index = 0; index < args.steps.length; index += 1) {
    const step = args.steps[index];
    if (!step || typeof step !== "object" || Array.isArray(step)) return { valid: false, reason: `Browser step ${index + 1} is malformed.` };
    if (!["click", "fill", "select", "press", "wait", "extract", "read_page"].includes(step.action)) return { valid: false, reason: `Browser step ${index + 1} uses an unsupported operation.` };
    if (["click", "fill", "select", "press", "extract"].includes(step.action)) {
      if (typeof step.selector !== "string" || step.selector.trim().length < 1 || step.selector.length > 240 || SENSITIVE_SELECTOR.test(step.selector)) return { valid: false, reason: `Browser step ${index + 1} has an unsafe or invalid selector.` };
    }
    if (step.action === "fill" || step.action === "select") {
      if (typeof step.value !== "string" || step.value.length > 2000) return { valid: false, reason: `Browser step ${index + 1} requires a value of at most 2000 characters.` };
    }
    if (step.action === "press" && !SAFE_PRESS_KEYS.has(step.key)) return { valid: false, reason: `Browser step ${index + 1} uses a blocked keyboard key.` };
    if (step.action === "wait" && (!Number.isInteger(step.milliseconds) || step.milliseconds < 0 || step.milliseconds > 3000)) return { valid: false, reason: `Browser step ${index + 1} wait must be between 0 and 3000 milliseconds.` };
  }
  return { valid: true, reason: null };
}

export async function openBrowserRunSession({ browser, db, ownerId, url, now = new Date() } = {}) {
  const user = tenant(ownerId);
  const normalizedUrl = normalizePublicPageUrl(url);
  if (!browser || typeof browser.acquire !== "function" || typeof browser.script !== "function") {
    throw fail("Cloudflare Browser Run session control is not configured. The Windows companion is not required.", 503);
  }
  if (!db || typeof db.prepare !== "function") throw fail("Workspace session storage is unavailable.", 503);
  const host = new URL(normalizedUrl).hostname.toLowerCase();

  const existing = await db.prepare("SELECT session_id FROM browser_run_sessions WHERE owner_id = ? AND expires_at > ?")
    .bind(user, new Date(now).toISOString()).all();
  for (const row of existing.results || []) {
    try { await browser.closeSession(row.session_id); } catch { /* expired sessions are cleaned up below */ }
  }
  await db.prepare("DELETE FROM browser_run_sessions WHERE owner_id = ?").bind(user).run();

  let sessionId = "";
  try {
    const session = await browser.acquire({
      keepAlive: SESSION_TTL_MS,
      targets: true,
      liveViewUrlExpiresInMs: LIVE_VIEW_TTL_MS,
      guardrails: { allowedDomains: [host, "*." + host] }
    });
    sessionId = session.sessionId;
    if (typeof sessionId !== "string" || !sessionId) throw fail("Browser Run did not return a session ID.", 502);

    const initial = await browser.script(
      `async ({ page }) => { await page.goto(${JSON.stringify(normalizedUrl)}, { waitUntil: "domcontentloaded", timeout: 20000 }); return { url: page.url(), title: await page.title() }; }`,
      { sessionId, library: "playwright", timeout: 30000 }
    );
    if (!initial.ok) throw fail("Browser Run could not open the selected website.", initial.status === 429 ? 429 : 502);
    const initialData = await parseJsonResponse(initial, "Browser Run returned an unreadable page response.");
    if (initialData.success === false || !initialData.result?.url || !sameAllowedHost(initialData.result.url, host)) {
      throw fail("The website redirected outside the allowed hostname. The browser session was closed.", 403);
    }
    if (typeof browser.devtools?.listTargets !== "function" || typeof browser.getLiveView !== "function") {
      throw fail("Cloudflare Browser Run Live View is not available on this binding.", 503);
    }

    const targets = await browser.devtools.listTargets(sessionId, { liveViewUrlExpiresInMs: LIVE_VIEW_TTL_MS });
    const target = (targets || []).find(item => item.type === "page" && sameAllowedHost(item.url, host));
    if (!target) throw fail("Browser Run did not return an allowed page target.", 502);
    const liveView = await browser.getLiveView(sessionId, { targetId: target.id, mode: "devtools", expiresInMs: LIVE_VIEW_TTL_MS });
    const liveViewUrl = liveView?.devtoolsFrontendUrl;
    let parsedLiveView;
    try { parsedLiveView = new URL(liveViewUrl); } catch { throw fail("Browser Run did not return a valid Live View URL.", 502); }
    if (parsedLiveView.protocol !== "https:" || parsedLiveView.hostname !== "live.browser.run") throw fail("Browser Run returned an unexpected Live View host.", 502);

    const id = crypto.randomUUID();
    const timestamp = new Date(now).toISOString();
    const expiresAt = new Date(new Date(now).getTime() + SESSION_TTL_MS).toISOString();
    const title = typeof initialData.result.title === "string" ? initialData.result.title.slice(0, 300) : "";
    await db.prepare(
      "INSERT INTO browser_run_sessions (id,owner_id,session_id,target_id,origin_url,origin_host,page_title,created_at,updated_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
    ).bind(id, user, sessionId, target.id, normalizedUrl, host, title, timestamp, timestamp, expiresAt).run();

    return { id, url: initialData.result.url, title, live_view_url: liveViewUrl, created_at: timestamp, expires_at: expiresAt, mode: "single_host_guarded", requires_windows_companion: false };
  } catch (error) {
    if (sessionId) { try { await browser.closeSession(sessionId); } catch { /* best-effort cleanup */ } }
    throw error;
  }
}

export async function ownsActiveBrowserSession({ db, ownerId, sessionId, now = new Date() } = {}) {
  const user = tenant(ownerId);
  if (typeof sessionId !== "string" || !/^[a-f0-9-]{36}$/i.test(sessionId)) return false;
  if (!db || typeof db.prepare !== "function") throw fail("Workspace session storage is unavailable.", 503);
  const row = await db.prepare(
    "SELECT id FROM browser_run_sessions WHERE id = ? AND owner_id = ? AND expires_at > ?"
  ).bind(sessionId, user, new Date(now).toISOString()).first();
  return Boolean(row);
}

async function loadOwnedSession({ db, ownerId, id, now = new Date() }) {
  const user = tenant(ownerId);
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) throw fail("Invalid browser session ID.", 422);
  const row = await db.prepare("SELECT * FROM browser_run_sessions WHERE id = ? AND owner_id = ?")
    .bind(id, user).first();
  if (!row) throw fail("Browser session not found in this workspace.", 404);
  if (Date.parse(row.expires_at) <= new Date(now).getTime()) throw fail("Browser session has expired. Open a new browser session.", 410);
  return row;
}

export async function getBrowserRunSession({ browser, db, ownerId, id, now = new Date() } = {}) {
  const row = await loadOwnedSession({ db, ownerId, id, now });
  const session = await browser.getSession(row.session_id);
  if (!session) throw fail("The remote browser session has ended. Open a new session.", 410);
  const targets = await browser.devtools.listTargets(row.session_id, { liveViewUrlExpiresInMs: LIVE_VIEW_TTL_MS });
  const target = (targets || []).find(item => item.type === "page" && sameAllowedHost(item.url, row.origin_host));
  if (!target) throw fail("The allowed browser tab is no longer available.", 410);
  const liveView = await browser.getLiveView(row.session_id, { targetId: target.id, mode: "devtools", expiresInMs: LIVE_VIEW_TTL_MS });
  const liveViewUrl = liveView?.devtoolsFrontendUrl;
  let parsed;
  try { parsed = new URL(liveViewUrl); } catch { throw fail("Browser Run did not return a valid Live View URL.", 502); }
  if (parsed.protocol !== "https:" || parsed.hostname !== "live.browser.run") throw fail("Browser Run returned an unexpected Live View host.", 502);
  const timestamp = new Date(now).toISOString();
  await db.prepare("UPDATE browser_run_sessions SET target_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
    .bind(target.id, timestamp, row.id, row.owner_id).run();
  return { id: row.id, url: target.url, title: target.title || row.page_title, live_view_url: liveViewUrl, expires_at: row.expires_at, mode: "single_host_guarded", requires_windows_companion: false };
}

export async function closeBrowserRunSession({ browser, db, ownerId, id, now = new Date() } = {}) {
  const row = await loadOwnedSession({ db, ownerId, id, now });
  await browser.closeSession(row.session_id);
  await db.prepare("DELETE FROM browser_run_sessions WHERE id = ? AND owner_id = ?").bind(id, tenant(ownerId)).run();
  return { closed: true, id };
}

export async function executeBrowserAutomation({ browser, db, ownerId, args, now = new Date() } = {}) {
  const validation = validateBrowserAutomationArgs(args);
  if (!validation.valid) throw fail(validation.reason, 422);
  const row = await loadOwnedSession({ db, ownerId, id: args.session_id, now });
  if (!browser || typeof browser.script !== "function") throw fail("Cloudflare Browser Run automation is unavailable.", 503);
  const response = await browser.script(buildAutomationScript(args.steps), {
    sessionId: row.session_id,
    targetId: row.target_id,
    library: "playwright",
    timeout: 30000
  });
  if (!response.ok) throw fail("Cloud Browser Mode could not complete the approved steps.", response.status === 429 ? 429 : 502);
  const payload = await parseJsonResponse(response, "Cloud Browser Mode returned an unreadable automation response.");
  if (payload.success === false || !payload.result) throw fail("Cloud Browser Mode did not complete the approved steps.", 502);
  const finalUrl = payload.result.url;
  if (typeof finalUrl !== "string" || !sameAllowedHost(finalUrl, row.origin_host)) {
    try { await browser.closeSession(row.session_id); } catch { /* close if an unexpected redirect was attempted */ }
    await db.prepare("DELETE FROM browser_run_sessions WHERE id = ? AND owner_id = ?").bind(row.id, row.owner_id).run();
    throw fail("The browser attempted to leave its allowed hostname. The session was closed.", 403);
  }
  const timestamp = new Date(now).toISOString();
  await db.prepare("UPDATE browser_run_sessions SET updated_at = ?, page_title = ? WHERE id = ? AND owner_id = ?")
    .bind(timestamp, String(payload.result.title || "").slice(0, 300), row.id, row.owner_id).run();
  return { url: finalUrl, title: payload.result.title || "", results: Array.isArray(payload.result.results) ? payload.result.results.slice(0, 8) : [], session_id: row.id };
}
