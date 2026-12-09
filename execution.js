const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_ACTIONS = new Set(["get_system_info", "get_disk_usage", "get_processes", "list_user_files"]);

export function validateExecutionInput(input = {}, now = Date.now()) {
  const title = String(input.title || "").trim();
  const instructions = String(input.instructions || "").trim();
  const target = input.target === "device" ? "device" : "cloud";
  const mode = ["supervised", "autonomous", "x"].includes(input.mode) ? input.mode : "supervised";
  if (!title || title.length > 160) throw new Error("Task title must be between 1 and 160 characters.");
  if (!instructions || instructions.length > 12000) throw new Error("Task instructions must be between 1 and 12000 characters.");
  const scheduleAt = input.schedule_at ? new Date(input.schedule_at) : null;
  if (input.schedule_at && (!Number.isFinite(scheduleAt?.getTime()) || scheduleAt.getTime() < now - 60000)) {
    throw new Error("Scheduled time must be a valid future date.");
  }
  const action = String(input.action || "").trim();
  if (target === "device" && action && !SAFE_ACTIONS.has(action)) throw new Error("That device action is not in Megan's approved action catalogue.");
  const approvalRequired = input.approval_required !== false || mode === "supervised" || mode === "x";
  return {
    title, instructions, target, mode, action: action || null,
    arguments: input.arguments && typeof input.arguments === "object" && !Array.isArray(input.arguments) ? input.arguments : {},
    schedule_at: scheduleAt ? scheduleAt.toISOString() : null,
    approval_required: approvalRequired,
    status: scheduleAt ? "scheduled" : approvalRequired ? "awaiting_approval" : "queued"
  };
}

export function canTransitionExecution(from, to) {
  const transitions = {
    awaiting_approval: ["queued", "cancelled"],
    scheduled: ["queued", "cancelled"],
    queued: ["running", "cancelled"],
    running: ["completed", "failed", "queued", "awaiting_approval"],
    completed: [], failed: ["queued", "cancelled"], cancelled: []
  };
  return Boolean(transitions[from]?.includes(to));
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function apiError(ApiError, status, message) { throw new ApiError(status, message); }
function uuid(value) { return UUID_RE.test(String(value || "")); }
function b64url(bytes) {
  let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function serviceRequest(env, path, options = {}) {
  if (!env.SUPABASE_URL || !env.MEGAN_SUPABASE_SERVICE_ROLE_KEY) throw new Error("Megan's execution service is not configured. Add the Supabase service-role secret.");
  const headers = { apikey: env.MEGAN_SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.MEGAN_SUPABASE_SERVICE_ROLE_KEY, accept: "application/json" };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.prefer) headers.prefer = options.prefer;
  const response = await fetch(env.SUPABASE_URL + "/rest/v1/" + path, {
    method: options.method || "GET", headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "error"
  });
  const raw = await response.text();
  if (!response.ok) throw new Error("Execution storage rejected the operation (" + response.status + ").");
  return raw ? JSON.parse(raw) : null;
}
async function authenticateDevice(request, env) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || token.length < 32) return null;
  const tokenHash = await digest(token);
  const rows = await serviceRequest(env, "megan_execution_devices?select=id,user_id,status&token_hash=eq." + encodeURIComponent(tokenHash) + "&status=eq.active&limit=1");
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

export async function handleExecutionApi(request, url, env, auth, deps) {
  const { ApiError, dbRequest } = deps;
  const path = url.pathname;
  if (path.startsWith("/api/agent/")) {
    let device;
    try { device = await authenticateDevice(request, env); }
    catch (error) { apiError(ApiError, 503, error.message); }
    if (!device) apiError(ApiError, 401, "Megan device authentication failed.");
    if (path === "/api/agent/heartbeat" && request.method === "POST") {
      await serviceRequest(env, "megan_execution_devices?id=eq." + device.id, { method: "PATCH", body: { last_seen_at: new Date().toISOString(), status: "active" } });
      return json({ ok: true, device_id: device.id });
    }
    if (path === "/api/agent/jobs" && request.method === "GET") {
      const rows = await serviceRequest(env, "rpc/megan_claim_device_executions", {
        method: "POST", body: { p_device_id: device.id, p_limit: 3 }
      });
      return json({ data: Array.isArray(rows) ? rows : [] });
    }
    const resultMatch = path.match(/^\/api\/agent\/jobs\/([0-9a-f-]+)\/result$/i);
    if (resultMatch && request.method === "POST") {
      const id = resultMatch[1];
      if (!uuid(id)) apiError(ApiError, 400, "Invalid task ID.");
      const body = await request.json();
      const status = body.status === "completed" ? "completed" : "failed";
      const result = String(body.result || "").slice(0, 30000);
      const rows = await serviceRequest(env, "megan_execution_jobs?id=eq." + id + "&device_id=eq." + device.id + "&status=eq.running", {
        method: "PATCH",
        body: { status, result, error: status === "failed" ? String(body.error || "Device action failed.").slice(0, 2000) : null, completed_at: new Date().toISOString() },
        prefer: "return=representation"
      });
      if (!Array.isArray(rows) || !rows.length) apiError(ApiError, 404, "Running task not found for this device.");
      return json({ ok: true, id, status });
    }
    apiError(ApiError, 404, "Device agent route not found.");
  }

  if (!auth?.user?.id) apiError(ApiError, 401, "Sign in to Megan first.");
  const userId = encodeURIComponent(auth.user.id);
  if (path === "/api/executions" && request.method === "GET") {
    const rows = await dbRequest(env, auth, "megan_execution_jobs?select=id,title,instructions,target,mode,action,arguments,status,approval_required,schedule_at,created_at,started_at,completed_at,result,error,device_id&user_id=eq." + userId + "&order=created_at.desc&limit=100");
    return json({ data: rows || [] });
  }
  if (path === "/api/executions" && request.method === "POST") {
    let input;
    try { input = validateExecutionInput(await request.json()); }
    catch (error) { apiError(ApiError, 400, error.message); }
    const row = await dbRequest(env, auth, "megan_execution_jobs?select=id,title,target,mode,status,approval_required,schedule_at,created_at", {
      method: "POST",
      body: { user_id: auth.user.id, ...input },
      prefer: "return=representation"
    });
    return json({ task: Array.isArray(row) ? row[0] : row }, 201);
  }
  if (path === "/api/devices" && request.method === "GET") {
    const rows = await dbRequest(env, auth, "megan_execution_devices?select=id,name,platform,status,last_seen_at,created_at&user_id=eq." + userId + "&order=created_at.desc");
    return json({ data: rows || [] });
  }
  if (path === "/api/devices/enroll" && request.method === "POST") {
    const body = await request.json();
    const name = String(body.name || "Windows PC").trim().slice(0, 80);
    const platform = String(body.platform || "windows").toLowerCase();
    if (!name || !["windows"].includes(platform)) apiError(ApiError, 400, "Enter a device name and supported platform.");
    const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const rows = await dbRequest(env, auth, "megan_execution_devices?select=id,name,platform,status,created_at", {
      method: "POST",
      body: { user_id: auth.user.id, name, platform, token_hash: await digest(token), status: "active" },
      prefer: "return=representation"
    });
    const device = Array.isArray(rows) ? rows[0] : rows;
    return json({ device, token, warning: "Copy this token into the device agent now. It is shown only once." }, 201);
  }
  const approvalMatch = path.match(/^\/api\/executions\/([0-9a-f-]+)\/(approve|cancel|retry)$/i);
  if (approvalMatch && request.method === "POST") {
    const [, id, action] = approvalMatch;
    if (!uuid(id)) apiError(ApiError, 400, "Invalid task ID.");
    const rows = await dbRequest(env, auth, "megan_execution_jobs?select=id,status,approval_required&id=eq." + id + "&user_id=eq." + userId + "&limit=1");
    const current = Array.isArray(rows) ? rows[0] : null;
    if (!current) apiError(ApiError, 404, "Task not found.");
    const next = action === "approve" ? "queued" : action === "cancel" ? "cancelled" : "queued";
    if (action === "approve" && current.status !== "awaiting_approval") apiError(ApiError, 409, "This task is not waiting for approval.");
    if (action === "cancel" && !canTransitionExecution(current.status, "cancelled")) apiError(ApiError, 409, "This task cannot be cancelled in its current state.");
    if (action === "retry" && !["failed", "cancelled"].includes(current.status)) apiError(ApiError, 409, "Only failed or cancelled tasks can be retried.");
    const updated = await dbRequest(env, auth, "megan_execution_jobs?id=eq." + id + "&user_id=eq." + userId, {
      method: "PATCH", body: { status: next, error: null, result: null, started_at: null, completed_at: null },
      prefer: "return=representation"
    });
    return json({ task: Array.isArray(updated) ? updated[0] : updated });
  }
  const taskMatch = path.match(/^\/api\/executions\/([0-9a-f-]+)$/i);
  if (taskMatch && request.method === "GET") {
    const id = taskMatch[1];
    if (!uuid(id)) apiError(ApiError, 400, "Invalid task ID.");
    const rows = await dbRequest(env, auth, "megan_execution_jobs?select=*&id=eq." + id + "&user_id=eq." + userId + "&limit=1");
    const task = Array.isArray(rows) ? rows[0] : null;
    if (!task) apiError(ApiError, 404, "Task not found.");
    return json({ task });
  }
  apiError(ApiError, 404, "Execution route not found.");
}

export async function runExecutionScheduler(env) {
  if (!env.MEGAN_SUPABASE_SERVICE_ROLE_KEY) return { skipped: true, reason: "service_role_not_configured" };
  const promoted = await serviceRequest(env, "rpc/megan_promote_scheduled_executions", { method: "POST", body: {} });
  return { skipped: false, promoted: Number(promoted?.promoted || 0) };
}

export { SAFE_ACTIONS };
