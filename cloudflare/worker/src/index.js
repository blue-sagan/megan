import { AccessAuthError, authenticateAccessRequest } from "./access.js";
import { ALLOWED_APP_IDS, classifyAction } from "./policy.js";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

const ACTION_STATUSES = new Set([
  "queued",
  "pending_approval",
  "approved",
  "executing",
  "completed",
  "failed",
  "denied"
]);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: JSON_HEADERS
  });
}

function errorResponse(message, status = 400) {
  return json({ detail: message }, status);
}

async function readJson(request, maxBytes = 16 * 1024) {
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > maxBytes) {
    throw Object.assign(new Error("Request body is too large."), { status: 413 });
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    throw Object.assign(new Error("Request body is too large."), { status: 413 });
  }

  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("JSON object expected.");
    }
    return value;
  } catch {
    throw Object.assign(new Error("A valid JSON object is required."), { status: 400 });
  }
}

function parsePayload(value) {
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function mapAction(row) {
  if (!row) return null;
  return {
    ...row,
    payload: parsePayload(row.payload_json),
    payload_json: undefined
  };
}

async function requireDatabase(env) {
  if (!env.DB) {
    throw Object.assign(new Error("The Melyqra AI D1 database binding is not configured."), { status: 503 });
  }
  return env.DB;
}

async function getAction(db, ownerId, actionId) {
  const row = await db.prepare(
    `SELECT id, kind, summary, details, payload_json, status, decision,
            created_at, updated_at, result
       FROM actions
      WHERE id = ? AND owner_id = ?`
  ).bind(actionId, ownerId).first();
  return mapAction(row);
}

async function writeAudit(db, ownerId, actionId, eventType, details, timestamp) {
  await db.prepare(
    `INSERT INTO audit_events (id, owner_id, action_id, event_type, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(crypto.randomUUID(), ownerId, actionId, eventType, details, timestamp).run();
}

async function createAction(request, env, identity) {
  const body = await readJson(request);
  const kind = typeof body.kind === "string" ? body.kind : "";
  const decision = classifyAction(kind);
  if (decision === "blocked") {
    return errorResponse("This action is blocked by Melyqra's safety policy.", 403);
  }

  const summary = typeof body.summary === "string" ? body.summary.trim() : "";
  const details = typeof body.details === "string" ? body.details.trim() : "";
  if (summary.length < 3 || summary.length > 160) {
    return errorResponse("Summary must contain 3 to 160 characters.", 422);
  }
  if (details.length > 2000) {
    return errorResponse("Details must not exceed 2000 characters.", 422);
  }

  const payload = {};
  if (kind === "launch_app") {
    if (!ALLOWED_APP_IDS.has(body.app_id)) {
      return errorResponse("Only allowlisted applications can be launched.", 403);
    }
    payload.app_id = body.app_id;
  }

  const db = await requireDatabase(env);
  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const status = decision === "auto" ? "queued" : "pending_approval";
  const action = {
    id,
    kind,
    summary,
    details,
    payload,
    status,
    decision,
    created_at: timestamp,
    updated_at: timestamp,
    result: null
  };

  await db.batch([
    db.prepare(
      `INSERT INTO actions
       (id, owner_id, kind, summary, details, payload_json, status, decision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id, identity.id, kind, summary, details, JSON.stringify(payload),
      status, decision, timestamp, timestamp
    ),
    db.prepare(
      `INSERT INTO audit_events (id, owner_id, action_id, event_type, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(), identity.id, id, "action_created",
      `Created with status ${status}`, timestamp
    )
  ]);

  return json(action, 201);
}

async function transitionAction(env, identity, actionId, nextStatus) {
  const db = await requireDatabase(env);
  const timestamp = new Date().toISOString();
  const eventType = nextStatus === "approved" ? "action_approved" : "action_denied";
  const details = nextStatus === "approved" ? "Approved by the user" : "Denied by the user";

  const results = await db.batch([
    db.prepare(
      `UPDATE actions
          SET status = ?, updated_at = ?
        WHERE id = ? AND owner_id = ? AND status = 'pending_approval'`
    ).bind(nextStatus, timestamp, actionId, identity.id),
    db.prepare(
      `INSERT INTO audit_events (id, owner_id, action_id, event_type, details, created_at)
       SELECT ?, ?, ?, ?, ?, ?
        WHERE changes() > 0`
    ).bind(crypto.randomUUID(), identity.id, actionId, eventType, details, timestamp)
  ]);

  if (!results[0]?.meta?.changes) {
    const existing = await getAction(db, identity.id, actionId);
    if (!existing) return errorResponse("Action not found.", 404);
    return errorResponse(`Cannot change an action in state '${existing.status}'.`, 409);
  }

  return json(await getAction(db, identity.id, actionId));
}

async function handleApi(request, env, identity, url) {
  const { pathname, searchParams } = url;
  const method = request.method.toUpperCase();

  if (pathname === "/api/health" && method === "GET") {
    return json({ service: "melyqra-ai-cloud", status: "ok", mode: "cloudflare", version: "0.1.0" });
  }
  if (pathname === "/api/me" && method === "GET") {
    return json({ id: identity.id, email: identity.email });
  }

  if (pathname === "/api/chat" && method === "POST") {
    return errorResponse(
      "Cloud chat is not connected yet. The local Ollama runtime needs the authenticated Windows companion bridge.",
      503
    );
  }
  if (pathname.startsWith("/api/agent/")) {
    return errorResponse("The authenticated Windows companion bridge is not implemented yet.", 501);
  }

  const db = await requireDatabase(env);

  if (pathname === "/api/summary" && method === "GET") {
    const result = await db.prepare(
      "SELECT status, COUNT(*) AS count FROM actions WHERE owner_id = ? GROUP BY status"
    ).bind(identity.id).all();
    const counts = Object.fromEntries((result.results || []).map((row) => [row.status, Number(row.count)]));
    return json({
      total: Object.values(counts).reduce((sum, value) => sum + value, 0),
      pending_approval: counts.pending_approval || 0,
      queued: counts.queued || 0,
      approved: counts.approved || 0,
      completed: counts.completed || 0,
      failed: counts.failed || 0,
      denied: counts.denied || 0,
      executing: counts.executing || 0
    });
  }

  if (pathname === "/api/actions" && method === "GET") {
    const limit = Math.min(200, Math.max(1, Number.parseInt(searchParams.get("limit") || "100", 10) || 100));
    const status = searchParams.get("status");
    if (status && !ACTION_STATUSES.has(status)) {
      return errorResponse("Invalid action status.", 422);
    }

    const sql = status
      ? `SELECT id, kind, summary, details, payload_json, status, decision, created_at, updated_at, result
           FROM actions WHERE owner_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?`
      : `SELECT id, kind, summary, details, payload_json, status, decision, created_at, updated_at, result
           FROM actions WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?`;
    const params = status ? [identity.id, status, limit] : [identity.id, limit];
    const result = await db.prepare(sql).bind(...params).all();
    return json((result.results || []).map(mapAction));
  }

  if (pathname === "/api/actions" && method === "POST") {
    return createAction(request, env, identity);
  }

  const actionMatch = pathname.match(/^\/api\/actions\/([a-f0-9-]+)\/(approve|deny)$/i);
  if (actionMatch && method === "POST") {
    return transitionAction(
      env,
      identity,
      actionMatch[1],
      actionMatch[2] === "approve" ? "approved" : "denied"
    );
  }

  if (pathname === "/api/audit" && method === "GET") {
    const limit = Math.min(200, Math.max(1, Number.parseInt(searchParams.get("limit") || "50", 10) || 50));
    const result = await db.prepare(
      `SELECT id, action_id, event_type, details, created_at
         FROM audit_events WHERE owner_id = ?
        ORDER BY created_at DESC LIMIT ?`
    ).bind(identity.id, limit).all();
    return json(result.results || []);
  }

  if (pathname === "/api/memories" && method === "GET") {
    const limit = Math.min(500, Math.max(1, Number.parseInt(searchParams.get("limit") || "100", 10) || 100));
    const result = await db.prepare(
      `SELECT id, category, content, created_at
         FROM memories WHERE owner_id = ?
        ORDER BY created_at DESC LIMIT ?`
    ).bind(identity.id, limit).all();
    return json(result.results || []);
  }

  if (pathname === "/api/memories" && method === "POST") {
    const body = await readJson(request);
    const category = typeof body.category === "string" ? body.category.trim() : "";
    const content = typeof body.content === "string" ? body.content.trim() : "";
    if (!category || category.length > 50) {
      return errorResponse("Category must contain 1 to 50 characters.", 422);
    }
    if (!content || content.length > 2000) {
      return errorResponse("Memory must contain 1 to 2000 characters.", 422);
    }

    const id = crypto.randomUUID();
    const timestamp = new Date().toISOString();
    await db.prepare(
      "INSERT INTO memories (id, owner_id, category, content, created_at) VALUES (?, ?, ?, ?, ?)"
    ).bind(id, identity.id, category, content, timestamp).run();
    return json({ id, category, content, created_at: timestamp }, 201);
  }

  const memoryMatch = pathname.match(/^\/api\/memories\/([a-f0-9-]+)$/i);
  if (memoryMatch && method === "DELETE") {
    const result = await db.prepare(
      "DELETE FROM memories WHERE id = ? AND owner_id = ?"
    ).bind(memoryMatch[1], identity.id).run();
    if (!result.meta?.changes) {
      return errorResponse("Memory not found.", 404);
    }
    return json({ deleted: true });
  }

  return errorResponse("Not found.", 404);
}

async function serveAsset(request, env) {
  if (!env.ASSETS) {
    return errorResponse("The dashboard asset binding is not configured.", 503);
  }

  const url = new URL(request.url);
  if (url.pathname.startsWith("/assets/")) {
    url.pathname = url.pathname.slice("/assets".length);
  }

  return env.ASSETS.fetch(new Request(url, request));
}

export async function handleRequest(request, env, authOptions = {}) {
    let identity;
    try {
      identity = await authenticateAccessRequest(request, env, authOptions);
    } catch (error) {
      if (error instanceof AccessAuthError) {
        return errorResponse(error.message, error.status);
      }
      return errorResponse("Authentication could not be verified.", 401);
    }

    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/api/")) {
        return await handleApi(request, env, identity, url);
      }
      return await serveAsset(request, env);
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 500;
      const detail = status >= 500
        ? (status === 503 ? error.message : "The cloud service could not complete the request.")
        : error.message;
      return errorResponse(detail, status);
    }
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  }
};
