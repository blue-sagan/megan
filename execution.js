const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_ACTIONS = new Set([
  "get_system_info", "get_disk_usage", "get_processes", "get_network_status", "get_audio_status", "test_speaker", "media_control", "list_user_files",
  "read_text_file", "write_text_file", "create_folder", "copy_user_file",
  "move_user_file", "open_url", "open_app", "run_powershell",
  "discover_applications", "list_windows", "type_text_in_window",
  "capture_screen", "click_screen", "press_key", "scroll_screen",
  "set_window_state", "close_window", "get_clipboard", "set_clipboard",
  "desktop_sequence", "wait"
]);
const DEVICE_MUTATING_ACTIONS = new Set([
  "write_text_file", "create_folder", "copy_user_file", "move_user_file",
  "open_url", "open_app", "run_powershell", "type_text_in_window",
  "click_screen", "press_key", "scroll_screen", "set_window_state",
  "close_window", "set_clipboard", "capture_screen", "get_clipboard",
  "desktop_sequence", "get_network_status", "get_audio_status", "test_speaker", "media_control"
]);
const WINDOW_KEYS = new Set([
  "ENTER", "ESC", "TAB", "SPACE", "BACKSPACE", "DELETE", "HOME", "END",
  "PAGEUP", "PAGEDOWN", "UP", "DOWN", "LEFT", "RIGHT",
  ...Array.from({ length: 12 }, (_, index) => "F" + (index + 1))
]);
const KEY_MODIFIERS = new Set(["CTRL", "ALT", "SHIFT"]);
function validateWindowTarget(args, action) {
  const expectedTitle = String(args.expected_title || "").trim();
  if (!expectedTitle || expectedTitle.length > 200) throw new Error(action + " requires the expected visible window title (1 to 200 characters).");
  const rawProcessId = args.process_id;
  if (rawProcessId !== undefined && rawProcessId !== null && rawProcessId !== "") {
    if (typeof rawProcessId !== "number" || !Number.isSafeInteger(rawProcessId) || rawProcessId <= 0 || rawProcessId > 2147483647) {
      throw new Error(action + " requires a valid numeric process ID when one is supplied.");
    }
  }
}
function isScreenCoordinate(value) {
  return Number.isSafeInteger(value) && value >= -32768 && value <= 32767;
}
const CLOUD_ACTIONS = new Set(["mcp_tool", "composio_tool"]);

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
  const taskArguments = input.arguments && typeof input.arguments === "object" && !Array.isArray(input.arguments) ? input.arguments : {};
  if (JSON.stringify(taskArguments).length > 16000) throw new Error("Tool arguments must be 16000 characters or less.");
  if (target === "device" && !SAFE_ACTIONS.has(action)) throw new Error("Select an action from Megan's approved device catalogue.");
  if (target === "device" && action === "run_powershell") {
    const script = String(taskArguments.script || "");
    if (!script.trim() || script.length > 12000) throw new Error("PowerShell tasks require a script between 1 and 12000 characters.");
    if (/(?:-Verb\s+RunAs|Start-Process\s+.*-Verb\s+RunAs|(?:^|[;|&])\s*(?:format|diskpart)\b)/im.test(script)) throw new Error("This task requests administrator elevation or destructive disk operations, which Megan will not run.");
  }
  if (target === "device" && action === "open_app") {
    const application = String(taskArguments.application || "").trim();
    if (!application || application.length > 120) throw new Error("Enter an installed Windows application name (1 to 120 characters).");
  }
  if (target === "device" && action === "type_text_in_window") {
    const rawProcessId = taskArguments.process_id;
    const processId = rawProcessId === undefined || rawProcessId === null || rawProcessId === "" ? null : rawProcessId;
    const expectedTitle = String(taskArguments.expected_title || "").trim();
    const text = String(taskArguments.text || "");
    if (processId !== null && (typeof processId !== "number" || !Number.isSafeInteger(processId) || processId <= 0 || processId > 2147483647)) throw new Error("Typing requires a valid numeric process ID when one is supplied.");
    if (!expectedTitle || expectedTitle.length > 200) throw new Error("Typing requires the expected visible window title (1 to 200 characters).");
    if (!text.trim() || text.length > 6000 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) {
      throw new Error("Typing text must contain 1 to 6000 printable characters.");
    }
  }
  if (target === "device" && ["click_screen", "press_key", "scroll_screen", "set_window_state", "close_window"].includes(action)) {
    validateWindowTarget(taskArguments, action);
  }
  if (target === "device" && action === "click_screen") {
    if (!isScreenCoordinate(taskArguments.x) || !isScreenCoordinate(taskArguments.y)) throw new Error("Mouse actions require valid screen coordinates between -32768 and 32767.");
    if (!["left", "right", "middle"].includes(taskArguments.button || "left")) throw new Error("Mouse button must be left, right, or middle.");
    if (taskArguments.clicks !== undefined && ![1, 2].includes(taskArguments.clicks)) throw new Error("Mouse clicks must be one or two.");
  }
  if (target === "device" && action === "press_key") {
    const key = String(taskArguments.key || "").toUpperCase();
    if (!/^[A-Z0-9]$/.test(key) && !WINDOW_KEYS.has(key)) throw new Error("Enter one supported keyboard key.");
    const modifiers = taskArguments.modifiers === undefined ? [] : taskArguments.modifiers;
    const normalizedModifiers = Array.isArray(modifiers) ? modifiers.map(item => String(item).toUpperCase()) : [];
    if (!Array.isArray(modifiers) || modifiers.length > 2 || new Set(normalizedModifiers).size !== normalizedModifiers.length || normalizedModifiers.some(item => !KEY_MODIFIERS.has(item))) {
      throw new Error("Keyboard modifiers may contain only unique CTRL, ALT, or SHIFT values.");
    }
  }
  if (target === "device" && action === "scroll_screen") {
    if (!isScreenCoordinate(taskArguments.x) || !isScreenCoordinate(taskArguments.y)) throw new Error("Scroll actions require valid screen coordinates between -32768 and 32767.");
    if (!["up", "down"].includes(taskArguments.direction)) throw new Error("Scroll direction must be up or down.");
    if (!Number.isSafeInteger(taskArguments.ticks) || taskArguments.ticks < 1 || taskArguments.ticks > 10) throw new Error("Scroll ticks must be an integer from 1 to 10.");
  }
  if (target === "device" && action === "set_window_state" && !["minimize", "maximize", "restore"].includes(taskArguments.state)) {
    throw new Error("Window state must be minimize, maximize, or restore.");
  }
  if (target === "device" && action === "media_control") {
    if (!["play_pause", "next", "previous", "volume_up", "volume_down", "mute"].includes(taskArguments.command)) {
      throw new Error("Media command must be play_pause, next, previous, volume_up, volume_down, or mute.");
    }
  }
  if (target === "device" && action === "set_clipboard") {
    const text = String(taskArguments.text || "");
    if (!text.trim() || text.length > 6000) throw new Error("Clipboard text must contain 1 to 6000 characters.");
  }
  if (target === "device" && action === "wait") {
    if (!Number.isSafeInteger(taskArguments.seconds) || taskArguments.seconds < 1 || taskArguments.seconds > 15) {
      throw new Error("Desktop wait duration must be an integer from 1 to 15 seconds.");
    }
  }
  if (target === "device" && action === "desktop_sequence") {
    const steps = taskArguments.steps;
    if (!Array.isArray(steps) || steps.length < 1 || steps.length > 12) throw new Error("A desktop sequence must contain between 1 and 12 approved native steps.");
    const screenshotSteps = [];
    for (let index = 0; index < steps.length; index++) {
      const step = steps[index];
      if (!step || typeof step !== "object" || Array.isArray(step)) throw new Error("Every desktop sequence step must be an action object.");
      const stepAction = String(step.action || "").trim();
      if (!SAFE_ACTIONS.has(stepAction) || ["run_powershell", "desktop_sequence"].includes(stepAction)) {
        throw new Error("Desktop sequences can use only native allow-listed actions; PowerShell must be submitted as a separate reviewed task.");
      }
      if (!step.arguments || typeof step.arguments !== "object" || Array.isArray(step.arguments)) throw new Error("Every desktop sequence step needs an arguments object.");
      if (stepAction === "capture_screen") screenshotSteps.push(index);
      validateExecutionInput({
        title: "Desktop sequence step",
        instructions: "Validated native desktop sequence step.",
        target: "device",
        mode: "autonomous",
        action: stepAction,
        arguments: step.arguments,
        approval_required: true
      }, now);
    }
    if (screenshotSteps.length > 1 || (screenshotSteps.length === 1 && screenshotSteps[0] !== steps.length - 1)) {
      throw new Error("A desktop screenshot may appear only once, as the final sequence step, so it can be returned for visual inspection.");
    }
  }
  if (target === "cloud" && !CLOUD_ACTIONS.has(action)) throw new Error("Cloud tasks must select an MCP or Composio tool action.");
  if (target === "cloud" && action === "mcp_tool" && (!uuid(taskArguments.server_id) || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(String(taskArguments.tool_name || "")))) throw new Error("MCP tasks need a registered server ID and tool name.");
  if (target === "cloud" && action === "composio_tool" && !/^[A-Z0-9_]{2,128}$/.test(String(taskArguments.tool_slug || ""))) throw new Error("Composio tasks need a valid Composio tool slug.");
  const approvalRequired = input.approval_required !== false || mode === "supervised" || mode === "x" || (target === "device" && DEVICE_MUTATING_ACTIONS.has(action)) || (target === "device" && action === "run_powershell");
  return {
    title, instructions, target, mode, action,
    arguments: taskArguments,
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
    running: ["completed", "failed", "queued", "awaiting_approval", "cancelled"],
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
  const { ApiError, dbRequest, encryptSecret } = deps;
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
    const jobStatusMatch = path.match(/^\/api\/agent\/jobs\/([0-9a-f-]+)\/status$/i);
    if (jobStatusMatch && request.method === "GET") {
      const id = jobStatusMatch[1];
      if (!uuid(id)) apiError(ApiError, 400, "Invalid task ID.");
      const rows = await serviceRequest(env, "megan_execution_jobs?id=eq." + id +
        "&device_id=eq." + device.id + "&select=status&limit=1");
      if (!Array.isArray(rows) || !rows.length) apiError(ApiError, 404, "Task not found for this paired device.");
      return json({ id, status: String(rows[0].status || "unknown") });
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
      if (!Array.isArray(rows) || !rows.length) {
        const currentRows = await serviceRequest(env, "megan_execution_jobs?id=eq." + id +
          "&device_id=eq." + device.id + "&select=status&limit=1");
        const currentStatus = Array.isArray(currentRows) && currentRows[0]
          ? String(currentRows[0].status || "unknown")
          : "missing";
        if (currentStatus === "cancelled") return json({ ok: true, id, status: "cancelled", ignored: true });
        apiError(ApiError, 404, "Running task not found for this device.");
      }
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
  if (path === "/api/mcp/servers" && request.method === "GET") {
    const rows = await dbRequest(env, auth, "megan_mcp_servers?select=id,name,endpoint,key_hint,created_at&user_id=eq." + userId + "&order=created_at.desc");
    return json({ data: rows || [] });
  }
  if (path === "/api/mcp/servers" && request.method === "POST") {
    if (!env.MEGAN_ENCRYPTION_KEY) apiError(ApiError, 503, "Megan encryption is not configured.");
    const body = await request.json();
    const name = String(body.name || "").trim().slice(0, 80);
    let endpoint;
    try { endpoint = new URL(String(body.endpoint || "").trim()); } catch { apiError(ApiError, 400, "Enter a valid MCP endpoint URL."); }
    const host = endpoint.hostname.toLowerCase();
    const privateHost = host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host === "0.0.0.0" || host === "::1" || host.startsWith("127.") || host.startsWith("10.") || host.startsWith("192.168.") || host.startsWith("169.254.") || /^172\\.(1[6-9]|2[0-9]|3[01])\\./.test(host) || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:");
    if (!name || endpoint.protocol !== "https:" || privateHost || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) apiError(ApiError, 400, "MCP servers must use a public HTTPS endpoint without embedded credentials, query strings or fragments.");
    const secret = String(body.api_key || "").trim();
    if (secret.length > 4000) apiError(ApiError, 400, "MCP credential is too long.");
    const encrypted = secret ? await encryptSecret(secret, env) : "";
    const rows = await dbRequest(env, auth, "megan_mcp_servers?select=id,name,endpoint,key_hint,created_at", {
      method: "POST", body: { user_id: auth.user.id, name, endpoint: endpoint.toString(), encrypted_secret: encrypted, key_hint: secret ? secret.slice(-4) : "" },
      prefer: "return=representation"
    });
    return json({ server: Array.isArray(rows) ? rows[0] : rows }, 201);
  }
  const mcpDelete = path.match(/^\/api\/mcp\/servers\/([0-9a-f-]+)$/i);
  if (mcpDelete && request.method === "DELETE") {
    if (!uuid(mcpDelete[1])) apiError(ApiError, 400, "Invalid MCP server ID.");
    await dbRequest(env, auth, "megan_mcp_servers?id=eq." + mcpDelete[1] + "&user_id=eq." + userId, { method: "DELETE" });
    return json({ ok: true });
  }
  if (path === "/api/devices" && request.method === "GET") {
    const rows = await dbRequest(env, auth, "megan_execution_devices?select=id,name,platform,status,last_seen_at,created_at&user_id=eq." + userId + "&order=created_at.desc");
    return json({ data: rows || [] });
  }
  const revokeDeviceId = path.startsWith("/api/devices/") ? path.slice("/api/devices/".length) : "";
  if (revokeDeviceId && request.method === "DELETE") {
    if (!uuid(revokeDeviceId)) apiError(ApiError, 400, "Invalid device ID.");
    await dbRequest(env, auth, "megan_execution_devices?id=eq." + revokeDeviceId + "&user_id=eq." + userId, { method: "PATCH", body: { status: "revoked" } });
    return json({ ok: true });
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
    const next = action === "approve" ? "queued" : action === "cancel" ? "cancelled" : current.approval_required ? "awaiting_approval" : "queued";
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

async function decryptStoredSecret(value, env) {
  const parts = String(value || "").split(".");
  if (parts.length !== 3 || parts[0] !== "v1") throw new Error("Stored integration credential has an unsupported format.");
  const keyBytes = Uint8Array.from(String(env.MEGAN_ENCRYPTION_KEY || "").match(/.{2}/g) || [], (pair) => parseInt(pair, 16));
  if (keyBytes.length !== 32) throw new Error("Megan encryption is not configured.");
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["decrypt"]);
  const decode = (input) => { const normalized = input.replace(/-/g, "+").replace(/_/g, "/"); return Uint8Array.from(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)), (ch) => ch.charCodeAt(0)); };
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(parts[1]) }, key, decode(parts[2]));
  return new TextDecoder().decode(clear);
}
async function readMcpResponse(response) {
  const raw = await response.text();
  if (!response.ok) throw new Error("MCP server rejected the request (HTTP " + response.status + ").");
  if ((response.headers.get("content-type") || "").includes("text/event-stream")) {
    const line = raw.split("\n").find((item) => item.startsWith("data:"));
    if (!line) throw new Error("MCP server returned no result.");
    return JSON.parse(line.slice(5).trim());
  }
  return JSON.parse(raw);
}
async function executeMcpTool(env, job) {
  const args = job.arguments || {};
  if (!uuid(args.server_id) || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(String(args.tool_name || ""))) throw new Error("MCP server and tool name are required.");
  const rows = await serviceRequest(env, "megan_mcp_servers?select=id,user_id,endpoint,encrypted_secret&id=eq." + args.server_id + "&user_id=eq." + job.user_id + "&limit=1");
  const server = Array.isArray(rows) ? rows[0] : null;
  if (!server) throw new Error("MCP server not found in this account.");
  const endpoint = new URL(server.endpoint);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.hostname === "localhost" || endpoint.hostname.endsWith(".local") || endpoint.hostname.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.)/.test(endpoint.hostname)) throw new Error("MCP endpoint must be a public HTTPS URL.");
  const secret = server.encrypted_secret ? await decryptStoredSecret(server.encrypted_secret, env) : "";
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-03-26" };
  if (secret) headers.authorization = "Bearer " + secret;
  const call = async (method, params) => {
    const response = await fetch(endpoint.toString(), { method: "POST", headers, redirect: "error", body: JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params }) });
    const sessionId = response.headers.get("Mcp-Session-Id");
    if (sessionId) headers["Mcp-Session-Id"] = sessionId;
    const payload = await readMcpResponse(response);
    if (payload.error) throw new Error(payload.error.message || "MCP tool call failed.");
    return payload.result;
  };
  await call("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "Megan", version: "1.0.0" } });
  const initialized = await fetch(endpoint.toString(), { method: "POST", headers, redirect: "error", body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
  if (!initialized.ok && initialized.status !== 202) throw new Error("MCP server rejected the initialization notification.");
  const catalogue = await call("tools/list", {});
  if (!(catalogue?.tools || []).some((item) => item.name === args.tool_name)) throw new Error("The requested tool is not exposed by the selected MCP server.");
  const result = await call("tools/call", { name: args.tool_name, arguments: args.tool_arguments && typeof args.tool_arguments === "object" ? args.tool_arguments : {} });
  if (result?.isError) throw new Error((result.content || []).map((item) => item.text || "").join("\n").slice(0, 2000) || "MCP tool reported an error.");
  return JSON.stringify(result).slice(0, 30000);
}
async function composioSessionRequest(env, method, path, body) {
  const apiKey = String(env.COMPOSIO_API_KEY || "").trim();
  if (!apiKey) throw new Error("Megan's shared Composio integration is not configured.");
  const response = await fetch("https://backend.composio.dev/api/v3.1" + path, {
    method,
    headers: { "x-api-key": apiKey, accept: "application/json", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error"
  });
  const raw = await response.text();
  if (!response.ok) {
    if (response.status === 404) throw new Error("The user's Composio session was not found.");
    if (response.status === 429) throw new Error("Composio is temporarily rate limiting this task.");
    throw new Error("Composio rejected the durable tool operation (HTTP " + response.status + ").");
  }
  if (!raw) return {};
  try { return JSON.parse(raw); }
  catch { throw new Error("Composio returned an invalid response."); }
}
function safeComposioExecutionOutput(value, depth = 0) {
  if (depth > 7) return "[nested output omitted]";
  if (typeof value === "string") return value.slice(0, 4000);
  if (Array.isArray(value)) return value.slice(0, 50).map(item => safeComposioExecutionOutput(item, depth + 1));
  if (value && typeof value === "object") {
    const output = {};
    for (const [key, item] of Object.entries(value).slice(0, 80)) {
      output[key] = /token|secret|password|authorization|cookie|api[_-]?key|client_secret/i.test(key)
        ? "[redacted]" : safeComposioExecutionOutput(item, depth + 1);
    }
    return output;
  }
  return value;
}
async function executeComposioTool(env, job) {
  const args = job.arguments || {};
  const slug = String(args.tool_slug || "");
  if (!/^[A-Z0-9_]{2,128}$/.test(slug)) throw new Error("A valid Composio tool slug is required.");
  if (args.tool_arguments !== undefined && (!args.tool_arguments || typeof args.tool_arguments !== "object" || Array.isArray(args.tool_arguments))) {
    throw new Error("Composio tool arguments must be a JSON object.");
  }
  const sessions = await serviceRequest(env,
    "megan_composio_sessions?select=session_id&user_id=eq." + encodeURIComponent(job.user_id) + "&limit=1");
  const sessionId = String(Array.isArray(sessions) && sessions[0] ? sessions[0].session_id || "" : "");
  if (!/^trs_[A-Za-z0-9_-]{4,128}$/.test(sessionId)) {
    throw new Error("This Megan account has no active Composio session. Reconnect its apps first.");
  }
  const sessionPath = "/tool_router/session/" + encodeURIComponent(sessionId);
  const session = await composioSessionRequest(env, "GET", sessionPath);
  if (session.session_id !== sessionId || !session.config || session.config.user_id !== job.user_id) {
    throw new Error("The Composio session does not belong to this Megan account.");
  }
  const executed = await composioSessionRequest(env, "POST", sessionPath + "/execute", {
    tool_slug: slug,
    arguments: args.tool_arguments && typeof args.tool_arguments === "object" ? args.tool_arguments : {}
  });
  if (executed && executed.error) throw new Error("Composio reported that the connected-app action failed.");
  return JSON.stringify(safeComposioExecutionOutput(
    executed && Object.prototype.hasOwnProperty.call(executed, "data") ? executed.data : executed
  )).slice(0, 30000);
}
async function executeCloudJob(env, job) {
  if (job.action === "mcp_tool") return executeMcpTool(env, job);
  if (job.action === "composio_tool") return executeComposioTool(env, job);
  throw new Error("Cloud execution action is not supported.");
}
export async function runExecutionScheduler(env) {
  if (!env.MEGAN_SUPABASE_SERVICE_ROLE_KEY) return { skipped: true, reason: "service_role_not_configured" };
  const recovered = await serviceRequest(env, "rpc/megan_recover_stale_executions", {
    method: "POST", body: { p_cloud_timeout_seconds: 600, p_device_timeout_seconds: 180 }
  });
  const promoted = await serviceRequest(env, "rpc/megan_promote_scheduled_executions", { method: "POST", body: {} });
  const jobs = await serviceRequest(env, "rpc/megan_claim_cloud_executions", { method: "POST", body: { p_limit: 5 } });
  let completed = 0, failed = 0;
  for (const job of Array.isArray(jobs) ? jobs : []) {
    try {
      const result = await executeCloudJob(env, job);
      await serviceRequest(env, "megan_execution_jobs?id=eq." + job.id + "&status=eq.running", { method: "PATCH", body: { status: "completed", result, completed_at: new Date().toISOString(), updated_at: new Date().toISOString() } });
      completed++;
    } catch (error) {
      await serviceRequest(env, "megan_execution_jobs?id=eq." + job.id + "&status=eq.running", { method: "PATCH", body: { status: "failed", error: String(error?.message || "Cloud execution failed.").slice(0, 2000), completed_at: new Date().toISOString(), updated_at: new Date().toISOString() } });
      failed++;
    }
  }
  return {
    skipped: false,
    recovered: recovered || {},
    promoted: Number(promoted?.promoted || 0),
    completed,
    failed
  };
}

export { SAFE_ACTIONS, CLOUD_ACTIONS };
