import { handleKnowledgeApi } from "../knowledge/api.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROFILES = new Set(["fast", "reasoning", "coding", "vision"]);
const AUTONOMY_MODES = new Set(["advisor", "copilot", "autopilot"]);
const ROUTINE_STATUSES = new Set(["queued", "running", "awaiting_approval", "completed", "failed", "cancelled"]);

function fail(ApiError, status, message) {
  throw new ApiError(status, message);
}

function isObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function boundedString(value, label, max, required = false) {
  const text = String(value ?? "").trim();
  if (required && !text) throw new Error(label + " is required.");
  if (text.length > max) throw new Error(label + " must be " + max + " characters or fewer.");
  return text;
}

function parseCronField(source, minimum, maximum, label, normalize = (value) => value) {
  const values = new Set();
  const raw = String(source || "");
  if (!raw) throw new Error("Cron " + label + " field is empty.");
  for (const piece of raw.split(",")) {
    if (!piece) throw new Error("Cron " + label + " field contains an empty item.");
    const [base, stepText, extra] = piece.split("/");
    if (extra !== undefined) throw new Error("Cron " + label + " field has an invalid step.");
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1 || step > maximum - minimum + 1) {
      throw new Error("Cron " + label + " step must be a positive integer.");
    }
    let start, end;
    if (base === "*") {
      start = minimum;
      end = maximum;
    } else if (/^\d+$/.test(base)) {
      start = Number(base);
      end = stepText === undefined ? start : maximum;
    } else {
      const range = base.match(/^(\d+)-(\d+)$/);
      if (!range) throw new Error("Cron " + label + " field contains an invalid value.");
      start = Number(range[1]);
      end = Number(range[2]);
    }
    if (start < minimum || start > maximum || end < minimum || end > maximum || start > end) {
      throw new Error("Cron " + label + " value is outside its allowed range.");
    }
    for (let value = start; value <= end; value += step) values.add(normalize(value));
  }
  return { values, wildcard: raw === "*" };
}

export function parseCronExpression(expression) {
  const fields = String(expression || "").trim().split(/\s+/);
  if (fields.length !== 5) throw new Error("Use a five-field cron expression: minute hour day month weekday.");
  const minute = parseCronField(fields[0], 0, 59, "minute");
  const hour = parseCronField(fields[1], 0, 23, "hour");
  const day = parseCronField(fields[2], 1, 31, "day of month");
  const month = parseCronField(fields[3], 1, 12, "month");
  const weekday = parseCronField(fields[4], 0, 7, "weekday", (value) => value === 7 ? 0 : value);
  return { minute, hour, day, month, weekday };
}

function localParts(timestamp, timezone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    calendar: "iso8601",
    numberingSystem: "latn",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute)
  };
}

function timezoneOffsetAt(timestamp, timezone) {
  const rounded = Math.floor(timestamp / 60000) * 60000;
  const local = localParts(rounded, timezone);
  return Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - rounded;
}

function matchesCronDay(cron, year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  const domMatch = cron.day.values.has(day);
  const dowMatch = cron.weekday.values.has(date.getUTCDay());
  if (cron.day.wildcard && cron.weekday.wildcard) return true;
  if (cron.day.wildcard) return dowMatch;
  if (cron.weekday.wildcard) return domMatch;
  return domMatch || dowMatch;
}

/**
 * Finds the next matching wall-clock time in the requested IANA time zone.
 * Candidate days are iterated as calendar dates; time-zone offsets are tested
 * around the candidate to handle normal and DST-transition offsets without
 * scanning hundreds of thousands of UTC minutes.
 */
export function nextCronOccurrence(expression, timezone = "UTC", after = new Date()) {
  const cron = parseCronExpression(expression);
  const now = after instanceof Date ? after.getTime() : Date.parse(after);
  if (!Number.isFinite(now)) throw new Error("The reference time is invalid.");
  // Validate IANA time zone before doing any calendar work.
  new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date(now));
  const start = localParts(now, timezone);
  const localDateStart = Date.UTC(start.year, start.month - 1, start.day);
  const hours = [...cron.hour.values].sort((a, b) => a - b);
  const minutes = [...cron.minute.values].sort((a, b) => a - b);
  const minimum = now + 1000;

  for (let dayOffset = 0; dayOffset <= 370; dayOffset += 1) {
    const date = new Date(localDateStart + dayOffset * 86400000);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    if (!cron.month.values.has(month) || !matchesCronDay(cron, year, month, day)) continue;

    for (const hour of hours) {
      for (const minute of minutes) {
        const wallClock = Date.UTC(year, month - 1, day, hour, minute);
        const possibleOffsets = new Set([
          timezoneOffsetAt(wallClock - 12 * 3600000, timezone),
          timezoneOffsetAt(wallClock, timezone),
          timezoneOffsetAt(wallClock + 12 * 3600000, timezone)
        ]);
        let best = Infinity;
        for (const offset of possibleOffsets) {
          const candidate = wallClock - offset;
          if (candidate < minimum || candidate >= best) continue;
          const actual = localParts(candidate, timezone);
          if (actual.year === year && actual.month === month && actual.day === day &&
              actual.hour === hour && actual.minute === minute) best = candidate;
        }
        if (Number.isFinite(best)) return new Date(best).toISOString();
      }
    }
  }
  throw new Error("No matching run time was found within the next 370 days.");
}

export function validateProjectPayload(input, partial = false) {
  if (!isObject(input)) throw new Error("Project details must be a JSON object.");
  const output = {};
  if (!partial || Object.prototype.hasOwnProperty.call(input, "name")) {
    output.name = boundedString(input.name, "Project name", 120, true);
  }
  if (!partial || Object.prototype.hasOwnProperty.call(input, "goal_summary")) {
    output.goal_summary = boundedString(input.goal_summary, "Project goal", 4000) || null;
  }
  if (!partial || Object.prototype.hasOwnProperty.call(input, "autonomy_mode")) {
    const mode = String(input.autonomy_mode || "copilot");
    if (!AUTONOMY_MODES.has(mode)) throw new Error("Choose advisor, copilot, or autopilot for project autonomy.");
    output.autonomy_mode = mode;
  }
  if (!partial || Object.prototype.hasOwnProperty.call(input, "default_model_overrides")) {
    const overrides = input.default_model_overrides ?? {};
    if (!isObject(overrides) || JSON.stringify(overrides).length > 8000) {
      throw new Error("Project model overrides must be a JSON object of at most 8 KB.");
    }
    for (const [key, value] of Object.entries(overrides)) {
      if (!["fast", "reasoning", "coding", "vision", "default"].includes(key) ||
          (value !== null && typeof value !== "string") ||
          (typeof value === "string" && value.length > 240)) {
        throw new Error("Project model overrides contain an unsupported profile or model identifier.");
      }
    }
    output.default_model_overrides = overrides;
  }
  if (!partial || Object.prototype.hasOwnProperty.call(input, "active_skill_ids")) {
    const ids = input.active_skill_ids ?? [];
    if (!Array.isArray(ids) || ids.length > 100 || ids.some((id) => !UUID_RE.test(String(id)))) {
      throw new Error("Project skills must be an array of up to 100 valid skill IDs.");
    }
    output.active_skill_ids = [...new Set(ids.map(String))];
  }
  if (partial && !Object.keys(output).length) throw new Error("Provide at least one project field to update.");
  return output;
}

export function validateRoutinePayload(input, partial = false, now = new Date()) {
  if (!isObject(input)) throw new Error("Routine details must be a JSON object.");
  const output = {};
  if (!partial || Object.prototype.hasOwnProperty.call(input, "name")) {
    output.name = boundedString(input.name, "Routine name", 120, true);
  }
  let cron = null;
  if (!partial || Object.prototype.hasOwnProperty.call(input, "cron_expr")) {
    output.cron_expr = boundedString(input.cron_expr, "Cron expression", 120, true);
    cron = parseCronExpression(output.cron_expr);
  }
  if (!partial || Object.prototype.hasOwnProperty.call(input, "timezone")) {
    output.timezone = boundedString(input.timezone || "UTC", "Time zone", 80, true);
    try { new Intl.DateTimeFormat("en-US", { timeZone: output.timezone }); }
    catch { throw new Error("Enter a valid IANA time zone, for example Africa/Nairobi."); }
  }
  if (!partial || Object.prototype.hasOwnProperty.call(input, "prompt")) {
    output.prompt = boundedString(input.prompt, "Routine prompt", 8000, true);
  }
  if (!partial || Object.prototype.hasOwnProperty.call(input, "project_id")) {
    const id = input.project_id === null || input.project_id === undefined || input.project_id === "" ? null : String(input.project_id);
    if (id && !UUID_RE.test(id)) throw new Error("Choose a valid project for this routine.");
    output.project_id = id;
  }
  if (!partial || Object.prototype.hasOwnProperty.call(input, "is_enabled")) {
    if (input.is_enabled !== undefined && typeof input.is_enabled !== "boolean") {
      throw new Error("Routine enabled state must be true or false.");
    }
    output.is_enabled = input.is_enabled !== false;
  }
  if (partial && !Object.keys(output).length) throw new Error("Provide at least one routine field to update.");
  const mergedCron = output.cron_expr || input.existing_cron_expr;
  const mergedTimezone = output.timezone || input.existing_timezone || "UTC";
  const enabled = output.is_enabled ?? true;
  if (enabled && mergedCron) {
    output.next_run_at = nextCronOccurrence(mergedCron, mergedTimezone, now);
  } else if (Object.prototype.hasOwnProperty.call(output, "is_enabled") && !output.is_enabled) {
    output.next_run_at = null;
  }
  return output;
}

export async function handleAgentWorkspaceApi(request, url, env, auth, deps) {
  const { ApiError, dbRequest } = deps;
  const userId = encodeURIComponent(auth.user.id);
  const path = url.pathname;

  if (path.startsWith("/api/projects/knowledge")) {
    return handleKnowledgeApi(request, url, env, auth, { ApiError, dbRequest });
  }

  if (path === "/api/projects" && request.method === "GET") {
    const rows = await dbRequest(env, auth,
      "projects?select=id,name,goal_summary,autonomy_mode,default_model_overrides,active_skill_ids,created_at,updated_at" +
      "&user_id=eq." + userId + "&order=updated_at.desc&limit=100");
    return new Response(JSON.stringify({ data: rows || [] }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  }
  if (path === "/api/projects" && request.method === "POST") {
    let payload;
    try { payload = validateProjectPayload(await request.json()); }
    catch (error) { fail(ApiError, 400, error.message); }
    const rows = await dbRequest(env, auth, "projects?select=id,name,goal_summary,autonomy_mode,default_model_overrides,active_skill_ids,created_at,updated_at", {
      method: "POST",
      body: { user_id: auth.user.id, ...payload, updated_at: new Date().toISOString() },
      prefer: "return=representation"
    });
    const project = Array.isArray(rows) ? rows[0] : rows;
    if (!project) fail(ApiError, 502, "Megan could not save this project.");
    return new Response(JSON.stringify({ data: project }), { status: 201, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  }

  const projectMatch = path.match(/^\/api\/projects\/([0-9a-f-]{36})$/i);
  if (projectMatch) {
    if (!UUID_RE.test(projectMatch[1])) fail(ApiError, 400, "Invalid project ID.");
    const filter = "id=eq." + encodeURIComponent(projectMatch[1]) + "&user_id=eq." + userId;
    if (request.method === "GET") {
      const rows = await dbRequest(env, auth, "projects?select=id,name,goal_summary,autonomy_mode,default_model_overrides,active_skill_ids,created_at,updated_at&" + filter + "&limit=1");
      if (!Array.isArray(rows) || !rows.length) fail(ApiError, 404, "Project not found.");
      return new Response(JSON.stringify({ data: rows[0] }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    }
    if (request.method === "PATCH") {
      let payload;
      try { payload = validateProjectPayload(await request.json(), true); }
      catch (error) { fail(ApiError, 400, error.message); }
      const rows = await dbRequest(env, auth, "projects?" + filter + "&select=id,name,goal_summary,autonomy_mode,default_model_overrides,active_skill_ids,created_at,updated_at", {
        method: "PATCH", body: { ...payload, updated_at: new Date().toISOString() }, prefer: "return=representation"
      });
      if (!Array.isArray(rows) || !rows.length) fail(ApiError, 404, "Project not found.");
      return new Response(JSON.stringify({ data: rows[0] }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    }
    if (request.method === "DELETE") {
      await dbRequest(env, auth, "projects?" + filter, { method: "DELETE", prefer: "return=minimal" });
      return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    }
  }

  if (path === "/api/routines" && request.method === "GET") {
    const rows = await dbRequest(env, auth,
      "scheduled_routines?select=id,project_id,name,cron_expr,timezone,prompt,is_enabled,last_run_at,next_run_at,last_status,created_at,updated_at" +
      "&user_id=eq." + userId + "&order=created_at.desc&limit=100");
    return new Response(JSON.stringify({ data: rows || [] }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  }
  if (path === "/api/routines" && request.method === "POST") {
    let payload;
    try { payload = validateRoutinePayload(await request.json()); }
    catch (error) { fail(ApiError, 400, error.message); }
    const rows = await dbRequest(env, auth, "scheduled_routines?select=id,project_id,name,cron_expr,timezone,prompt,is_enabled,last_run_at,next_run_at,last_status,created_at,updated_at", {
      method: "POST",
      body: { user_id: auth.user.id, ...payload, updated_at: new Date().toISOString() },
      prefer: "return=representation"
    });
    const routine = Array.isArray(rows) ? rows[0] : rows;
    if (!routine) fail(ApiError, 502, "Megan could not save this routine.");
    return new Response(JSON.stringify({ data: routine }), { status: 201, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  }

  const routineMatch = path.match(/^\/api\/routines\/([0-9a-f-]{36})$/i);
  if (routineMatch) {
    if (!UUID_RE.test(routineMatch[1])) fail(ApiError, 400, "Invalid routine ID.");
    const filter = "id=eq." + encodeURIComponent(routineMatch[1]) + "&user_id=eq." + userId;
    if (request.method === "PATCH") {
      const existing = await dbRequest(env, auth, "scheduled_routines?select=cron_expr,timezone,is_enabled&id=eq." +
        encodeURIComponent(routineMatch[1]) + "&user_id=eq." + userId + "&limit=1");
      if (!Array.isArray(existing) || !existing.length) fail(ApiError, 404, "Routine not found.");
      let payload;
      try {
        const body = await request.json();
        if (!isObject(body) || !Object.keys(body).length) throw new Error("Provide at least one routine field to update.");
        payload = validateRoutinePayload({
          ...body,
          existing_cron_expr: existing[0].cron_expr,
          existing_timezone: existing[0].timezone,
          is_enabled: Object.prototype.hasOwnProperty.call(body, "is_enabled") ? body.is_enabled : existing[0].is_enabled
        }, true);
      } catch (error) { fail(ApiError, 400, error.message); }
      const rows = await dbRequest(env, auth, "scheduled_routines?" + filter + "&select=id,project_id,name,cron_expr,timezone,prompt,is_enabled,last_run_at,next_run_at,last_status,created_at,updated_at", {
        method: "PATCH", body: { ...payload, updated_at: new Date().toISOString() }, prefer: "return=representation"
      });
      if (!Array.isArray(rows) || !rows.length) fail(ApiError, 404, "Routine not found.");
      return new Response(JSON.stringify({ data: rows[0] }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    }
    if (request.method === "DELETE") {
      await dbRequest(env, auth, "scheduled_routines?" + filter, { method: "DELETE", prefer: "return=minimal" });
      return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    }
  }

  if (path === "/api/agentic/runs" && request.method === "GET") {
    const rows = await dbRequest(env, auth,
      "agent_runs?select=id,conversation_id,project_id,goal,status,plan_json,final_summary,started_at,completed_at" +
      "&user_id=eq." + userId + "&order=started_at.desc&limit=100");
    return new Response(JSON.stringify({ data: rows || [] }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  }
  const runStepsMatch = path.match(/^\/api\/agentic\/runs\/([0-9a-f-]{36})\/steps$/i);
  if (runStepsMatch && request.method === "GET") {
    if (!UUID_RE.test(runStepsMatch[1])) fail(ApiError, 400, "Invalid agent run ID.");
    const rows = await dbRequest(env, auth,
      "agent_steps?select=id,run_id,step_index,step_type,title,input_json,output_json,status,provider,model_id,latency_ms,created_at" +
      "&run_id=eq." + encodeURIComponent(runStepsMatch[1]) + "&user_id=eq." + userId +
      "&order=step_index.asc,created_at.asc&limit=100");
    return new Response(JSON.stringify({ data: rows || [] }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  }

  if (path === "/api/tools/pending" && request.method === "GET") {
    const rows = await dbRequest(env, auth,
      "pending_tool_calls?select=id,run_id,conversation_id,app_slug,action_name,risk_summary,status,expires_at,created_at" +
      "&user_id=eq." + userId + "&status=eq.pending&order=created_at.desc&limit=100");
    return new Response(JSON.stringify({ data: rows || [] }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  }

  fail(ApiError, 404, "Agent workspace route not found.");
}
